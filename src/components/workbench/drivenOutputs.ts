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

import type { LocatedDiagnostic, RunSnapshot } from './diagnosticLocation';
import { topUnit } from './portlessTop';
import { projectCheckText } from './diagnosticText';
import { isVhdlFile } from './fileKinds';
import { indexToGhdlColumn } from './ghdlColumn';
import { tokenizeSource } from './highlight';
import { simulationBodiesOf } from './simOnly/drivers';
import type { SimulationBody, SimulationDriver } from './simOnly/driverTypes';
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

/** A place in a run file, as an editor marker needs it: file id, 1-based line, GHDL column. */
interface Place {
  readonly fileId: string;
  readonly line: number;
  readonly column: number;
}

/** A port of an entity's own port clause, its mode (`in` when none is written), and where its name is. */
interface Port {
  readonly name: string;
  readonly mode: string;
  readonly place: Place;
}

/** An entity of the run: its name as written, and its port clause, if it has one. */
interface Entity {
  readonly name: string;
  readonly ports: readonly Port[] | undefined;
}

/** A statement of the design that assigns the output: its file, 1-based line, text, and where it starts. */
interface DesignSource {
  readonly file: string;
  readonly line: number;
  readonly statement: string;
  readonly place: Place;
}

/** One `formal => signal` of a whole `out`/`buffer` port, in the architecture it is written in. */
interface DrivenConnection {
  readonly signal: string;
  readonly port: string;
  readonly entity: string;
  /** The instance's label, when it has one, and its 1-based line. */
  readonly label?: string;
  readonly line: number;
  /** The entity's `in` ports, in declaration order. */
  readonly inputs: readonly string[];
  /** Where the design assigns the output, when that is certain (§ 7b). */
  readonly source?: DesignSource;
  /** Where the port's name is declared in the entity. */
  readonly portPlace: Place;
}

/** An architecture of the run, with its name and the run file it is in. */
interface Architecture {
  readonly name: string;
  readonly source: TokenizedFile;
  readonly body: SimulationBody;
  /** Lower-case names the body declares (`name :`, a label or a block's port included, or `alias name`). */
  readonly declared: ReadonlySet<string>;
}

/** What the run's files show of the designs: their entities, and their architectures when every VHDL file's analysis is current. */
interface RunDesigns {
  readonly entities: ReadonlyMap<string, Entity>;
  readonly architectures: readonly Architecture[] | undefined;
}

/** A VHDL file of the run, tokenized once. */
interface TokenizedFile {
  readonly file: RunFile;
  readonly lines: readonly string[];
  /** The offset each line starts at, by 0-based line. */
  readonly starts: readonly number[];
  readonly tokens: readonly SourceToken[];
}

/** The unit a run starts: its top file, and the unit Start names in it, if any. */
export interface RunTop {
  readonly fileId: string;
  readonly unit: string | null;
}

export interface DrivenOutputChecks {
  /** The testbench's warnings, in GHDL's format, for the console and its editor. */
  readonly warnings: readonly string[];
  /** The design's side of each conflict: a quiet "!" on the design's line, located by file id (§ 7c). */
  readonly related: readonly LocatedDiagnostic[];
}

const NO_CHECKS: DrivenOutputChecks = { warnings: [], related: [] };

/** A testbench driver of a signal that instances' outputs drive too: every such connection, the first one named in its warning. */
interface Conflict {
  readonly driver: SimulationDriver;
  readonly connections: readonly [DrivenConnection, ...DrivenConnection[]];
}

/**
 * The run's top testbench (§ 7c Plan R1 #1), when it drives a signal an instance's output
 * drives too: a warning, in GHDL's format, on the first assignment of every process or
 * statement that does, and one quiet marker on the design's side of each. `analysisOf`
 * gives the detector's analysis of a run file (its units and blocks), as the editor keeps it.
 */
export function drivenOutputChecks(snapshot: RunSnapshot, analysisOf: (fileId: string) => FileAnalysis | undefined, top: RunTop | null): DrivenOutputChecks {
  const files = snapshot.files.filter(isVhdlFile).map((file): TokenizedFile => {
    const lines = splitLines(file.content);
    return { file, lines, starts: lineStarts(file.content), tokens: sourceTokens(tokenizeSource('vhdl', lines)) };
  });
  const topFile = top && files.find(({ file }) => file.id === top.fileId);
  const analysis = topFile && currentAnalysis(topFile.file, analysisOf);
  const unit = top && analysis && topUnit(analysis, top.unit);
  if (!unit) return NO_CHECKS;
  const designs: RunDesigns = { entities: entityIndex(files), architectures: architectures(files, analysisOf) };
  if (!isTestbench(designs.entities.get(unit.name.toLowerCase()))) return NO_CHECKS;
  // The testbench's architecture may sit in another run file; of several, which one GHDL
  // elaborates is not certain. A stale analysis elsewhere leaves only the top file's own.
  const ofTop = (body: SimulationBody) => sameName(body.unitName, unit.name);
  const own = designs.architectures?.filter((a) => ofTop(a.body)) ?? simulationBodiesOf(analysis).filter(ofTop).map((body) => ({ source: topFile, body }));
  if (own.length !== 1) return NO_CHECKS;
  const [{ source, body }] = own;
  const conflicts = conflictsOf(source, body, designs);
  return { warnings: conflicts.map((c) => warningOf(source, c)), related: relatedMarkers(source, conflicts) };
}

/** Every driver of the testbench's architecture whose signal instances' outputs drive too. */
function conflictsOf(testbench: TokenizedFile, body: SimulationBody, designs: RunDesigns): Conflict[] {
  const { lines, starts, tokens } = testbench;
  const declarations = new VhdlDeclarations(lines);
  // An instance in an if- or case-generate may not exist when the simulation runs.
  const inBody = (c: InstanceConnection) => {
    const at = starts[tokens[c.formal].line] + tokens[c.formal].start;
    return at >= body.from && at < body.to && !body.mayNotRun.some((r) => at >= r.from && at < r.to);
  };
  const driven = instanceConnections('vhdl', tokens)
    .filter(inBody)
    .flatMap((c) => drivenConnection(c, tokens, body, designs));
  return body.drivers.flatMap((driver): Conflict[] => {
    const [first, ...rest] = driven.filter((d) => sameName(d.signal, driver.name));
    if (first === undefined || !driver.drivesValue || !isResolvedSignal(declarations, driver.name, driver.line)) return [];
    return [{ driver, connections: [first, ...rest] }];
  });
}

function warningOf({ file, lines, starts }: TokenizedFile, { driver, connections: [connection] }: Conflict): string {
  const column = indexToGhdlColumn(lines[driver.line - 1] ?? '', driver.at - starts[driver.line - 1]);
  return `${file.name}:${driver.line}:${column}:warning: ${projectCheckText.outputDrivenTwice(driver.name, connection)}`;
}

/**
 * One quiet marker per design place and port (§ 7c), for every output connected to a
 * driven signal: on the quoted assignment, or else on the port's name. It names the
 * testbench's first driving statement (by place in the file) and how many more there are.
 */
function relatedMarkers(testbench: TokenizedFile, conflicts: readonly Conflict[]): LocatedDiagnostic[] {
  const startOf = (driver: SimulationDriver) => driver.value?.start ?? driver.at;
  const pairs = conflicts
    .flatMap(({ driver, connections }) => connections.map((connection) => ({ driver, connection })))
    .sort((a, b) => startOf(a.driver) - startOf(b.driver));
  // The testbench's drivers per marker, each once (by process and signal, as the driver scan
  // tells them apart): two instances sharing a signal are one driving place.
  const groups = new Map<string, { first: (typeof pairs)[number]; drivers: Set<string> }>();
  for (const pair of pairs) {
    const place = pair.connection.source?.place ?? pair.connection.portPlace;
    const key = `${place.fileId}:${place.line}:${pair.connection.port.toLowerCase()}`;
    const group = groups.get(key) ?? { first: pair, drivers: new Set<string>() };
    group.drivers.add(`${pair.driver.source}:${pair.driver.signal}`);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ first: { driver, connection }, drivers }) => {
    const more = drivers.size - 1;
    const place = connection.source?.place ?? connection.portPlace;
    const testbenchLine = { file: testbench.file.name, line: driver.value?.line ?? driver.line, statement: clipped(driver.value?.text ?? driver.name) };
    const by = { ...connection, onPort: connection.source === undefined, testbench: testbenchLine, more };
    return { ...place, severity: 'warning', message: projectCheckText.outputAlsoDriven(by), details: [], quiet: true };
  });
}

/**
 * Every entity the run's VHDL files declare, by lower-case name, read from the tokens
 * (`entity <name> is`, on any lines, several on one): a name declared twice is ambiguous
 * and left out.
 */
function entityIndex(files: readonly TokenizedFile[]): ReadonlyMap<string, Entity> {
  const found = files.flatMap((source) =>
    source.tokens.flatMap((token, i, tokens) => {
      const name = tokens[i + 1];
      if (!isWord(token, 'entity') || !isIdentifier(name) || !isWord(tokens[i + 2], 'is')) return [];
      return [{ name: name.text, ports: portClause(source, i + 3) }];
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
function portClause(source: TokenizedFile, from: number): Port[] | undefined {
  const { tokens } = source;
  const at = isWord(tokens[from], 'generic') && tokens[from + 1]?.text === '(' ? afterClause(tokens, from + 1) : from;
  return isWord(tokens[at], 'port') && tokens[at + 1]?.text === '(' ? portItems(source, at + 2) : undefined;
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

function portItems(source: TokenizedFile, from: number): Port[] {
  const { tokens } = source;
  const ports: Port[] = [];
  let names: SourceToken[] = [];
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
      ports.push(...names.map((name) => ({ name: name.text, mode: MODES.has(mode) ? mode : 'in', place: tokenPlace(source, name) })));
    } else if (depth === 1 && !afterColon && isIdentifier(token)) names.push(token);
  }
  return ports;
}

/** An architecture of a portless entity the run declares once: a testbench, which runs on its own. */
const isTestbench = (entity: Entity | undefined): boolean => entity !== undefined && entity.ports === undefined;

const isWord = (token: SourceToken | undefined, word: string): boolean => token !== undefined && token.type !== 'identifier' && token.text.toLowerCase() === word;

/** The connection, when it maps a whole `out`/`buffer` port to a plain signal the body declares. */
function drivenConnection(c: InstanceConnection, tokens: readonly SourceToken[], body: SimulationBody, designs: RunDesigns): DrivenConnection[] {
  if (c.map !== 'port' || tokens[c.formal + 1]?.text !== '=>' || c.actualTo - c.actualFrom !== 1) return [];
  const actual = tokens[c.actualFrom];
  if (!isIdentifier(actual) || !body.declared.some((name) => sameName(name, actual.text))) return [];
  const entity = designs.entities.get(c.unit.toLowerCase());
  const port = entity?.ports?.find((p) => sameName(p.name, tokens[c.formal].text));
  if (entity?.ports === undefined || port === undefined || (port.mode !== 'out' && port.mode !== 'buffer')) return [];
  const labelToken = c.label === undefined ? undefined : tokens[c.label];
  const line = (labelToken ?? tokens[c.formal]).line + 1;
  const inputs = entity.ports.filter((p) => p.mode === 'in').map((p) => p.name);
  const source = designSource(designs, tokens, c, port.name);
  const label = labelToken !== undefined && { label: labelToken.text };
  return [{ signal: actual.text, port: port.name, entity: entity.name, line, inputs, portPlace: port.place, ...label, ...(source !== undefined && { source }) }];
}

/**
 * Where the instantiated design assigns `port`, only when it is certain which architecture
 * runs: an `entity work.x(arch)` instance names it, an `entity work.x` instance has the
 * run's only architecture of `x` (a component instance may be bound elsewhere by a
 * configuration). The assignment drives a value and is outside every generate (a
 * for-generate's range may be empty). Undefined otherwise: the warning then says what an
 * output port does, without a line.
 */
function designSource(designs: RunDesigns, tokens: readonly SourceToken[], c: InstanceConnection, port: string): DesignSource | undefined {
  if (designs.architectures === undefined || c.unitAt === undefined || !isEntityInstance(tokens, c.unitAt)) return undefined;
  const named = selectedArchitecture(tokens, c.unitAt);
  const candidates = designs.architectures.filter((a) => sameName(a.body.unitName, c.unit) && (named === undefined || sameName(a.name, named)));
  if (candidates.length !== 1) return undefined;
  const [{ body, source }] = candidates;
  // The architecture cannot redeclare its port: a declaration of the name in the body is a
  // block's signal or port, an alias, or a parameter, which may hide the port where it is assigned.
  if (candidates[0].declared.has(port.toLowerCase())) return undefined;
  const outside = (at: number) => !body.generates.some((g) => at >= g.from && at < g.to);
  const value = body.drivers.flatMap((d) => (d.signal === port.toLowerCase() && d.value !== undefined && outside(d.value.at) ? [d.value] : [])).sort((a, b) => a.at - b.at)[0];
  return value && { file: source.file.name, line: value.line, statement: clipped(value.text), place: offsetPlace(source, value.start) };
}

/**
 * `entity work.x` or `entity x`: the instance names an entity of the run's own library,
 * not a component. `entity other.x` is another library's `x`, which the run's files are not.
 */
function isEntityInstance(tokens: readonly SourceToken[], unitAt: number): boolean {
  if (tokens[unitAt - 1]?.text !== '.') return isWord(tokens[unitAt - 1], 'entity');
  return tokens[unitAt - 2]?.text.toLowerCase() === 'work' && isWord(tokens[unitAt - 3], 'entity');
}

/** The architecture of `entity work.x(rtl)`, when one is named. */
function selectedArchitecture(tokens: readonly SourceToken[], unitAt: number): string | undefined {
  const name = tokens[unitAt + 2];
  return tokens[unitAt + 1]?.text === '(' && isIdentifier(name) && tokens[unitAt + 3]?.text === ')' ? name.text : undefined;
}

const MAX_STATEMENT = 60;

const clipped = (statement: string): string => (statement.length > MAX_STATEMENT ? `${statement.slice(0, MAX_STATEMENT - 1)}…` : statement);

/**
 * Every architecture of the run's VHDL files, named from its tokens (`architecture <name>
 * of`, comments anywhere between). Undefined when a file's analysis is missing or stale,
 * or a body's name cannot be read: one could then be missed or miscounted.
 */
function architectures(files: readonly TokenizedFile[], analysisOf: (fileId: string) => FileAnalysis | undefined): Architecture[] | undefined {
  const found: Architecture[] = [];
  for (const source of files) {
    const { file, tokens, starts } = source;
    const analysis = currentAnalysis(file, analysisOf);
    if (analysis === undefined) return undefined;
    const offsetOf = (t: SourceToken) => starts[t.line] + t.start;
    for (const body of simulationBodiesOf(analysis)) {
      const keyword = tokens.findIndex((t) => offsetOf(t) >= body.from);
      const name = tokens[keyword + 1];
      if (!isWord(tokens[keyword], 'architecture') || offsetOf(tokens[keyword]) >= body.to || !isIdentifier(name) || !isWord(tokens[keyword + 2], 'of')) return undefined;
      const inBody = tokens.filter((t) => offsetOf(t) >= body.from && offsetOf(t) < body.to);
      found.push({ name: name.text, source, body, declared: declaredNames(inBody) });
    }
  }
  return found;
}

/**
 * What a body declares, lower case, labels included: every name of a list before `:`
 * (`signal a, b : …`), and the name after `alias` (which the highlighter does not mark
 * as a keyword).
 */
function declaredNames(tokens: readonly SourceToken[]): ReadonlySet<string> {
  const names = new Set<string>();
  tokens.forEach((t, i) => {
    if (isIdentifier(t) && tokens[i - 1]?.text.toLowerCase() === 'alias') names.add(t.text.toLowerCase());
    if (!isIdentifier(t) || tokens[i + 1]?.text !== ':') return;
    for (let j = i; isIdentifier(tokens[j]); j -= 2) {
      names.add(tokens[j].text.toLowerCase());
      if (tokens[j - 1]?.text !== ',') break;
    }
  });
  return names;
}

/** The detector's analysis of a VHDL run file, when it was made from the file as it is now. */
function currentAnalysis(file: RunFile, analysisOf: (fileId: string) => FileAnalysis | undefined): FileAnalysis | undefined {
  const analysis = analysisOf(file.id);
  return analysis !== undefined && analysis.language === 'vhdl' && analysis.content === file.content ? analysis : undefined;
}

function isResolvedSignal(declarations: VhdlDeclarations, name: string, line: number): boolean {
  const object = declarations.objectAt(name, line);
  return object?.objectClass === 'signal' && RESOLVED_TYPE.test(object.typeText);
}

/** Where a token is, as a marker needs it. */
function tokenPlace({ file, lines }: TokenizedFile, token: SourceToken): Place {
  return { fileId: file.id, line: token.line + 1, column: indexToGhdlColumn(lines[token.line] ?? '', token.start) };
}

/** Where an offset of the file is, as a marker needs it. */
function offsetPlace({ file, lines, starts }: TokenizedFile, offset: number): Place {
  let line = 0;
  while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
  return { fileId: file.id, line: line + 1, column: indexToGhdlColumn(lines[line] ?? '', offset - starts[line]) };
}

/** The offset each line starts at, by 0-based line. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
