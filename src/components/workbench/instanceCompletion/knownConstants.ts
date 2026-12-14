// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Constants whose values are sure. Icarus has rules of its own for a sum where every number has
 * a size: `4'd9 + 4'd9` in a parameter is 18, and in `W + W` sometimes 2
 * (docs/impl_verilog_instance_completion.md § 8). Such a sum counts as not known here: a
 * wrong width would mislead the student. Pure.
 */

import { aloneKey, integerValue, unsignedKey, type Bindings } from '../simOnly/constantIndex';
import { rangeOf, type BitRange } from '../simOnly/verilogDeclarations';
import { exactValues } from '../simOnly/verilogExactValues';

export interface KnownConstants {
  readonly values: Bindings;
  /** Those with a size of their own: `[3:0] K`, `K = 4'd9`. */
  readonly sized: ReadonlySet<string>;
}

export interface ConstantToKnow {
  readonly name: string;
  /** `[3:0]`, `integer`, or nothing. */
  readonly type: string;
  /** As written. */
  readonly value: string;
  /** Set to a constant with a size, whatever `value` shows. */
  readonly isSized?: boolean;
}

const ALONE = /^\s*(?:[A-Za-z_]\w*|\d+\s*'[sS]?[bodhBODH][\da-fA-F_]+)\s*$/;
const SIZED_NUMBERS = /\d+\s*'\w+/g;
/** Of one value: a plain number, whatever the size of the value. */
const CLOG2 = /\$clog2\s*\(\s*(?:[A-Za-z_]\w*|\d+(?:\s*'\w+)?)\s*\)/g;
const PLAIN_SUM = /^[\w\s()+\-*/]+$/;
const PLAIN_NUMBER = /\b\d+\b/;

function isSized(expression: string, sized: ReadonlySet<string>): boolean {
  return expression.includes("'") || wordsIn(expression).some((word) => sized.has(word));
}

const wordsIn = (expression: string): readonly string[] => expression.match(/[A-Za-z_]\w*/g) ?? [];

/** A number without a size gives the whole sum its 32 bits: `W - 1` is sure, `W + W` is not. */
function isSure(expression: string, sized: ReadonlySet<string>): boolean {
  const sum = expression.replace(CLOG2, '0');
  if (!isSized(sum, sized) || ALONE.test(sum)) return true;
  return PLAIN_SUM.test(sum) && PLAIN_NUMBER.test(sum);
}

interface Sorted {
  readonly sized: ReadonlySet<string>;
  readonly unsure: ReadonlySet<string>;
}

/** `constants` in the order they are declared: a later one may use an earlier one. */
function sorted(constants: readonly ConstantToKnow[]): Sorted {
  const sized = new Set<string>();
  const unsure = new Set<string>();
  for (const constant of constants) {
    const { name, value } = constant;
    if (!isSure(value, sized) || wordsIn(value).some((word) => unsure.has(word))) unsure.add(name);
    if (hasSize(constant, sized)) sized.add(name);
  }
  return { sized, unsure };
}

/** Its type counts; without one, its value does. */
function hasSize({ type, value, isSized: isSetToSized = false }: ConstantToKnow, sized: ReadonlySet<string>): boolean {
  if (type !== '') return type.includes('[');
  return isSetToSized || isSized(value, sized);
}

export function knownConstants(constants: readonly ConstantToKnow[]): KnownConstants {
  const { sized, unsure } = sorted(constants);
  return { sized, values: exactValues(constants.filter(({ name }) => !unsure.has(name))) };
}

/** `values`, worked out elsewhere from the same `constants`, without those that are not sure. */
export function sureOf(values: Bindings, constants: readonly ConstantToKnow[]): KnownConstants {
  const { sized, unsure } = sorted(constants);
  const keys = new Set([...unsure].flatMap((name) => [name, unsignedKey(name), aloneKey(name)]));
  return { sized, values: new Map([...values].filter(([key]) => !keys.has(key))) };
}

/**
 * The bits of `3:0` or `WIDTH-1:0`; `undefined` when they are not sure. A number with a size
 * has no sign: with `3'd8`, which is 0, `WIDTH-1` is not -1 but more than two thousand million.
 */
export function knownRange(range: string, { values, sized }: KnownConstants): BitRange | undefined {
  if (!range.split(':').every((bound) => isSure(bound, sized))) return undefined;
  const bits = rangeOf(range, values);
  const isBelowZero = bits !== undefined && Math.min(bits.msb, bits.lsb) < 0;
  return isBelowZero && isSized(range, sized) ? undefined : bits;
}

/** What an instance sets a parameter to: a number in place of `text`, whose names the module does not know. */
export function numberFor(text: string, { values, sized }: KnownConstants): Pick<ConstantToKnow, 'value' | 'isSized'> | undefined {
  const number = isSure(text, sized) ? integerValue(text, values) : undefined;
  return number === undefined ? undefined : { value: `${number}`, isSized: isSized(text, sized) && !PLAIN_NUMBER.test(text.replace(SIZED_NUMBERS, '')) };
}
