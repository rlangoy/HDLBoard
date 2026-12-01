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
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type ConversionLookup,
  type Family,
} from './typeFamilies';
import { withoutOuterParentheses } from './vhdlExpression';
import { parseOperations, SHIFT_OPERATORS, type Expression } from './vhdlOperations';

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
 * The largest parts of `at` to convert to make it a `wanted`. Literals and numbers
 * stay: they take their type from their neighbour, or the type check of the
 * rewritten value refuses them.
 */
function partsToConvert(at: Expression, wanted: Family, source: RewriteSource): PlacedPart[] {
  const family = typeOfExpression(at, source.value, source)?.family;
  if (family !== undefined) {
    if (!isFamily(family) || family === 'integer') return [];
    const needed = neededOperand(family, wanted);
    if (family === needed) return [];
    const part = converted(sourceAt(at, source), needed, sameBitsConversion);
    if (part !== undefined) return [{ at, part }];
  }
  return at.kind === 'operand' ? [] : at.operands.flatMap((operand) => partsToConvert(operand, wanted, source));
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

/** Each operand of another type converted to `wanted`: `sw and bv` → `sw and to_stdlogicvector(bv)`. */
export function convertOperands(source: RewriteSource, wanted: Family): Rewrite | undefined {
  const expression = parseOperations(source.value);
  const placed = expression === undefined ? [] : partsToConvert(expression, wanted, source);
  if (placed.length === 0) return undefined;
  const text = withConversions(source.value, placed);
  const isWanted = typeOfValue(text, source)?.family === wanted;
  return isWanted ? { text, parts: placed.map(({ part }) => part), isSafe: true } : undefined;
}

/** One conversion around all of a value that has a type: `bv ror 1` → `to_stdlogicvector(bv ror 1)`. */
export function convertWhole(source: RewriteSource, wanted: Family): Rewrite | undefined {
  const part = converted(source, wanted, callConversion);
  return part && { text: part.conversion, parts: [part], isSafe: sameBitsConversion(part.family, wanted) !== undefined };
}

/** `unsigned` unless the value or its target is `signed`: a vector alone does not say which number it holds. */
function numericFamilyOf(source: RewriteSource, wanted: Family): 'unsigned' | 'signed' {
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
  readonly numeric: 'unsigned' | 'signed';
}

/** The vectors made numbers to calculate with, and the result converted back: `sw + 1` → `std_logic_vector(unsigned(sw) + 1)`. */
export function convertArithmetic(source: RewriteSource, wanted: Family): NumericRewrite | undefined {
  const numeric = numericFamilyOf(source, wanted);
  const calculation = convertOperands(source, numeric);
  if (calculation === undefined || numeric === wanted) return calculation && { ...calculation, numeric };
  const result = convertWhole({ ...source, value: calculation.text }, wanted);
  return result && { text: result.text, parts: calculation.parts, isSafe: result.isSafe, numeric };
}

/** A number of places to shift that is not an `integer`, and the shift it belongs to. */
interface PlacedCount extends PlacedPart {
  readonly operator: string;
}

/** The most bits whose numbers all fit in an `integer`, also as an `unsigned`. */
const INTEGER_BITS = 31;

/** False when `to_integer` may overflow while the design runs. */
function fitsInteger({ text }: ConvertedPart, place: ValuePlace): boolean {
  return (typeOfValue(text, place)?.bits ?? 0) <= INTEGER_BITS;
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
