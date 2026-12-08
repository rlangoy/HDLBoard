// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A testbench that drives a signal its design already drives through an `out` port
 * (docs/impl_testbench_run_fixes.md § 5):
 *
 *   uut : entity work.DE1_SoC port map (SW => SW, LEDR => LEDR);
 *   process begin LEDR <= "0000000000"; …        -- the design's LEDR <= SW drives it too
 *
 * Two drivers of a resolved signal: GHDL says nothing, and where they differ the signal is
 * 'X' — which looks like a simulator fault to a student. HDLBoard checks the run's files
 * at Start, as it does for an output port read (outputReads.ts), and warns on the line.
 *
 * Deliberately narrow, so it is never wrong about valid VHDL: a portless (testbench)
 * architecture; a whole `out` or `buffer` formal of an entity the run declares exactly once,
 * mapped by name to a plain signal of that architecture, declared with a resolved standard
 * type; and a process or concurrent statement of the same architecture that drives that
 * signal with a value (one that only ever drives 'Z' is a released bus). Positional maps,
 * selected formals, expressions and Verilog are left alone. Pure.
 */

import type { RunSnapshot } from './diagnosticLocation';
import { projectCheckText } from './diagnosticText';
import { isVhdlFile } from './fileKinds';
import { indexToGhdlColumn } from './ghdlColumn';
import { tokenizeSource } from './highlight';
import { simulationBodiesOf } from './simOnly/drivers';
import type { SimulationBody } from './simOnly/driverTypes';
import { isIdentifier } from './symbols/analysis';
import { instanceConnections, type InstanceConnection } from './symbols/instances';
import { sourceTokens, type SourceToken } from './symbols/sourceTokens';
import type { FileAnalysis } from './tbDetect/types';
import { splitLines } from './textLines';
import { VhdlDeclarations } from './vhdlDeclarations';
import { sameName } from './vhdlUnits';

type RunFile = RunSnapshot['files'][number];

/** Resolved in VHDL-2008 (`signed` and `unsigned` of numeric_std are `std_logic` arrays), so two drivers elaborate and resolve. */
const RESOLVED_TYPE = /^(?:ieee\s*\.\s*\w+\s*\.\s*)?(?:std_logic|std_logic_vector|signed|unsigned)\b/i;

/** A port of an entity's own port clause, and its mode (`in` when none is written). */
interface Port {
  readonly name: string;
  readonly mode: string;
}

/** An entity of the run: its name as written, and its port clause, if it has one. */
interface Entity {
  readonly name: string;
  readonly ports: readonly Port[] | undefined;
}

/** One `formal => signal` of a whole `out`/`buffer` port, in the architecture it is written in. */
interface DrivenConnection {
  readonly signal: string;
  readonly port: string;
  readonly entity: string;
  /** The instance's label, when it has one, and its 1-based line. */
  readonly label?: string;
  readonly line: number;
}

/** A VHDL file of the run, tokenized once. */
interface TokenizedFile {
  readonly file: RunFile;
  readonly lines: readonly string[];
  readonly tokens: readonly SourceToken[];
}

/**
 * A warning, in GHDL's format, on the first assignment of every process or statement
 * that drives a signal an instance's output already drives. `analysisOf` gives the
 * detector's analysis of a run file (its units and blocks), as the editor keeps it.
 */
export function drivenOutputWarnings(snapshot: RunSnapshot, analysisOf: (fileId: string) => FileAnalysis | undefined): string[] {
  const files = snapshot.files.filter(isVhdlFile).map((file): TokenizedFile => {
    const lines = splitLines(file.content);
    return { file, lines, tokens: sourceTokens(tokenizeSource('vhdl', lines)) };
  });
  const entities = entityIndex(files);
  return files.flatMap(({ file, lines, tokens }) => {
    const analysis = analysisOf(file.id);
    if (analysis === undefined || analysis.language !== 'vhdl' || analysis.content !== file.content) return [];
    const starts = lineStarts(file.content);
    const connections = instanceConnections('vhdl', tokens);
    const declarations = new VhdlDeclarations(lines);
    return simulationBodiesOf(analysis)
      .filter((body) => isTestbench(entities.get(body.unitName.toLowerCase())))
      .flatMap((body) => {
        // An instance in an if- or case-generate may not exist when the simulation runs.
        const inBody = (c: InstanceConnection) => {
          const at = starts[tokens[c.formal].line] + tokens[c.formal].start;
          return at >= body.from && at < body.to && !body.mayNotRun.some((r) => at >= r.from && at < r.to);
        };
        const driven = connections.filter(inBody).flatMap((c) => drivenConnection(c, tokens, body, entities));
        return body.drivers.flatMap((driver) => {
          const connection = driven.find((d) => sameName(d.signal, driver.name));
          if (connection === undefined || !driver.drivesValue || !isResolvedSignal(declarations, driver.name, driver.line)) return [];
          const column = indexToGhdlColumn(lines[driver.line - 1] ?? '', driver.at - starts[driver.line - 1]);
          return [`${file.name}:${driver.line}:${column}:warning: ${projectCheckText.outputDrivenTwice(driver.name, connection)}`];
        });
      });
  });
}

/**
 * Every entity the run's VHDL files declare, by lower-case name, read from the tokens
 * (`entity <name> is`, on any lines, several on one): a name declared twice is ambiguous
 * and left out.
 */
function entityIndex(files: readonly TokenizedFile[]): ReadonlyMap<string, Entity> {
  const found = files.flatMap(({ tokens }) =>
    tokens.flatMap((token, i) => {
      const name = tokens[i + 1];
      if (!isWord(token, 'entity') || !isIdentifier(name) || !isWord(tokens[i + 2], 'is')) return [];
      return [{ name: name.text, ports: portClause(tokens, i + 3) }];
    }),
  );
  const byName = new Map<string, Entity[]>();
  for (const entity of found) byName.set(entity.name.toLowerCase(), [...(byName.get(entity.name.toLowerCase()) ?? []), entity]);
  return new Map([...byName].filter(([, all]) => all.length === 1).map(([name, [entity]]) => [name, entity]));
}

/**
 * The ports of the entity whose header goes on at token `from`, just after `is`: its
 * optional `generic (…);`, then its `port (…)`. Undefined when it has no port clause; a
 * `port` further on (in a declaration of the entity's) is not the entity's own. Each item
 * is `names : [mode] type`.
 */
function portClause(tokens: readonly SourceToken[], from: number): Port[] | undefined {
  const at = isWord(tokens[from], 'generic') && tokens[from + 1]?.text === '(' ? afterClause(tokens, from + 1) : from;
  return isWord(tokens[at], 'port') && tokens[at + 1]?.text === '(' ? portItems(tokens, at + 2) : undefined;
}

/** The token after the clause `( … );` whose `(` is token `open`. */
function afterClause(tokens: readonly SourceToken[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].text === '(') depth++;
    else if (tokens[i].text === ')' && --depth === 0) return tokens[i + 1]?.text === ';' ? i + 2 : i + 1;
  }
  return tokens.length;
}

const MODES = new Set(['in', 'out', 'inout', 'buffer', 'linkage']);

function portItems(tokens: readonly SourceToken[], from: number): Port[] {
  const ports: Port[] = [];
  let names: string[] = [];
  let depth = 1;
  let afterColon = false;
  for (let i = from; i < tokens.length && depth > 0; i++) {
    const token = tokens[i];
    if (token.text === '(') depth++;
    else if (token.text === ')') depth--;
    else if (depth === 1 && token.text === ';') [names, afterColon] = [[], false];
    else if (depth === 1 && token.text === ':' && !afterColon) {
      afterColon = true;
      const mode = tokens[i + 1]?.text.toLowerCase() ?? '';
      ports.push(...names.map((name) => ({ name, mode: MODES.has(mode) ? mode : 'in' })));
    } else if (depth === 1 && !afterColon && isIdentifier(token)) names.push(token.text);
  }
  return ports;
}

/** An architecture of a portless entity the run declares once: a testbench, which runs on its own. */
const isTestbench = (entity: Entity | undefined): boolean => entity !== undefined && entity.ports === undefined;

const isWord = (token: SourceToken | undefined, word: string): boolean => token !== undefined && token.type !== 'identifier' && token.text.toLowerCase() === word;

/** The connection, when it maps a whole `out`/`buffer` port to a plain signal the body declares. */
function drivenConnection(c: InstanceConnection, tokens: readonly SourceToken[], body: SimulationBody, entities: ReadonlyMap<string, Entity>): DrivenConnection[] {
  if (c.map !== 'port' || tokens[c.formal + 1]?.text !== '=>' || c.actualTo - c.actualFrom !== 1) return [];
  const actual = tokens[c.actualFrom];
  if (!isIdentifier(actual) || !body.declared.some((name) => sameName(name, actual.text))) return [];
  const entity = entities.get(c.unit.toLowerCase());
  const port = entity?.ports?.find((p) => sameName(p.name, tokens[c.formal].text));
  if (entity === undefined || port === undefined || (port.mode !== 'out' && port.mode !== 'buffer')) return [];
  const labelToken = c.label === undefined ? undefined : tokens[c.label];
  const line = (labelToken ?? tokens[c.formal]).line + 1;
  return [{ signal: actual.text, port: port.name, entity: entity.name, line, ...(labelToken !== undefined && { label: labelToken.text }) }];
}

function isResolvedSignal(declarations: VhdlDeclarations, name: string, line: number): boolean {
  const object = declarations.objectAt(name, line);
  return object?.objectClass === 'signal' && RESOLVED_TYPE.test(object.typeText);
}

/** The offset each line starts at, by 0-based line. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
