// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The multiple-driver check (docs/impl_sim_only_warnings.md § 8.1). On the FPGA a
 * signal is one wire with one source; two processes, or a process and a concurrent
 * statement, that both drive the same bits fight, and synthesis refuses the design
 * ("can't resolve multiple constant drivers"). The simulator resolves it to 'X'.
 * One driver is one process / `always` block, or one concurrent statement. A driver
 * that drives 'Z' is a tri-state bus and never clashes. Pure; each body's drivers are
 * cached with the file's scan.
 */

import type { CodeBlock, FileAnalysis } from '../tbDetect/types';
import { bitRange, overlap, type Bits } from './bits';
import { conditionalGenerates, DRIVER_LANGUAGES, vhdlGenerates, type BodyText, type DriverLanguage } from './driverLanguages';
import type { Assignment, BodyDrivers, Driver, DriverConflict, SimulationBody, SimulationDriver } from './driverTypes';
import { isHidden, scannedFile, type ScannedFile, type ScannedUnit } from './scan';
import type { DesignView } from './types';
import { definedUnitKey, unitRefKey } from './unitRef';
import { declaredRanges, verilogConstants } from './verilogDeclarations';
import { vhdlWiringBounds } from './vhdlWiring';

const cache = new WeakMap<FileAnalysis, readonly BodyDrivers[]>();

/** The drivers of every architecture and module of the file. */
export function bodyDriversOf(file: FileAnalysis): readonly BodyDrivers[] {
  const cached = cache.get(file);
  if (cached) return cached;
  const scan = scannedFile(file);
  const bodies = scan.units.flatMap((unit) => bodiesOf(scan, unit));
  cache.set(file, bodies);
  return bodies;
}

const ARCHITECTURE_START = /^\s*architecture\b/i;

/** VHDL: each architecture of the unit, alternatives of each other; Verilog: the module. */
function bodyRanges(scan: ScannedFile, unit: ScannedUnit['unit']): readonly { readonly from: number; readonly to: number }[] {
  return scan.file.language === 'vhdl' ? unit.ranges.filter((r) => ARCHITECTURE_START.test(scan.code.slice(r.from, r.to))) : unit.ranges;
}

function bodiesOf(scan: ScannedFile, { unit, ownsUnit }: ScannedUnit): BodyDrivers[] {
  const ranges = bodyRanges(scan, unit);
  const language = DRIVER_LANGUAGES[scan.file.language];
  return ranges.map((r) => {
    const body: BodyText = { code: scan.code, source: scan.file.content, from: r.from, to: r.to };
    const blocks = unit.blocks.filter((b) => b.from >= r.from && b.to <= r.to);
    const drivers = withoutReleasedBits(driversIn({ scan, language, blocks }, language.assignments(body)), scan, r);
    return { fileId: scan.file.fileId, unitName: unit.name, ownsUnit, drivers, declared: language.declared(body) };
  });
}

/**
 * The drivers of every architecture and module of the file as the simulator runs them
 * (docs/impl_testbench_run_fixes.md § 5): unlike `bodyDriversOf`, which reads the code as
 * synthesis does, nothing is hidden (a testbench's stimulus may sit in `translate_off`
 * code), a VHDL assignment releases its target only when its whole value is 'Z', a driver
 * of 'Z' in one assignment and a value in another still drives, a for-generate's
 * assignments count, and every block is a source, `initial` blocks included. Each body keeps its offsets, so what is
 * found in it can be joined by place, not by unit name.
 */
export function simulationBodiesOf(file: FileAnalysis): readonly SimulationBody[] {
  const cached = simulationCache.get(file);
  if (cached) return cached;
  const scan = scannedFile(file);
  const bodies = scan.units.flatMap(({ unit, ownsUnit }) => bodyRanges(scan, unit).map((r) => simulationBody(scan, { unit, ownsUnit }, r)));
  simulationCache.set(file, bodies);
  return bodies;
}

function simulationBody(scan: ScannedFile, { unit, ownsUnit }: ScannedUnit, r: { from: number; to: number }): SimulationBody {
  const language = DRIVER_LANGUAGES[scan.file.language];
  const body: BodyText = { code: scan.code, source: scan.file.content, from: r.from, to: r.to };
  const blocks = unit.blocks.filter((b) => b.from >= r.from && b.to <= r.to);
  const drivers = new Map<string, SimulationDriver>();
  for (const a of language.assignments(body, true)) {
    const source = blocks.find((b) => a.at >= b.from && a.at < b.to)?.from ?? a.at;
    const signal = language.key(a.target);
    const id = `${source}:${signal}`;
    const known = drivers.get(id) ?? { source, signal, name: a.target, at: a.at, line: scan.lineOf(a.at), drivesValue: false };
    drivers.set(id, withSimulatedAssignment(scan, known, a));
  }
  const vhdl = scan.file.language === 'vhdl';
  return {
    fileId: scan.file.fileId,
    unitName: unit.name,
    ownsUnit,
    from: r.from,
    to: r.to,
    drivers: [...drivers.values()],
    declared: language.declared(body),
    mayNotRun: vhdl ? conditionalGenerates(body) : [],
    generates: vhdl ? vhdlGenerates(body) : [],
  };
}

/** The driver with one more of its assignments: it drives a value once one does, and keeps the first that does. */
function withSimulatedAssignment(scan: ScannedFile, driver: SimulationDriver, a: Assignment): SimulationDriver {
  if (driver.value !== undefined || releasesOnly(scan, a)) return driver;
  const start = selectedStart(scan.code, a.at);
  return { ...driver, drivesValue: true, value: { at: a.at, start, line: scan.lineOf(start), text: statementText(scan, start, a.at) } };
}

/**
 * The VHDL statement from `start` (its `with`, for a selected assignment) through the `;`
 * after its target at `at`, as written: comments taken out, string literals kept whole,
 * whitespace collapsed.
 */
function statementText(scan: ScannedFile, start: number, at: number): string {
  const end = scan.code.indexOf(';', at);
  return withoutComments(scan, start, end < 0 ? scan.code.length : end + 1).replace(/\s+/g, ' ').trim();
}

/** `with sel select LEDR <= …`: the target follows `select` (or VHDL-2008's `select?`), and the statement starts at `with`. */
function selectedStart(code: string, at: number): number {
  const from = code.lastIndexOf(';', at - 1) + 1;
  const prefix = code.slice(from, at);
  const selected = /\bwith\b(?:(?!\bwith\b)[\s\S])*\bselect\b\??\s*(?:\w+\s*:\s*)?$/i.exec(prefix);
  return selected ? from + selected.index : at;
}

/**
 * The source from `from` to `to`, without its comments. The blanked code has both
 * comments and string literals blank: a blank stretch that starts with `"` is a literal
 * (a doubled `""` stays inside it), one that starts with `--` or `/*` a comment.
 */
function withoutComments(scan: ScannedFile, from: number, to: number): string {
  const source = scan.file.content;
  let text = '';
  let i = from;
  while (i < to) {
    const blanked = /\s/.test(scan.code[i]) && !/\s/.test(source[i]);
    const part = blanked ? blankedPart(source, i) : undefined;
    if (part === undefined) {
      text += source[i];
      i++;
    } else {
      const end = Math.min(part.end, to);
      text += part.keep ? source.slice(i, end) : ' ';
      i = end;
    }
  }
  return text;
}

/** The blanked stretch at `i`: a comment, dropped, or a string literal, kept; undefined for anything else. */
function blankedPart(source: string, i: number): { end: number; keep: boolean } | undefined {
  if (source.startsWith('--', i)) return { end: indexOrEnd(source, '\n', i), keep: false };
  if (source.startsWith('/*', i)) return { end: indexOrEnd(source, '*/', i + 2) + 2, keep: false };
  if (source[i] === '"') return { end: stringEnd(source, i), keep: true };
  return undefined;
}

const indexOrEnd = (text: string, found: string, from: number): number => {
  const at = text.indexOf(found, from);
  return at < 0 ? text.length : at;
};

/** Just past the string literal whose `"` is at `open`: a doubled `""` is a quote inside it. */
function stringEnd(source: string, open: number): number {
  for (let j = open + 1; j < source.length; j++) {
    if (source[j] === '\n') return j;
    if (source[j] !== '"') continue;
    if (source[j + 1] !== '"') return j + 1;
    j++;
  }
  return source.length;
}

const simulationCache = new WeakMap<FileAnalysis, readonly SimulationBody[]>();

/** A VHDL value that is nothing but 'Z': `'Z'`, `"ZZZZ"`, `(others => 'Z')`, perhaps `after` a time. */
const VHDL_RELEASE = /^\s*(?:'z'|"[z_]+"|\(\s*others\s*=>\s*'z'\s*\))(?:\s+after\s+[^;]*)?\s*$/i;

/**
 * Whether an assignment only releases its target. In VHDL only when its whole value is
 * 'Z': `x <= '1' when en else 'Z'` drives '1', and a 'Z' in a comment is no value.
 * Verilog keeps the synthesis scan's reading.
 */
function releasesOnly(scan: ScannedFile, a: Assignment): boolean {
  if (scan.file.language !== 'vhdl') return a.tristate;
  const operator = scan.code.indexOf('<=', a.at);
  if (operator < 0) return false;
  const end = scan.code.indexOf(';', operator);
  const value = scan.file.content.slice(operator + 2, end < 0 ? scan.code.length : end);
  return VHDL_RELEASE.test(value.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' '));
}

interface BodyContext {
  readonly scan: ScannedFile;
  readonly language: DriverLanguage;
  readonly blocks: readonly CodeBlock[];
}

/** Assignments grouped by source and signal; those in code hidden from synthesis, or in an `initial` block, drive nothing. */
function driversIn(context: BodyContext, assignments: readonly Assignment[]): Driver[] {
  const drivers = new Map<string, Driver>();
  for (const driven of assignments.flatMap((a) => drivenBy(context, a))) {
    const id = `${driven.source}:${driven.signal}`;
    const known = drivers.get(id);
    drivers.set(id, known ? withAssignment(known, driven) : driven);
  }
  return [...drivers.values()];
}

/** The assignment as a driver of its own, or nothing when it drives nothing on the FPGA. */
function drivenBy({ scan, language, blocks }: BodyContext, a: Assignment): Driver[] {
  const line = scan.lineOf(a.at);
  const block = blocks.find((b) => a.at >= b.from && a.at < b.to);
  if (isHidden(line, scan.hidden) || (block && block.kind !== language.drivingBlock)) return [];
  const source = block?.from ?? a.at;
  const [bits, tristateBits] = a.tristate ? [[], [a.bits]] : [[a.bits], []];
  return [{ source, signal: language.key(a.target), name: a.target, bits, tristateBits, line }];
}

/** A later assignment of the same source: its bits join the driver, which keeps its first line. */
const withAssignment = (driver: Driver, later: Driver): Driver => ({
  ...driver,
  bits: [...driver.bits, ...later.bits],
  tristateBits: [...driver.tristateBits, ...later.tristateBits],
});

/** The drivers with the bits they release (`'Z'`) taken out; declared bounds are read only when one releases part of a vector. */
function withoutReleasedBits(drivers: Driver[], scan: ScannedFile, { from, to }: { from: number; to: number }): Driver[] {
  if (!drivers.some((d) => d.tristateBits.length > 0 && d.bits.length > 0)) return drivers;
  const boundsOf = driverBounds(scan, from, to);
  return drivers.map((d) => drivenAlone(d, boundsOf));
}

/**
 * The bits a driver drives alone: those its own 'Z' writes meet are a tri-state bus, left
 * out. A 'Z' write to a bit known only while running may meet any of them: the whole
 * driver is a bus then. So is a write whose bits cannot be laid against the 'Z' (a vector
 * of unknown bounds).
 */
function drivenAlone(driver: Driver, boundsOf: (driver: Driver) => Bits | undefined): Driver {
  if (!driver.tristateBits.length) return driver;
  let bits = driver.bits;
  for (const z of driver.tristateBits) {
    if (z.kind !== 'range') return { ...driver, bits: [] };
    bits = bits.flatMap((b) => {
      const range = b.kind === 'all' ? boundsOf(driver) : b;
      if (range?.kind !== 'range') return [];
      if (!overlap(z, range)) return [range];
      const before = range.low < z.low ? [bitRange(range.low, z.low - 1)] : [];
      const after = range.high > z.high ? [bitRange(z.high + 1, range.high)] : [];
      return [...before, ...after];
    });
  }
  return { ...driver, bits };
}

/** The declared bit range of a driver's signal in the body `from`..`to`, to cut released bits out of a whole-vector write. */
function driverBounds(scan: ScannedFile, from: number, to: number): (driver: Driver) => Bits | undefined {
  if (scan.file.language === 'vhdl') {
    const at = vhdlWiringBounds(scan.code);
    return (driver) => {
      const range = at(driver.line)(driver.name);
      return range && bitRange(range.left, range.right);
    };
  }
  const module = scan.code.slice(from, to);
  const ranges = declaredRanges(module, verilogConstants(module));
  return (driver) => {
    const range = ranges(driver.name);
    return range && bitRange(range.msb, range.lsb);
  };
}

/** Every driver in hardware code that clashes with another driver of the same bits. */
export function driverConflicts(view: DesignView): DriverConflict[] {
  return [...view.raw.byFile.values()].flatMap((file) =>
    bodyDriversOf(file)
      .filter((body) => isHardware(view, body))
      .flatMap((body) => conflictsIn(body, signalsOf(view, body))),
  );
}

function unitKeyOf(view: DesignView, body: BodyDrivers): string | undefined {
  const language = view.raw.byFile.get(body.fileId)?.language;
  if (language === undefined) return undefined;
  return body.ownsUnit ? unitRefKey(body.fileId, language, body.unitName) : definedUnitKey(view.raw, language, body.unitName);
}

const isHardware = (view: DesignView, body: BodyDrivers): boolean => {
  const key = unitKeyOf(view, body);
  return key !== undefined && view.hardware.hardware.has(key) && !view.hardware.testbenchFiles.has(body.fileId);
};

/** The names a body can drive: its declared signals and its unit's ports, which may be in another file (§ 4.1). */
function signalsOf(view: DesignView, body: BodyDrivers): Set<string> {
  const file = view.raw.byFile.get(body.fileId);
  if (!file) return new Set();
  const key = DRIVER_LANGUAGES[file.language].key;
  const unitKey = unitKeyOf(view, body);
  const units = [...view.raw.byFile.values()].flatMap((f) => f.units.map((u) => ({ key: unitRefKey(f.fileId, f.language, u.name), u })));
  const ports = units.find((entry) => entry.key === unitKey)?.u.portNames ?? [];
  return new Set([...body.declared, ...ports].map(key));
}

function conflictsIn(body: BodyDrivers, signals: ReadonlySet<string>): DriverConflict[] {
  const drivers = body.drivers.filter((d) => signals.has(d.signal) && d.bits.length > 0);
  return drivers.flatMap((driver) => {
    const others = drivers.filter((d) => d !== driver && d.signal === driver.signal && clash(d, driver));
    if (others.length === 0) return [];
    return [{ fileId: body.fileId, line: driver.line, signal: driver.name, otherLines: others.map((d) => d.line).sort((a, b) => a - b) }];
  });
}

const clash = (a: Driver, b: Driver): boolean => a.bits.some((x) => b.bits.some((y) => overlap(x, y)));
