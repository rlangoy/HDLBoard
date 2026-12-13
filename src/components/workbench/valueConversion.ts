// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The conversion of one value to another type, and the Quick Fix that writes it, for an
 * assigned value (typeAdvice.ts) and an argument (argumentTypeAdvice.ts) alike:
 * `std_logic_vector(u10)`, made as long as needed when the next run would not say so. Pure.
 */

import { retypedSlotFix, type AssignmentPlace, type Rewritten, type ValueSlot } from './assignmentFix';
import type { QuickFix } from './diagnosticAdvice';
import { callConversion, INTEGER_BITS, NUMERIC_FAMILIES, sameBitsConversion, VECTOR_FAMILIES, type Conversion, type Family, type KnownType } from './typeFamilies';
import { widenedCalculation } from './valueRewrite';
import { bitsOfValue, fitSlot, type FittedVector } from './vectorFit';
import { boundsOf, isOutside, lengthOf } from './vhdlDeclarations';
import { isRangeText, namedParts, type NamedPart } from './vhdlExpression';
import { ARITHMETIC_OPERATORS, parseOperations, type Expression } from './vhdlOperations';

/** A value, and the type it has to become. */
export interface ConvertedValue {
  readonly text: string;
  readonly type: KnownType;
  /** When its type does not say: that of a calculation, or a slice. */
  readonly bits?: number;
  readonly wanted: Family;
}

/** Where the conversion is written. */
export interface ConversionSlot {
  readonly slot: ValueSlot;
  /**
   * Whether the next run is certain to read the value, and so to stop when it has other
   * bits than needed. The conversion is then offered on its own, and the next advice is
   * about the bits (vectorFit.ts): the student meets one thing at a time. In a process, or
   * as one of several values, it may run for long without a word about the bits.
   */
  readonly isReadAtStart: boolean;
}

/** A Quick Fix for one value, the conversion it writes, and the bits it widens the value to. */
export interface ValueFix {
  readonly fix: QuickFix;
  readonly conversion: string;
  readonly widenedTo?: number;
  /** Set when the conversion is also made as long as the target. */
  readonly fitted?: FittedVector;
  /** The same bits may now be another number. */
  readonly isOtherNumber?: boolean;
}

/** Only for a conversion from a number, whose width is then known. */
const UNUSED_WIDTH = '';

function bitsIn({ bits, type }: ConvertedValue): number | undefined {
  return bits ?? lengthOf(type.range);
}

/** Whether a slice is one GHDL refuses whatever its type is: the other direction than its vector, or outside it. */
export function isBrokenSlice({ name, inside }: NamedPart, { declarations, line }: AssignmentPlace): boolean {
  const type = declarations.typeAt(name.text, line);
  const declared = type?.kind === 'vector' ? type.range : undefined;
  const slice = declarations.rangeOf(inside.text, line);
  if (declared === undefined || slice === undefined) return false;
  return slice.direction !== declared.direction || isOutside(slice, declared) === true;
}

/**
 * A number that cannot be negative, into a target whose bits are known: `to_unsigned`
 * of a plain `integer` stops the run at 0 ns, for its first value is -2147483648.
 */
function numberToVector({ text, type, wanted }: ConvertedValue, bits: number | undefined): string | undefined {
  const low = boundsOf(type.range)?.low;
  const isNeverNegative = type.family === 'integer' && low !== undefined && low >= 0;
  return isNeverNegative && bits !== undefined ? callConversion('integer', wanted)?.(text, String(bits)) : undefined;
}

/** Whether there is a calculation in it: `u3 + u3` is done in 3 bits, and may wrap before it is made a number. */
function isCalculated(expression: Expression | undefined): boolean {
  if (expression?.kind !== 'operation') return false;
  return ARITHMETIC_OPERATORS.has(expression.operator) || expression.operands.some(isCalculated);
}

/** A vector of at most 31 bits into an `integer`: `to_integer` fails above 2147483647. */
function vectorToNumber(value: ConvertedValue): string | undefined {
  const { text, type, wanted } = value;
  if (isCalculated(parseOperations(text))) return undefined;
  const bits = bitsIn(value);
  const fits = wanted === 'integer' && VECTOR_FAMILIES.has(type.family) && bits !== undefined && bits <= INTEGER_BITS;
  return fits ? callConversion(type.family, wanted)?.(text, UNUSED_WIDTH) : undefined;
}

/** Every `unsigned` fits in a longer `signed`; a negative `signed` fits in no `unsigned`. */
function widenedConversion(from: Family, to: Family): Conversion | undefined {
  return from === 'unsigned' && to === 'signed' ? callConversion(from, to) : sameBitsConversion(from, to);
}

/**
 * A shorter `unsigned` or `signed` into a vector whose bits are known, made as long
 * first: `std_logic_vector(resize(count, 10))`. `resize` keeps its value.
 */
function widenedNumber(value: ConvertedValue, bits: number | undefined, place: AssignmentPlace): string | undefined {
  const { text, type, wanted } = value;
  if (!NUMERIC_FAMILIES.has(type.family) || bits === undefined || (bitsIn(value) ?? bits) >= bits) return undefined;
  const widened = widenedCalculation({ ...place, value: text }, bits);
  return widened && widenedConversion(type.family, wanted)?.(widened, UNUSED_WIDTH);
}

/** Between `unsigned` and `signed`: the bits stay, but may be another number, which the advice says. */
function readOtherwise({ text, type, wanted }: ConvertedValue): string | undefined {
  return NUMERIC_FAMILIES.has(type.family) && NUMERIC_FAMILIES.has(wanted) ? callConversion(type.family, wanted)?.(text, UNUSED_WIDTH) : undefined;
}

/** The conversion that is certain to do no harm, and what the advice has to say about it. */
interface ChosenConversion extends Pick<ValueFix, 'widenedTo' | 'isOtherNumber'> {
  readonly text: string;
}

function chosenConversion(value: ConvertedValue, bits: number | undefined, place: AssignmentPlace): ChosenConversion | undefined {
  const widened = widenedNumber(value, bits, place);
  if (widened !== undefined) return { text: widened, widenedTo: bits };
  const otherNumber = readOtherwise(value);
  if (otherNumber !== undefined) return { text: otherNumber, isOtherNumber: true };
  const { text, type, wanted } = value;
  const conversion = sameBitsConversion(type.family, wanted)?.(text, UNUSED_WIDTH) ?? numberToVector(value, bits) ?? vectorToNumber(value);
  return conversion === undefined ? undefined : { text: conversion };
}

function hasBrokenSlice(text: string, place: AssignmentPlace): boolean {
  return namedParts(text).some((part) => isRangeText(part.inside.text) && isBrokenSlice(part, place));
}

/** The conversion as the Quick Fix writes it: made as long as needed too, unless the next run is about that. */
function writtenConversion(converted: Rewritten, { slot, isReadAtStart }: ConversionSlot, place: AssignmentPlace): ValueFix | undefined {
  const { text } = converted;
  const bits = bitsOfValue(text, place);
  const fits = bits === undefined || slot.bits === undefined || bits === slot.bits;
  if (fits || isReadAtStart) {
    const fix = retypedSlotFix(converted, slot, place);
    return fix && { fix, conversion: text };
  }
  const fitted = fitSlot(converted, slot, place);
  return fitted && { fix: fitted.fix, conversion: fitted.text, fitted };
}

/**
 * The Quick Fix that converts `value` in its slot, when a conversion is certain to do no
 * harm. Not of a slice that is outside its vector: fitting it would hide that.
 */
export function conversionFix(value: ConvertedValue, where: ConversionSlot, place: AssignmentPlace): ValueFix | undefined {
  const chosen = hasBrokenSlice(value.text, place) ? undefined : chosenConversion(value, where.slot.bits, place);
  if (chosen === undefined) return undefined;
  const { text, ...notes } = chosen;
  const fixed = writtenConversion({ text, wanted: value.wanted }, where, place);
  return fixed && { ...fixed, ...notes };
}
