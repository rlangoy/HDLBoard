// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A run's last values before its runtime error, as the backend's `VALUES` frame carries
 * them (protocol 10, docs/impl_values_at_error.md § 4.6). Pure.
 */

/** One recorded signal, by its path below the testbench (`uut.u1.inner`), as GHDL wrote its value. */
export interface RecordedSignal {
  readonly path: string;
  /** The VCD type: `reg`, `integer`, `string`, `real`. */
  readonly type: string;
  readonly width: number;
  readonly value: string;
}

/** An instance by its scope path below the testbench (`""` for the testbench itself), and its entity. */
export interface InstanceScope {
  readonly path: string;
  readonly entity: string;
}

export interface StoppedValues {
  /** The time step the run stopped in, in fs, as decimal digits. */
  readonly timeFs?: string;
  readonly scopes: readonly InstanceScope[];
  readonly signals: readonly RecordedSignal[];
  /** Signals GHDL could not record (records), or past the backend's limits. */
  readonly unrecorded: readonly string[];
  /** Signals left out of the replay for changing too often, a clock above all; absent from an older backend. */
  readonly fast?: readonly string[];
}

const isString = (value: unknown): value is string => typeof value === 'string';

const isSignal = (value: unknown): value is RecordedSignal => {
  const signal = value as Partial<RecordedSignal> | null;
  return isString(signal?.path) && isString(signal.type) && typeof signal.width === 'number' && isString(signal.value);
};

const isScope = (value: unknown): value is InstanceScope => {
  const scope = value as Partial<InstanceScope> | null;
  return isString(scope?.path) && isString(scope.entity);
};

/** `VALUES`' body, or undefined when it is not what the backend writes. */
export function parseStoppedValues(body: string): StoppedValues | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  return isStoppedValues(parsed) ? parsed : undefined;
}

const isListOf = <T,>(value: unknown, isItem: (item: unknown) => item is T): value is T[] => Array.isArray(value) && value.every(isItem);

const isTimeFs = (value: unknown): boolean => value === undefined || (isString(value) && /^\d+$/.test(value));

function isStoppedValues(value: unknown): value is StoppedValues {
  const { timeFs, scopes, signals, unrecorded, fast } = (value ?? {}) as Partial<StoppedValues>;
  const lists = isListOf(scopes, isScope) && isListOf(signals, isSignal) && isListOf(unrecorded, isString);
  return lists && isTimeFs(timeFs) && (fast === undefined || isListOf(fast, isString));
}
