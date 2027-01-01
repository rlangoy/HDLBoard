// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Where in the design a check that failed inside the IEEE library belongs. GHDL
 * places it at the library's own line (`../../src/ieee2008/std_logic_1164-body.vhdl:202`),
 * which is in no project file, and names the design only on a later line, the
 * `instance:` path of the process that ran it (`/de1_soc/P0`). That path is followed
 * through the run's files (vhdlConcurrent.ts) to the statement; the line in it is the
 * one whose operator certainly got two sides of different lengths, else the
 * statement's first line. Where the path leads nowhere, or there is none (a check
 * that lets the run go on prints no path), only a line of the design that certainly
 * fails is taken, and only when it is the one. A marker on the wrong line is worse
 * than none. docs/editor_diagnostics_range_and_type_advice.md § 1.7. Pure.
 */

import type { RunSnapshot } from './diagnosticLocation';
import { languageOfName } from './fileKinds';
import { lengthCheckOperator } from './libraryMessages';
import { lengthMismatchesOn, operatorOffsets } from './operandLengthAdvice';
import { splitLines } from './textLines';
import { architectureBodies, statementsNamed, type ArchitectureBody, type ConcurrentStatement } from './vhdlConcurrent';
import { GenericsSetByInstances, VhdlDeclarations } from './vhdlDeclarations';
import { codeShape } from './vhdlExpression';
import { regionsIn } from './vhdlScopes';
import { entityHeaders } from './vhdlUnits';

/** The testbench HDLBoard's backend wraps a design in for a board run (server/src/tbTemplate.ts), and its instance. */
const BOARD_TESTBENCH = 'hdl_board_tb';
const BOARD_INSTANCE = 'uut';
/** The unit it writes around a testbench for the SPI memory, whose instance has the testbench's own name. */
const SPI_BENCH = 'hdl_spi_tb';

type SnapshotFile = RunSnapshot['files'][number];

interface ReadFile {
  readonly file: SnapshotFile;
  readonly lines: readonly string[];
  readonly architectures: readonly ArchitectureBody[];
  /** Read when first needed: most paths end before any width is asked. */
  declarations(): VhdlDeclarations;
}

/** Statement lists in one file: an architecture's, or a generate's branches. */
interface Scope {
  readonly read: ReadFile;
  readonly lists: readonly (readonly ConcurrentStatement[])[];
}

export interface LibraryCheckPlace {
  readonly fileId: string;
  readonly line: number;
  /** The statement's first line, not the operator's: the advice must not name one on it. */
  readonly atStatement?: true;
}

function readFiles(snapshot: RunSnapshot): ReadFile[] {
  const vhdl = snapshot.files.filter((file) => languageOfName(file.name) === 'vhdl');
  const genericsSet = new GenericsSetByInstances(vhdl.map((file) => file.content));
  return vhdl.map((file) => {
    const lines = splitLines(file.content);
    let declarations: VhdlDeclarations | undefined;
    return {
      file,
      lines,
      architectures: architectureBodies(file.content),
      declarations: () => (declarations ??= new VhdlDeclarations(lines, genericsSet)),
    };
  });
}

/** The architectures of `entity` in every file, or only the one named `architecture`. */
function architecturesOf(files: readonly ReadFile[], entity: string, architecture?: string): Scope[] {
  return files.flatMap((read) =>
    read.architectures
      .filter((body) => body.entity === entity && (architecture === undefined || body.name === architecture))
      .map((body) => ({ read, lists: [body.statements] })),
  );
}

/** The entity a board run's testbench instantiates: the one in the top file, or the unit run. */
function boardTopEntity(snapshot: RunSnapshot): string | undefined {
  const top = snapshot.files.find((file) => file.id === snapshot.top?.fileId);
  if (top === undefined) return undefined;
  const names = entityHeaders(top.content).map((header) => header.name.toLowerCase());
  const unit = snapshot.top?.unitName?.toLowerCase();
  if (unit !== undefined && names.includes(unit)) return unit;
  return names.length === 1 ? names[0] : undefined;
}

/** The scopes the path's first steps lead to, and the steps still to follow. */
function startOf(steps: readonly string[], files: readonly ReadFile[], snapshot: RunSnapshot): { scopes: Scope[]; rest: readonly string[] } {
  const [top, instance] = steps;
  if (top === SPI_BENCH) return { scopes: architecturesOf(files, instance), rest: steps.slice(2) };
  const scopes = architecturesOf(files, top);
  if (scopes.length > 0) return { scopes, rest: steps.slice(1) };
  const boardTop = top === BOARD_TESTBENCH && instance === BOARD_INSTANCE ? boardTopEntity(snapshot) : undefined;
  return boardTop === undefined ? { scopes: [], rest: [] } : { scopes: architecturesOf(files, boardTop), rest: steps.slice(2) };
}

/** One step into an instance, a generate or a block. */
function stepInto(scope: Scope, statement: ConcurrentStatement, files: readonly ReadFile[]): Scope[] {
  if (statement.kind === 'generate' || statement.kind === 'block') return [{ read: scope.read, lists: statement.bodies }];
  if (statement.kind === 'instance' && statement.unit !== undefined) return architecturesOf(files, statement.unit, statement.architecture);
  return [];
}

interface Candidate {
  readonly read: ReadFile;
  readonly statement: ConcurrentStatement;
}

/** The statements an `instance:` path can mean: one, unless a name or a branch is ambiguous. */
function statementsAt(path: string, files: readonly ReadFile[], snapshot: RunSnapshot): Candidate[] {
  const steps = path.split('/').filter((step) => step !== '').map((step) => step.toLowerCase());
  if (steps.length < 2) return [];
  let { scopes, rest } = startOf(steps, files, snapshot);
  if (rest.length === 0) return [];
  for (const step of rest.slice(0, -1)) {
    scopes = scopes.flatMap((scope) => statementsNamed(scope.lists, step).flatMap((statement) => stepInto(scope, statement, files)));
  }
  const last = rest[rest.length - 1];
  return scopes.flatMap((scope) => statementsNamed(scope.lists, last).map((statement) => ({ read: scope.read, statement })));
}

function lineAt(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (content[i] === '\n') line++;
  return line;
}

/** Lines `first` to `last` of `read` on which `operator` certainly gets two sides of different lengths. */
function failingLines(read: ReadFile, operator: string, first: number, last: number): number[] {
  const found: number[] = [];
  for (let line = first; line <= last; line++) {
    const text = read.lines[line - 1] ?? '';
    if (operatorOffsets(text, operator).length === 0) continue;
    if (lengthMismatchesOn(text, operator, { line, declarations: read.declarations() }).length > 0) found.push(line);
  }
  return found;
}

/**
 * The one line in the candidates that certainly fails, else the first line of the one
 * candidate: the statement, or the process with more than one such line (which ran
 * first depends on the values).
 */
function placeIn(candidates: readonly Candidate[], operator: string, files: readonly ReadFile[]): LibraryCheckPlace | undefined {
  // Two statements the path may mean (an if-generate's branches, two architectures):
  // a line that would fail in one says nothing of which one ran.
  if (candidates.length !== 1) return undefined;
  const [{ read, statement }] = candidates;
  const [first, last] = [lineAt(read.file.content, statement.start), lineAt(read.file.content, statement.end)];
  const sure = !mayHaveSkipped(read, statement) && !subprogramUses(files, operator);
  // Another use of the operator, on this line or another, may have failed first: its widths not known (generics).
  const uses = usesIn(read.lines.slice(first - 1, last), operator);
  const failing = sure && uses === 1 ? failingLines(read, operator, first, last) : [];
  return failing.length === 1 ? { fileId: read.file.id, line: failing[0] } : { fileId: read.file.id, line: first, atStatement: true };
}

/**
 * Whether a function or procedure of the design uses `operator`: a statement that calls
 * it may have failed there, before the line that certainly fails ran (or without it).
 */
function subprogramUses(files: readonly ReadFile[], operator: string): boolean {
  return files.some((read) => {
    const text = read.lines.join('\n');
    return regionsIn(read.lines)
      .filter((region) => region.kind === 'subprogram')
      .some((region) => text.slice(region.start, region.end).split('\n').some((line) => operatorOffsets(line, operator).length > 0));
  });
}

/** How often `lines` write `operator`. */
function usesIn(lines: readonly string[], operator: string): number {
  return lines.reduce((count, line) => count + operatorOffsets(line, operator).length, 0);
}

/** Every use of `operator` the design writes: two on one line count twice. */
function usesInDesign(files: readonly ReadFile[], operator: string): number {
  return files.reduce((count, read) => count + usesIn(read.lines, operator), 0);
}

/** Sequential statements that may not run every line of a process: a line that would fail may never have. */
const BRANCHING = /\b(?:if|case|loop|while|exit|next|return)\b/i;

function mayHaveSkipped(read: ReadFile, statement: ConcurrentStatement): boolean {
  if (statement.kind !== 'process') return false;
  const shape = read.file.content.slice(statement.start, statement.end).split('\n').map(codeShape).join('\n');
  return BRANCHING.test(shape.replace(/\bend\s+(?:if|case|loop)\b/gi, ''));
}

/**
 * Without a path: the one line of the whole design that writes `operator`, when it
 * certainly fails. Then nothing else can have run the operator, even code that never
 * runs (an if-generate's other branch) or widths not known (generics).
 */
function onlyFailingLine(files: readonly ReadFile[], operator: string): LibraryCheckPlace | undefined {
  if (usesInDesign(files, operator) !== 1) return undefined;
  const failing = files.flatMap((read) => failingLines(read, operator, 1, read.lines.length).map((line) => ({ fileId: read.file.id, line })));
  return failing.length === 1 ? failing[0] : undefined;
}

/**
 * Where a library check belongs in the design that ran, or undefined. `instance`:
 * GHDL's path of the process that ran it, when it printed one.
 */
export function placeLibraryCheck(message: string, instance: string | undefined, snapshot: RunSnapshot): LibraryCheckPlace | undefined {
  // A check that lets the run go on repeats, on every clock edge maybe: each run's
  // design is read once per message and path.
  const known = placed.get(snapshot) ?? new Map<string, LibraryCheckPlace | undefined>();
  placed.set(snapshot, known);
  const key = `${message}
${instance ?? ''}`;
  if (!known.has(key)) known.set(key, place(message, instance, snapshot));
  return known.get(key);
}

const placed = new WeakMap<RunSnapshot, Map<string, LibraryCheckPlace | undefined>>();

function place(message: string, instance: string | undefined, snapshot: RunSnapshot): LibraryCheckPlace | undefined {
  const operator = lengthCheckOperator(message);
  if (operator === undefined) return undefined;
  const files = readFiles(snapshot);
  const candidates = instance === undefined ? [] : statementsAt(instance, files, snapshot);
  if (candidates.length > 0) return placeIn(candidates, operator, files);
  return onlyFailingLine(files, operator);
}
