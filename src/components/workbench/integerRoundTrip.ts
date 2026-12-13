// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a shorter `std_logic_vector` assigned to a longer one, such
 * as `LEDR <= SW(9 downto 3);`, which stops the run with `bound check failure`:
 * the value is read as a whole number with `to_integer` and written in the
 * target's bits with `to_unsigned`, so zeros fill the new bits on the left.
 * Measured on GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.6). Pure.
 */

import { isOnlyValue, rewriteFix, type AssignmentPlace } from './assignmentFix';
import type { QuickFix } from './diagnosticAdvice';
import { typeOfValue } from './operationTypes';
import { callConversion, INTEGER_BITS } from './typeFamilies';
import { isPlainVector, type Assignment } from './vhdlExpression';

/** The statement that fits, and the Quick Fix that writes it. */
export interface RoundTrip {
  readonly statement: string;
  readonly fix: QuickFix;
}

/** The numbers of bits of both sides of a widening assignment. */
export interface Widening {
  readonly valueBits: number;
  readonly targetBits: number;
}

const UNUSED_WIDTH = '';

/**
 * Whether only the widths can have failed: a call or a calculation in the value
 * (`to_unsigned(i, 4)` with `i = -1`) may fail itself, and would still fail after the fix.
 */
function onlyWidthsCanFail(assignment: Assignment, place: AssignmentPlace): boolean {
  return isPlainVector(assignment.value.text) && isOnlyValue(assignment, place);
}

/** The bits of a `std_logic_vector` value, when it is one and they are known. */
function logicVectorBits(text: string, place: AssignmentPlace): number | undefined {
  const type = typeOfValue(text, place);
  return type?.family === 'logicVector' ? type.bits : undefined;
}

/** A value of 1 to 31 bits, so that `to_integer` can give it as a `natural`, into more bits. */
function wideningOf(assignment: Assignment, place: AssignmentPlace): Widening | undefined {
  const valueBits = logicVectorBits(assignment.value.text, place);
  const targetBits = logicVectorBits(assignment.target.text, place);
  if (valueBits === undefined || targetBits === undefined) return undefined;
  const isWidened = valueBits >= 1 && valueBits <= INTEGER_BITS && valueBits < targetBits;
  return isWidened ? { valueBits, targetBits } : undefined;
}

/** `std_logic_vector(to_unsigned(to_integer(unsigned(value)), bits))`. */
function throughInteger(value: string, targetBits: number): string | undefined {
  const toNumber = callConversion('logicVector', 'integer');
  const toVector = callConversion('integer', 'logicVector');
  return toNumber && toVector?.(toNumber(value, UNUSED_WIDTH), String(targetBits));
}

/** The round trip through `integer` for `assignment`, when its value is a shorter `std_logic_vector`. */
export function integerRoundTrip(assignment: Assignment, place: AssignmentPlace): (RoundTrip & Widening) | undefined {
  const widening = onlyWidthsCanFail(assignment, place) ? wideningOf(assignment, place) : undefined;
  const rewritten = widening && throughInteger(assignment.value.text, widening.targetBits);
  const fix = rewritten === undefined ? undefined : rewriteFix({ text: rewritten, wanted: 'logicVector' }, assignment, place);
  if (widening === undefined || rewritten === undefined || fix === undefined) return undefined;
  const statement = `${assignment.target.text} ${assignment.operator} ${rewritten};`;
  return { statement, fix, ...widening };
}
