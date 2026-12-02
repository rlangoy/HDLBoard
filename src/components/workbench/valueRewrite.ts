// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Conversions written into a value so that it gets the type it needs: around all
 * of it (`to_stdlogicvector(bv ror 1)`), around the operands of another type
 * (`sw and to_stdlogicvector(bv)`), or around the number of places to shift
 * (`sw rol to_integer(count)`). Every rewritten value has been type-checked
 * (operationTypes.ts): one that does not get its type is never returned. Pure.
 */

import { canBe, isFamily, typeOfExpression, typeOfValue, type ValuePlace, type ValueType } from './operationTypes';
import {
  callConversion,
  elementOf,
  INTEGER_BITS,
  NUMERIC_FAMILIES,
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type ConversionLookup,
  type Family,
} from './typeFamilies';
import { withoutOuterParentheses } from './vhdlExpression';
import { ARITHMETIC_OPERATORS, parseOperations, SHIFT_OPERATORS, type Expression } from './vhdlOperations';

/** One value that is converted: all of the assigned value, or an operand in it. */
export interface ConvertedPart {
  /** As written, without parentheses around it. */
  readonly text: string;
  readonly family: Family;
  readonly conversion: string;
}

export interface Rewrite {
  /** The whole value, with its conversions. */
  readonly text: string;
  /** What was converted, first to last; never empty. */
  readonly parts: readonly ConvertedPart[];
  /** No conversion changes the value (typeFamilies.ts) or may overflow: the rewrite can be made for the student. */
  readonly isSafe: boolean;
}

/** A value, where it is, and the number of bits to write in a conversion that asks for it. */
export interface RewriteSource extends ValuePlace {
  readonly value: string;
  readonly width: string;
}

/** The type a value has to get, and how its operands are converted to it. */
interface Goal {
  readonly wanted: Family;
  readonly lookup: ConversionLookup;
}

/** A part to convert, and where it is in the value. */
interface PlacedPart {
  readonly at: Expression;
  readonly part: ConvertedPart;
}

/** What an operand of type `family` has to be in a value of type `wanted`: a single bit stays a single bit. */
function neededOperand(family: Family, wanted: Family): Family {
  const isElement = ONE_BIT_FAMILIES.has(family) && VECTOR_FAMILIES.has(wanted);
  return (isElement && elementOf(wanted)) || wanted;
}

/** All of `value` converted by the conversion `lookup` finds; undefined when there is none, or the result is no `to`. */
function converted({ value, width, ...place }: RewriteSource, to: Family, lookup: ConversionLookup): ConvertedPart | undefined {
  const text = withoutOuterParentheses(value);
  const family = typeOfValue(text, place)?.family;
  if (family === undefined || !isFamily(family)) return undefined;
  const conversion = lookup(family, to)?.(text, width);
  return conversion !== undefined && typeOfValue(conversion, place)?.family === to ? { text, family, conversion } : undefined;
}

/** The value of one node of `source`'s tree. */
function sourceAt(at: Expression, source: RewriteSource): RewriteSource {
  return { ...source, value: source.value.slice(at.start, at.end) };
}

/**
 * A calculation that becomes an `integer` is done with `integer`s: `u + u` converted
 * whole would add in `u`'s bits, and may wrap before it is a number.
 */
function isCalculationIntoInteger(at: Expression, goal: Goal): boolean {
  return goal.wanted === 'integer' && at.kind === 'operation' && ARITHMETIC_OPERATORS.has(at.operator);
}

/**
 * `at` as a whole, converted: `[]` when it stays as it is, undefined when its own
 * parts have to be looked at. Literals and numbers stay: they take their type from
 * their neighbour, or the type check of the rewritten value refuses them.
 */
function wholeToConvert(at: Expression, goal: Goal, source: RewriteSource): PlacedPart[] | undefined {
  const family = isCalculationIntoInteger(at, goal) ? undefined : typeOfExpression(at, source.value, source)?.family;
  if (family === undefined) return undefined;
  if (!isFamily(family) || family === 'integer') return [];
  const needed = neededOperand(family, goal.wanted);
  if (family === needed) return [];
  const part = converted(sourceAt(at, source), needed, goal.lookup);
  return part && [{ at, part }];
}

/** The largest parts of `at` to convert to make it the `goal`'s type. */
function partsToConvert(at: Expression, goal: Goal, source: RewriteSource): PlacedPart[] {
  const whole = wholeToConvert(at, goal, source);
  if (whole !== undefined) return whole;
  return at.kind === 'operand' ? [] : at.operands.flatMap((operand) => partsToConvert(operand, goal, source));
}

/** `value` with its parts converted, first to last. */
function withConversions(value: string, parts: readonly PlacedPart[]): string {
  let written = 0;
  let result = '';
  for (const { at, part } of parts) {
    result += value.slice(written, at.start) + part.conversion;
    written = at.end;
  }
  return result + value.slice(written);
}

/** The operands of `source` to convert, when that makes the whole value the `goal`'s type. */
function convertOperandsBy(source: RewriteSource, goal: Goal): PlacedPart[] | undefined {
  const expression = parseOperations(source.value);
  const placed = expression === undefined ? [] : partsToConvert(expression, goal, source);
  if (placed.length === 0) return undefined;
  return typeOfValue(withConversions(source.value, placed), source)?.family === goal.wanted ? placed : undefined;
}

/** Each operand of another type converted to `wanted`: `sw and bv` → `sw and to_stdlogicvector(bv)`. */
export function convertOperands(source: RewriteSource, wanted: Family): Rewrite | undefined {
  const placed = convertOperandsBy(source, { wanted, lookup: sameBitsConversion });
  return placed && { text: withConversions(source.value, placed), parts: placed.map(({ part }) => part), isSafe: true };
}

/** One conversion around all of a value that has a type: `bv ror 1` → `to_stdlogicvector(bv ror 1)`. */
export function convertWhole(source: RewriteSource, wanted: Family): Rewrite | undefined {
  const part = converted(source, wanted, callConversion);
  return part && { text: part.conversion, parts: [part], isSafe: sameBitsConversion(part.family, wanted) !== undefined };
}

type NumericFamily = 'unsigned' | 'signed';

/** `unsigned` unless the value or its target is `signed`: a vector alone does not say which number it holds. */
function numericFamilyOf(source: RewriteSource, wanted: Family): NumericFamily {
  const expression = parseOperations(source.value);
  const families = expression === undefined ? [] : operandFamilies(expression, source);
  if (families.includes('unsigned')) return 'unsigned';
  return wanted === 'signed' || families.includes('signed') ? 'signed' : 'unsigned';
}

function operandFamilies(expression: Expression, source: RewriteSource): (ValueType['family'] | undefined)[] {
  if (expression.kind === 'operand') return [typeOfExpression(expression, source.value, source)?.family];
  return expression.operands.flatMap((operand) => operandFamilies(operand, source));
}

/** A rewritten calculation, and the type it calculates with. */
export interface NumericRewrite extends Rewrite {
  readonly numeric: NumericFamily;
}

/** False when `to_integer` may overflow while the design runs, or its number of bits is not known. */
function fitsInteger({ text }: ConvertedPart, place: ValuePlace): boolean {
  const bits = typeOfValue(text, place)?.bits;
  return bits !== undefined && bits <= INTEGER_BITS;
}

/** A vector as an `integer`, read as a `numeric` number when it is only bits: `to_integer(unsigned(sw))`. */
function integerLookup(numeric: NumericFamily): ConversionLookup {
  return (from, to) => {
    if (to !== 'integer') return undefined;
    if (NUMERIC_FAMILIES.has(from)) return (value) => `to_integer(${value})`;
    const asNumber = sameBitsConversion(from, numeric);
    return asNumber && ((value, width) => `to_integer(${asNumber(value, width)})`);
  };
}

/**
 * Each vector made an `integer`, and the numbers calculated with: `a + b` →
 * `to_integer(unsigned(a)) + to_integer(unsigned(b))`. Converting the result instead
 * would calculate in the vectors' bits, where 15 + 15 is 14 in 4 bits.
 */
function convertToIntegers(source: RewriteSource, numeric: NumericFamily): NumericRewrite | undefined {
  const placed = convertOperandsBy(source, { wanted: 'integer', lookup: integerLookup(numeric) });
  if (placed === undefined) return undefined;
  const parts = placed.map(({ part }) => part);
  const isSafe = parts.every((part) => fitsInteger(part, source));
  return { text: withConversions(source.value, placed), parts, isSafe, numeric };
}

/**
 * The vectors made numbers to calculate with, and the result converted back: `sw + 1`
 * → `std_logic_vector(unsigned(sw) + 1)`. Into an `integer`, each vector is made one.
 */
export function convertArithmetic(source: RewriteSource, wanted: Family): NumericRewrite | undefined {
  const numeric = numericFamilyOf(source, wanted);
  if (wanted === 'integer') return convertToIntegers(source, numeric);
  const calculation = convertOperands(source, numeric);
  if (calculation === undefined || numeric === wanted) return calculation && { ...calculation, numeric };
  const result = convertWhole({ ...source, value: calculation.text }, wanted);
  return result && { text: result.text, parts: calculation.parts, isSafe: result.isSafe, numeric };
}

/** A number of places to shift that is not an `integer`, and the shift it belongs to. */
interface PlacedCount extends PlacedPart {
  readonly operator: string;
}

/** Every shift's number of places that can be converted, first to last. */
function countsToConvert(at: Expression, source: RewriteSource): PlacedCount[] {
  if (at.kind === 'operand') return [];
  if (!SHIFT_OPERATORS.has(at.operator)) return at.operands.flatMap((operand) => countsToConvert(operand, source));
  const [shifted, count] = at.operands;
  const part = converted(sourceAt(count, source), 'integer', callConversion);
  const own = part === undefined ? [] : [{ at: count, part, operator: at.operator }];
  return [...countsToConvert(shifted, source), ...own];
}

/** A rewritten shift; `parts` are the numbers of places, the first one that of `operator`. */
export interface ShiftRewrite extends Rewrite {
  readonly operator: string;
}

/**
 * Each number of places to shift made an `integer` (`"0001" rol sw` → `"0001" rol
 * to_integer(unsigned(sw))`), and then what else the value needs to be a `wanted`.
 */
export function convertShiftCounts(source: RewriteSource, wanted: Family): ShiftRewrite | undefined {
  const expression = parseOperations(source.value);
  const counts = expression === undefined ? [] : countsToConvert(expression, source);
  if (counts.length === 0) return undefined;
  const shifted = { ...source, value: withConversions(source.value, counts) };
  const found = { parts: counts.map(({ part }) => part), operator: counts[0].operator };
  const isSafe = found.parts.every((part) => fitsInteger(part, source));
  if (canBe(typeOfValue(shifted.value, shifted), wanted)) return { ...found, text: shifted.value, isSafe };
  const rest = convertWhole(shifted, wanted) ?? convertOperands(shifted, wanted) ?? convertArithmetic(shifted, wanted);
  return rest && { ...found, text: rest.text, isSafe: isSafe && rest.isSafe };
}
