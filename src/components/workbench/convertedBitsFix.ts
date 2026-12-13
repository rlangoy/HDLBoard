// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a converted vector with another number of bits than its target,
 * such as `ABC <= to_bitvector(SW);`, which stops the run with `bound check failure`:
 * the low bits of the argument, `to_bitvector(SW(2 downto 0))`, or the value made as
 * long as the target, `std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10))`.
 * The step after the conversion itself (typeAdvice.ts).
 * Measured on GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.9). Pure.
 */

import { isOnlyValue, rewriteFix, type AssignmentPlace } from './assignmentFix';
import type { QuickFix } from './diagnosticAdvice';
import { isFamily, typeOfValue } from './operationTypes';
import { BIT_VECTOR_CONVERSIONS, sameBitsConversion, type Family } from './typeFamilies';
import { isPlainVector, lowestBits, namedParts, withoutOuterParentheses, type Assignment } from './vhdlExpression';

/** `to_bitvector(SW)`: the function and its argument, as written, and the type it gives. */
interface ConversionCall {
  readonly fn: string;
  readonly argument: string;
  readonly result: Family;
}

/** The numbers of bits of both sides of an assignment, which differ. */
interface Widths {
  readonly valueBits: number;
  readonly targetBits: number;
}

/** The statement that fits, and the Quick Fix that writes it. */
export interface FittedConversion {
  readonly argument: string;
  readonly statement: string;
  readonly fix: QuickFix;
}

const UNUSED_WIDTH = '';

/** The conversion that is all of `value`, when only its number of bits can have failed. */
function conversionCallIn(value: string): ConversionCall | undefined {
  const [call] = namedParts(value);
  const result = call?.whole.text === value ? BIT_VECTOR_CONVERSIONS.get(call.name.text.toLowerCase()) : undefined;
  if (result === undefined || !isPlainVector(call.inside.text)) return undefined;
  return { fn: call.name.text, argument: call.inside.text, result };
}

/** The argument as an `unsigned` of `bits` bits, and that as the type the conversion gives: `resize` keeps the low bits, or adds zeros. */
function resized({ argument, result }: ConversionCall, bits: number, place: AssignmentPlace): string | undefined {
  const from = typeOfValue(argument, place)?.family;
  const toNumber = from !== undefined && isFamily(from) ? sameBitsConversion(from, 'unsigned') : undefined;
  const toResult = sameBitsConversion('unsigned', result);
  return toNumber && toResult?.(`resize(${toNumber(argument, UNUSED_WIDTH)}, ${bits})`, UNUSED_WIDTH);
}

function withLowestBits({ fn, argument }: ConversionCall, bits: number, place: AssignmentPlace): string | undefined {
  const lowest = lowestBits(argument, bits, place);
  return lowest && `${fn}(${lowest})`;
}

/** The converted vector made as long as the target of `assignment`, when only the `widths` are wrong. */
export function fitConvertedBits(assignment: Assignment, widths: Widths, place: AssignmentPlace): FittedConversion | undefined {
  const call = isOnlyValue(assignment, place) ? conversionCallIn(withoutOuterParentheses(assignment.value.text)) : undefined;
  if (call === undefined) return undefined;
  const { valueBits, targetBits } = widths;
  const slice = valueBits > targetBits ? withLowestBits(call, targetBits, place) : undefined;
  const text = slice ?? resized(call, targetBits, place);
  const fix = text === undefined ? undefined : rewriteFix({ text, wanted: call.result }, assignment, place);
  const statement = `${assignment.target.text} ${assignment.operator} ${text};`;
  return fix && { argument: call.argument, statement, fix };
}
