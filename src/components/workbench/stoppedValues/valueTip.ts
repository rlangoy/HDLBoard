// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the tooltip says about a hovered name after a run stopped on an error
 * (docs/impl_values_at_error.md § 5): its last recorded value in each instance of the
 * design unit it is declared in, written as VHDL writes such a value. Pure.
 */

import type { HdlSymbol } from '../symbols/types';
import type { RecordedSignal, StoppedValues } from './stoppedValues';

/** One line of the tooltip: the instance (none when there is only one) and the value. */
export interface TipRow {
  readonly instance?: string;
  readonly value: string;
}

export interface ValueTip {
  readonly name: string;
  readonly rows: readonly TipRow[];
  /** When the values are from, or why there is none; empty when there is nothing to say. */
  readonly note: string;
}

/** Kinds that have a value at run time; a variable gets a tooltip that says it is not recorded. */
const RECORDED_KINDS: ReadonlySet<HdlSymbol['kind']> = new Set(['signal', 'port']);
const VARIABLE_NOTE = 'A variable is not recorded; only signals and ports are.';
const NOT_RECORDED = 'not recorded';
const TOO_FAST = 'not recorded: it changes too often, like a clock';
/** The board testbench's own name: its `uut` is the student's top, named by no label of theirs. */
const BOARD_TESTBENCH = 'hdl_board_tb';
const BOARD_TOP_SCOPE = 'uut';
/** The unit around a testbench for the SPI memory, whose one instance is the testbench. */
const SPI_BENCH = 'hdl_spi_tb';

/** `architecture rtl of top`, `entity top is`, or a package, which has no instance. */
const DESIGN_UNIT = /^\s*(?:architecture\s+\w+\s+of\s+(?<arch>\w+)|entity\s+(?<entity>\w+)\s+is|package\s+(?:body\s+)?\w+)\b/i;

/** `component counter is`, or without `is`: its ports are the ports of entity `counter`. */
const COMPONENT_START = /^\s*component\s+(?<name>\w+)\b/i;
/** `end component;`, anywhere in a line: also after the ports, or on the line the component starts. */
const COMPONENT_END = /\bend\s+component\b/i;

/**
 * The entity whose architecture or declaration holds `line` (0-based), lower case, as GHDL
 * names it; inside a component declaration, the component's. A whole component declaration
 * above `line` is passed over, so a signal after it belongs to the architecture.
 */
export function entityAround(lines: readonly string[], line: number): string | undefined {
  let inComponentAbove = false;
  for (let index = line; index >= 0; index--) {
    const code = codeOf(lines[index] ?? '');
    if (index < line && COMPONENT_END.test(code)) inComponentAbove = true;
    const unit = unitStartedBy(code);
    if (unit === undefined) continue;
    if (!unit.component) return unit.name;
    if (!inComponentAbove) return unit.name;
    inComponentAbove = false;
  }
  return undefined;
}

/** A line without its string and character literals and its comment: `"end component"` is no end. */
const codeOf = (line: string): string => line.replace(/'.'|"(?:[^"]|"")*"/g, '""').replace(/--.*$/, '');

/** The design unit or component declaration `code` starts, its name lower case (undefined for a package). */
function unitStartedBy(code: string): { readonly name: string | undefined; readonly component: boolean } | undefined {
  const component = COMPONENT_START.exec(code)?.groups;
  if (component !== undefined) return { name: component.name.toLowerCase(), component: true };
  const groups = DESIGN_UNIT.exec(code)?.groups;
  return groups === undefined ? undefined : { name: (groups.arch ?? groups.entity)?.toLowerCase(), component: false };
}

/** The type mark after the declared name: `integer`, `std_logic_vector`, `unsigned`; undefined when not on that line. */
export function declaredTypeOf(lines: readonly string[], { declaration }: HdlSymbol): string | undefined {
  const rest = (lines[declaration.line] ?? '').slice(declaration.end).replace(/--.*$/, '');
  const match = /^[^:;]*:\s*(?:(?:in|out|inout|buffer|linkage)\s+)?(?<type>[A-Za-z]\w*(?:\.[A-Za-z]\w*)*)/i.exec(rest);
  return match?.groups?.type.split('.').at(-1)?.toLowerCase();
}

// ------------------------------------------------------------ values, as VHDL writes them

const BINARY = /^[01]+$/;
/** Decimal values are added to bit vectors up to this width: a longer number says little. */
const MAX_DECIMAL_BITS = 64;
const BOOLEAN_TYPES: ReadonlySet<string> = new Set(['boolean']);
const SIGNED_TYPES: ReadonlySet<string> = new Set(['signed', 'sfixed']);

/** A VCD vector is left-extended with 0, or with its first bit when that is X or Z (IEEE 1364 § 18.2.1). */
function fullWidth(bits: string, width: number): string {
  if (bits.length >= width) return bits;
  const fill = /^[xzXZ]/.test(bits) ? bits[0] : '0';
  return fill.repeat(width - bits.length) + bits;
}

/** The bits as a two's complement number when `signed`, else as an unsigned one. */
function bitsToBigInt(bits: string, signed: boolean): bigint {
  const unsigned = BigInt(`0b${bits}`);
  const negative = signed && bits.startsWith('1');
  return negative ? unsigned - BigInt(2) ** BigInt(bits.length) : unsigned;
}

function formatInteger({ value, width }: RecordedSignal): string {
  if (!BINARY.test(value)) return value;
  return bitsToBigInt(fullWidth(value, width), true).toString();
}

function formatBits({ value, width }: RecordedSignal, type: string | undefined): string {
  const bits = fullWidth(value, width);
  if (width === 1) return BOOLEAN_TYPES.has(type ?? '') ? String(bits === '1') : `'${bits}'`;
  const quoted = `"${bits}"`;
  if (!BINARY.test(bits) || width > MAX_DECIMAL_BITS) return quoted;
  return `${quoted} (${bitsToBigInt(bits, SIGNED_TYPES.has(type ?? ''))})`;
}

/** A recorded value as VHDL writes it: `7`, `'1'`, `true`, `"0101" (5)`, `idle`. */
export function formatValue(signal: RecordedSignal, type: string | undefined): string {
  if (signal.type === 'integer') return formatInteger(signal);
  if (signal.type === 'reg') return formatBits(signal, type);
  return signal.value;
}

// ------------------------------------------------------------ time

const THOUSAND = 1_000n;
const FS = 1n;
const PS = FS * THOUSAND;
const NS = PS * THOUSAND;
const US = NS * THOUSAND;
const MS = US * THOUSAND;
const TIME_UNITS: readonly (readonly [string, bigint])[] = [
  ['s', MS * THOUSAND],
  ['ms', MS],
  ['µs', US],
  ['ns', NS],
  ['ps', PS],
];
const MAX_DECIMALS = 6;

/** `28.005 ms`: the largest unit the time fills, without trailing zeros, at most six decimals. */
export function timeText(timeFs: string): string {
  const fs = BigInt(timeFs);
  const [unit, size] = TIME_UNITS.find(([, unitSize]) => fs >= unitSize) ?? ['fs', FS];
  const whole = fs / size;
  const fraction = (fs % size).toString().padStart(size.toString().length - 1, '0').slice(0, MAX_DECIMALS).replace(/0+$/, '');
  return `${whole}${fraction === '' ? '' : `.${fraction}`} ${unit}`;
}

// ------------------------------------------------------------ where a name's values are

/** The scope a signal belongs to: the longest instance path it lies under (`""`, the testbench, holds all). */
function ownerOf(path: string, scopePaths: readonly string[]): string {
  return scopePaths.filter((scope) => scope === '' || path.startsWith(`${scope}.`)).reduce((longest, scope) => (scope.length > longest.length ? scope : longest), '');
}

/** The scope of the student's top in a unit HDLBoard wrote around it; undefined when the top runs by itself. */
function wrappedTopScope({ scopes: [root, top] }: StoppedValues): string | undefined {
  if (root?.entity === BOARD_TESTBENCH) return BOARD_TOP_SCOPE;
  return root?.entity === SPI_BENCH ? top?.path : undefined;
}

/** What a scope path is called in the tooltip: below the student's top, their own labels. */
function instanceLabel(path: string, values: StoppedValues): string {
  const topScope = wrappedTopScope(values);
  if (path === topScope) return '';
  return topScope !== undefined && path.startsWith(`${topScope}.`) ? path.slice(topScope.length + 1) : path;
}

/** A name's place in one instance: the path below it, a generate's label included (`gen(0).g`). */
interface Found {
  readonly instance: string;
  readonly path: string;
}

/** Where the name is declared: its entity, and the generates and blocks around it, outermost first. */
interface Where {
  readonly name: string;
  readonly entity: string;
  readonly labels: readonly string[];
}

/**
 * A generate or block statement's head (`gen : for i in 0 to 3 generate`, over any number of
 * lines), or its end. A labelled `if` or `case` inside a process has a `;` before any
 * `generate`, so it is no head.
 */
const NESTING = /\b(?<label>\w+)\s*:\s*(?:(?:for|if|case)\b[^;]*?\bgenerate\b|block\b)|\bend\s+(?:generate|block)\b/gi;

/** The labels of the generates and blocks around a place in its design unit, lower case, outermost first. */
export function nestingLabels(lines: readonly string[], { line, start }: { line: number; start: number }): string[] {
  let unit = line;
  while (unit > 0 && !DESIGN_UNIT.test((lines[unit] ?? '').replace(/--.*$/, ''))) unit--;
  // The place's own line too, up to the name: `gen : if c generate signal count ...`.
  const before = [...lines.slice(unit, line), (lines[line] ?? '').slice(0, start)];
  const code = before.map((text) => text.replace(/--.*$/, '')).join('\n');
  const labels: string[] = [];
  for (const match of code.matchAll(NESTING)) {
    const label = match.groups?.label;
    if (label === undefined) labels.pop();
    else labels.push(label.toLowerCase());
  }
  return labels;
}

/** The generates and blocks between an instance and a name, without their indices: `gen(0).count` → `gen`. */
const labelsInPath = (relative: string): string => relative.split('.').slice(0, -1).map((scope) => scope.replace(/\(.*\)$/, '')).join('.');

/** Every path of the name in the instances of its entity, inside the same generates and blocks as its declaration. */
function pathsOf({ name, entity, labels }: Where, values: StoppedValues): Found[] {
  const scopePaths = values.scopes.map((scope) => scope.path);
  const lowerName = name.toLowerCase();
  const nesting = labels.join('.');
  const candidates = [...values.signals.map((signal) => signal.path), ...values.unrecorded, ...(values.fast ?? [])];
  return values.scopes
    .filter((scope) => scope.entity === entity)
    .flatMap((scope) => {
      const prefix = scope.path === '' ? '' : `${scope.path}.`;
      const inScope = (path: string) => path.startsWith(prefix) && ownerOf(path, scopePaths) === scope.path;
      const isName = (path: string) => path.split('.').at(-1) === lowerName && labelsInPath(path.slice(prefix.length)) === nesting;
      return candidates
        .filter((path) => inScope(path) && isName(path))
        .map((path) => ({ instance: instanceLabel(path.slice(0, Math.max(0, path.lastIndexOf('.'))), values), path }));
    });
}

function rowOf(found: Found, type: string | undefined, values: StoppedValues): TipRow {
  const signal = values.signals.find((candidate) => candidate.path === found.path);
  const missing = values.fast?.includes(found.path) ? TOO_FAST : NOT_RECORDED;
  const value = signal === undefined ? missing : formatValue(signal, type);
  return found.instance === '' ? { value } : { instance: found.instance, value };
}

function stopNote(values: StoppedValues): string {
  return values.timeFs === undefined ? 'The last value before the run stopped.' : `The last value before ${timeText(values.timeFs)}, when the run stopped.`;
}

/**
 * The tooltip for `symbol` in a file of `lines`, or undefined when the run has no value
 * for it: not a signal, port or variable, or not in an instance of the run.
 */
export function stoppedValueTip(symbol: HdlSymbol, lines: readonly string[], values: StoppedValues): ValueTip | undefined {
  const entity = entityAround(lines, symbol.declaration.line);
  const instantiated = entity !== undefined && values.scopes.some((scope) => scope.entity === entity);
  if (!instantiated) return undefined;
  if (symbol.kind === 'variable') return { name: symbol.name, rows: [], note: VARIABLE_NOTE };
  if (!RECORDED_KINDS.has(symbol.kind)) return undefined;
  const found = pathsOf({ name: symbol.name, entity, labels: nestingLabels(lines, symbol.declaration) }, values);
  if (found.length === 0) return undefined;
  const type = declaredTypeOf(lines, symbol);
  // When the values are from says nothing about a name that has none.
  const anyValue = found.some((place) => values.signals.some((signal) => signal.path === place.path));
  return { name: symbol.name, rows: found.map((place) => rowOf(place, type, values)), note: anyValue ? stopNote(values) : '' };
}
