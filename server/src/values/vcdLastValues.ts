// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The last value of every signal in a VCD, read as it streams in
 * (docs/impl_values_at_error.md § 4.4). Only one value per signal is kept, so a
 * replay of any length costs the same memory. Pure: fed text, asked for the result.
 *
 * GHDL's VCD, as measured: `$scope module <name> $end` … `$upscope $end`, one
 * `$var <type> <width> <id> <name>[range] $end` per signal, `$comment <name> is not
 * handled $end` for a record, then `#<fs>` lines and value changes (`b0101 !`,
 * `sidle %`, `1(`). Windows lines end in `\r\n`.
 */

/** One signal and its last value, as GHDL wrote it. */
export interface RecordedSignal {
  /** Scope names and the signal's, joined by `.`, below the root scope: `uut.u1.inner`. */
  readonly path: string;
  /** The VCD type: `reg`, `integer`, `string`, `real`. */
  readonly type: string;
  readonly width: number;
  readonly value: string;
}

export interface LastValues {
  /** The last time step's `#` time, in fs; undefined before the first. */
  readonly timeFs?: string;
  readonly signals: readonly RecordedSignal[];
  /** Signals GHDL could not record (records), or that went past the limits. */
  readonly unrecorded: readonly string[];
}

export interface VcdLimits {
  readonly maxSignals: number;
  readonly maxValueChars: number;
  /** The sum of the widths of the signals kept: what one VALUES frame may carry of values. */
  readonly maxTotalChars: number;
}

/** docs/impl_values_at_error.md D8. */
export const VCD_LIMITS: VcdLimits = { maxSignals: 5_000, maxValueChars: 4_096, maxTotalChars: 1_048_576 };

/** What a line holds besides its value: the kind, a space and the identifier. */
const LINE_OVERHEAD_CHARS = 256;

interface Declared {
  readonly path: string;
  readonly type: string;
  readonly width: number;
}

const SCOPE = /^\$scope\s+\S+\s+(?<name>\S+)\s+\$end$/;
const VAR = /^\$var\s+(?<type>\S+)\s+(?<width>\d+)\s+(?<id>\S+)\s+(?<name>[^\s[]+)/;
const NOT_HANDLED = /^\$comment\s+(?<name>\S+)\s+is not handled\s+\$end$/;
const SCALAR_VALUE = /^[01xzXZUWLH-]$/;

export class VcdLastValues {
  private readonly limits: VcdLimits;
  private readonly scopes: string[] = [];
  // By VCD identifier: several signals may share one, when they are the same net.
  private readonly declared = new Map<string, Declared[]>();
  private declaredCount = 0;
  private readonly values = new Map<string, string>();
  private readonly changes = new Map<string, number>();
  private readonly unrecorded: string[] = [];
  private inHeader = true;
  private totalChars = 0;
  private timeFs: string | undefined;
  private rest = '';
  /** A line too long to keep is being skipped up to its newline. */
  private dropping = false;

  constructor(limits: VcdLimits = VCD_LIMITS) {
    this.limits = limits;
  }

  /** Reads `text`; a line cut at its end waits for the next chunk. */
  push(text: string): void {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() ?? '';
    // The end of a line already dropped, up to its newline, is no line of its own.
    if (this.dropping && lines.length > 0) {
      lines.shift();
      this.dropping = false;
    }
    // A line longer than any value kept is dropped as it streams in, so memory stays bounded.
    if (this.dropping || this.rest.length > this.limits.maxValueChars + LINE_OVERHEAD_CHARS) {
      this.rest = '';
      this.dropping = true;
    }
    for (const line of lines) this.readLine(line.trim());
  }

  /** The values read so far: a last line with no newline is dropped, as a run cut short may leave one. */
  result(): LastValues {
    const signals = [...this.declared].flatMap(([id, sharing]) => {
      const value = this.values.get(id);
      return value === undefined ? [] : sharing.map((signal) => ({ ...signal, value }));
    });
    return { timeFs: this.timeFs, signals, unrecorded: this.unrecorded };
  }

  /** How many times each signal's value was written, by path: the survey's measure of a signal's cost (§ 4.7). */
  changeCounts(): ReadonlyMap<string, number> {
    return new Map([...this.declared].flatMap(([id, sharing]) => sharing.map(({ path }) => [path, this.changes.get(id) ?? 0] as const)));
  }

  private readLine(line: string): void {
    if (line === '') return;
    if (this.inHeader) this.readHeaderLine(line);
    else this.readChange(line);
  }

  private readHeaderLine(line: string): void {
    if (line.startsWith('$enddefinitions')) {
      this.inHeader = false;
      return;
    }
    if (line.startsWith('$upscope')) {
      this.scopes.pop();
      return;
    }
    this.readDeclaration(line);
  }

  /** A `$scope`, a `$var`, or GHDL's comment on a signal it could not record. */
  private readDeclaration(line: string): void {
    const scope = SCOPE.exec(line)?.groups;
    if (scope !== undefined) {
      this.scopes.push(scope.name);
      return;
    }
    const variable = VAR.exec(line)?.groups;
    if (variable !== undefined) return this.declare(variable.id, { path: this.pathOf(variable.name), type: variable.type, width: Number(variable.width) });
    const notHandled = NOT_HANDLED.exec(line)?.groups;
    if (notHandled !== undefined) this.markUnrecorded(this.pathOf(notHandled.name));
  }

  /** The path below the root scope: the testbench's own name is left out. */
  private pathOf(name: string): string {
    return [...this.scopes.slice(1), name].join('.');
  }

  private declare(id: string, signal: Declared): void {
    const { maxSignals, maxValueChars, maxTotalChars } = this.limits;
    const fits = this.declaredCount < maxSignals && signal.width <= maxValueChars && this.totalChars + signal.width <= maxTotalChars;
    if (!fits) return this.markUnrecorded(signal.path);
    this.totalChars += signal.width;
    this.declaredCount++;
    this.declared.set(id, [...(this.declared.get(id) ?? []), signal]);
  }

  /** At most as many names as signals are kept: the rest are simply not found. */
  private markUnrecorded(path: string): void {
    if (this.unrecorded.length < this.limits.maxSignals) this.unrecorded.push(path);
  }

  private readChange(line: string): void {
    const kind = line[0];
    if (kind === '#') {
      this.timeFs = line.slice(1);
      return;
    }
    if (kind === 'b' || kind === 's' || kind === 'r') {
      const space = line.lastIndexOf(' ');
      if (space > 0) this.setValue(line.slice(space + 1), line.slice(1, space));
      return;
    }
    if (kind !== undefined && SCALAR_VALUE.test(kind)) this.setValue(line.slice(1), kind);
  }

  private setValue(id: string, value: string): void {
    if (!this.declared.has(id) || value.length > this.limits.maxValueChars) return;
    this.values.set(id, value);
    this.changes.set(id, (this.changes.get(id) ?? 0) + 1);
  }
}
