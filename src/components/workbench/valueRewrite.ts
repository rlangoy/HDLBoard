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
  knownType,
  NUMERIC_FAMILIES,
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type ConversionLookup,
  type Family,
} from './typeFamilies';
import { boundsOf } from './vhdlDeclarations';
import { namedParts, splitTopLevel, withoutOuterParentheses } from './vhdlExpression';
import {
  ARITHMETIC_OPERATORS,
  parseOperations,
  SHIFT_OPERATORS,
  type Expression,
  type Operation,
} from './vhdlOperations';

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
  /** The target's number of bits, when the calculation was widened to it. */
  readonly widenedTo?: number;
  /** A number numeric_std cannot calculate with as it is: the rewrite is not safe. */
  readonly riskyNumber?: RiskyNumber;
}

/**
 * A number calculated with a vector that numeric_std does not take as it is. Next to
 * an `unsigned` it has to be a `natural`: GHDL stops the run at `u + (-1)`. In `*`,
 * `/`, `mod` and `rem` it is first made as long as the vector: `u * 16` is 0 for a 4-bit `u`.
 */
export type RiskyNumber =
  | { readonly kind: 'negative'; readonly number: string }
  | { readonly kind: 'cut'; readonly number: string; readonly vector: string; readonly bits?: number };

/** A value, and where it is. */
export interface PlacedValue extends ValuePlace {
  readonly value: string;
}

/** A value, where it is, and the number of bits to write in a conversion that asks for it. */
export interface RewriteSource extends PlacedValue {
  readonly width: string;
  /** The target's number of bits, when known. */
  readonly bits?: number;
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

/**
 * One conversion around all of a value that has a type: `bv ror 1` →
 * `to_stdlogicvector(bv ror 1)`. A calculation narrower than the target is widened
 * first: `count + count` → `std_logic_vector(resize(count, 10) + resize(count, 10))`.
 */
export function convertWhole(source: RewriteSource, wanted: Family): Rewrite | undefined {
  const widened = widenedToTarget(source);
  const value = widened?.text ?? source.value;
  const part = converted({ ...source, value }, wanted, callConversion);
  if (part === undefined) return undefined;
  const written = { ...part, text: withoutOuterParentheses(source.value) };
  const riskyNumber = riskyNumberIn({ ...source, value });
  const isSafe = sameBitsConversion(part.family, wanted) !== undefined && riskyNumber === undefined;
  return { text: part.conversion, parts: [written], isSafe, ...(widened && { widenedTo: widened.bits }), ...(riskyNumber && { riskyNumber }) };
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

/** The vectors made `numeric` numbers, calculated in the target's bits when it has more. */
function numericCalculation(source: RewriteSource, numeric: NumericFamily): NumericRewrite | undefined {
  const calculation = convertOperands(source, numeric);
  if (calculation === undefined) return undefined;
  const widened = widenedToTarget({ ...source, value: calculation.text });
  const text = widened?.text ?? calculation.text;
  const riskyNumber = riskyNumberIn({ ...source, value: text });
  const isSafe = riskyNumber === undefined;
  return { ...calculation, numeric, text, isSafe, ...(widened && { widenedTo: widened.bits }), ...(riskyNumber && { riskyNumber }) };
}

/**
 * The vectors made numbers to calculate with, and the result converted back: `sw + 1`
 * → `std_logic_vector(unsigned(sw) + 1)`. Into an `integer`, each vector is made one.
 */
export function convertArithmetic(source: RewriteSource, wanted: Family): NumericRewrite | undefined {
  const numeric = numericFamilyOf(source, wanted);
  if (wanted === 'integer') return convertToIntegers(source, numeric);
  const numbers = numericCalculation(source, numeric);
  if (numbers === undefined || numeric === wanted) return numbers;
  const result = convertWhole({ ...source, value: numbers.text }, wanted);
  return result && { ...numbers, text: result.text, isSafe: numbers.isSafe && result.isSafe };
}

// ------------------------------------------------------------ numbers next to a vector

/** Where a number is calculated with: in a value, and maybe under an operator that needs exact values. */
interface RiskScope {
  readonly source: PlacedValue;
  /** Under a `/`, `mod`, `rem` or `abs`, whose result depends on more than its operands' low bits. */
  readonly needsExactValues: boolean;
}

/** The operators whose result depends on more than the low bits of their operands. */
const EXACT_OPERATORS: ReadonlySet<string> = new Set(['/', 'mod', 'rem', 'abs']);

/** The first number in `source`'s value that numeric_std does not take as it is. */
function riskyNumberIn(source: PlacedValue): RiskyNumber | undefined {
  return riskyNumberInScope({ source, needsExactValues: false });
}

function riskyNumberInScope(scope: RiskScope): RiskyNumber | undefined {
  const expression = parseOperations(scope.source.value);
  return expression && riskyNumberBelow(expression, scope);
}

function riskyNumberBelow(at: Expression, scope: RiskScope): RiskyNumber | undefined {
  const { source } = scope;
  if (at.kind === 'operand') return riskyNumberInArguments(source.value.slice(at.start, at.end), scope);
  const inside = EXACT_OPERATORS.has(at.operator) ? { ...scope, needsExactValues: true } : scope;
  for (const operand of at.operands) {
    const risky = riskOf(operand, at, scope) ?? riskyNumberBelow(operand, inside);
    if (risky !== undefined) return risky;
  }
  return undefined;
}

/** The calculations in a call's arguments: `count * 16` in `unsigned(count * 16)` or in a `resize` the widening wrote. */
function riskyNumberInArguments(operand: string, scope: RiskScope): RiskyNumber | undefined {
  for (const argument of callArguments(operand)) {
    const risky = riskyNumberInScope({ ...scope, source: { ...scope.source, value: argument } });
    if (risky !== undefined) return risky;
  }
  return undefined;
}

/** The arguments of the call `operand` is: `count * 16` in `unsigned(count * 16)`; none for any other operand. */
function callArguments(operand: string): string[] {
  const [call] = namedParts(withoutOuterParentheses(operand));
  return call === undefined || call.whole.start !== 0 ? [] : splitTopLevel(call.inside.text, /,/);
}

/**
 * The operators that make a number as long as the vector next to it, and calculate
 * with what is left. In `+` and `-` the bits cut are bits the sum drops anyway,
 * unless a `/`, `mod`, `rem` or `abs` takes the sum.
 */
const CUTTING_OPERATORS: ReadonlySet<string> = new Set(['*', '/', 'mod', 'rem']);

/** A number calculated with a vector, in `+ - * / mod rem`: a shift may take any number. */
interface NumberNextToVector {
  readonly number: Expression;
  readonly vector: Expression;
  readonly vectorType: ValueType;
}

function numberNextToVector(operand: Expression, at: Operation, source: PlacedValue): NumberNextToVector | undefined {
  const typeOf = (part: Expression) => typeOfExpression(part, source.value, source);
  if (!ARITHMETIC_OPERATORS.has(at.operator) || typeOf(operand)?.family !== 'integer') return undefined;
  const vector = at.operands.find((other) => other !== operand && isNumericVector(typeOf(other)));
  const vectorType = vector && typeOf(vector);
  return vector && vectorType && { number: operand, vector, vectorType };
}

/** What numeric_std does wrong with `operand` of `at`, when it is a number next to a vector. */
function riskOf(operand: Expression, at: Operation, { source, needsExactValues }: RiskScope): RiskyNumber | undefined {
  const found = numberNextToVector(operand, at, source);
  if (found === undefined) return undefined;
  const textOf = (part: Expression) => withoutOuterParentheses(source.value.slice(part.start, part.end));
  const { vectorType } = found;
  const number = textOf(found.number);
  if (vectorType.family === 'unsigned' && mayBeNegative(found.number, source)) return { kind: 'negative', number };
  const isCut = (CUTTING_OPERATORS.has(at.operator) || needsExactValues) && !fitsVector(found.number, vectorType, source);
  return isCut ? { kind: 'cut', number, vector: textOf(found.vector), ...(vectorType.bits !== undefined && { bits: vectorType.bits }) } : undefined;
}

/** True when every value of the number `at` fits in the bits of `vector`, an `unsigned` or a `signed`; false when they are not known. */
function fitsVector(at: Expression, vector: ValueType, source: PlacedValue): boolean {
  const bounds = boundsOfNumber(at, source);
  if (bounds === undefined || vector.bits === undefined) return false;
  const isSigned = vector.family === 'signed';
  const low = isSigned ? -(2 ** (vector.bits - 1)) : 0;
  const high = isSigned ? 2 ** (vector.bits - 1) - 1 : 2 ** vector.bits - 1;
  return low <= bounds.low && bounds.high <= high;
}

/** The lowest and highest value of a number written with digits, or of an `integer` name with a range. */
function boundsOfNumber(at: Expression, source: PlacedValue): { readonly low: number; readonly high: number } | undefined {
  if (at.kind === 'operation') return undefined;
  const text = withoutOuterParentheses(source.value.slice(at.start, at.end));
  if (!WHOLE_NUMBER.test(text)) return boundsOf(knownType(source.declarations.typeAt(text, source.line))?.range);
  const value = Number(text.split('_').join(''));
  return { low: value, high: value };
}

const WHOLE_NUMBER = /^\d[\d_]*$/;

/** A number written with digits, a name whose range starts at 0 or above, or a calculation of them without `-`. */
function mayBeNegative(at: Expression, source: PlacedValue): boolean {
  if (at.kind === 'operation') {
    return at.operator !== 'abs' && (at.operator === '-' || at.operands.some((operand) => mayBeNegative(operand, source)));
  }
  const text = withoutOuterParentheses(source.value.slice(at.start, at.end));
  if (WHOLE_NUMBER.test(text)) return false;
  const low = boundsOf(knownType(source.declarations.typeAt(text, source.line))?.range)?.low;
  return low === undefined || low < 0;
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

// ------------------------------------------------------------ calculations in the target's bits

/** A calculation rewritten to be calculated in `bits` bits. */
interface Widened {
  readonly text: string;
  readonly bits: number;
}

/** `source`'s calculation in its target's bits, when that changes it. */
function widenedToTarget(source: RewriteSource): Widened | undefined {
  const { bits } = source;
  if (bits === undefined) return undefined;
  const text = widenedCalculation(source, bits);
  return text === undefined || text === source.value ? undefined : { text, bits };
}

/** A calculation, and the number of bits it is to be calculated in. */
interface Widening {
  readonly source: PlacedValue;
  readonly bits: number;
}

/**
 * The operators whose operands are made as long as the target first: a sum may need
 * a bit more than its operands have (15 + 15), and so may `-`, `abs` and a quotient
 * for the sign (`-8 / -1` is 8). `mod` and `rem` go with `/`.
 */
const WIDENED_OPERATORS: ReadonlySet<string> = new Set(['+', '-', 'abs', '/', 'mod', 'rem']);

export function isWidened(at: Expression): at is Operation {
  return at.kind === 'operation' && WIDENED_OPERATORS.has(at.operator);
}

function typeAt(at: Expression, { source }: Widening): ValueType | undefined {
  return typeOfExpression(at, source.value, source);
}

function isNumericVector(type: ValueType | undefined): type is ValueType & { readonly family: Family } {
  return type !== undefined && isFamily(type.family) && NUMERIC_FAMILIES.has(type.family);
}

/**
 * A name, a call, or a product of them: it has every bit its value needs. A call
 * that adds inside (`unsigned(count + count)`) does not: its sum wraps before any
 * `resize` around it. A number that numeric_std cuts in a product makes the rewrite
 * unsafe (`riskyNumberIn`).
 */
function isCalculatedWhole(at: Expression, source: PlacedValue): boolean {
  if (at.kind === 'operation') return at.operator === '*' && at.operands.every((operand) => isCalculatedWhole(operand, source));
  return !callArguments(source.value.slice(at.start, at.end)).some(hasWidenedOperator);
}

/** True when `text` uses an operator that would need widening, in a call's arguments too. */
function hasWidenedOperator(text: string): boolean {
  const expression = parseOperations(text);
  return expression !== undefined && widenedOperatorIn(expression, text);
}

function widenedOperatorIn(at: Expression, text: string): boolean {
  if (at.kind === 'operand') return callArguments(text.slice(at.start, at.end)).some(hasWidenedOperator);
  return WIDENED_OPERATORS.has(at.operator) || at.operands.some((operand) => widenedOperatorIn(operand, text));
}

function allResizes(found: readonly (PlacedPart[] | undefined)[]): PlacedPart[] | undefined {
  const placed: PlacedPart[] = [];
  for (const parts of found) {
    if (parts === undefined) return undefined;
    placed.push(...parts);
  }
  return placed;
}

/** The `resize`s that calculate `at` in the widening's bits. */
function resizesFor(at: Expression, widening: Widening): PlacedPart[] | undefined {
  const type = typeAt(at, widening);
  // A number or a literal takes the number of bits of the vector next to it; `riskyNumberIn` checks that it fits.
  if (type !== undefined && !isNumericVector(type)) return [];
  if (type?.bits === undefined || type.bits > widening.bits) return undefined;
  return isWidened(at) ? operandResizes(at, type.bits, widening) : wholeResize(at, type.bits, widening);
}

/** A `+` that is shorter than the target has each operand made as long; one as long has only its shorter sums widened. */
function operandResizes(at: Operation, ownBits: number, widening: Widening): PlacedPart[] | undefined {
  const resizes = ownBits < widening.bits ? resizesFor : resizesInside;
  return allResizes(at.operands.map((operand) => resizes(operand, widening)));
}

/** `resize(at, bits)` around a part that is calculated whole and is shorter. */
function wholeResize(at: Expression, ownBits: number, widening: Widening): PlacedPart[] | undefined {
  const { source, bits } = widening;
  const family = typeAt(at, widening)?.family;
  if (!isCalculatedWhole(at, widening.source) || family === undefined || !isFamily(family)) return undefined;
  if (ownBits === bits) return [];
  const text = withoutOuterParentheses(source.value.slice(at.start, at.end));
  return [{ at, part: { text, family, conversion: `resize(${text}, ${bits})` } }];
}

/**
 * The `resize`s in an operand of a calculation that already has the widening's bits:
 * a shorter name is made as long by numeric_std, a shorter sum would lose its carry.
 */
function resizesInside(at: Expression, widening: Widening): PlacedPart[] | undefined {
  if (isWidened(at)) return resizesFor(at, widening);
  return isCalculatedWhole(at, widening.source) || !isNumericVector(typeAt(at, widening)) ? [] : undefined;
}

/**
 * A calculation with `unsigned` or `signed` numbers, calculated in `bits` bits: each
 * number is made `bits` long before it is added, so 15 + 15 is 30. `resize(a + b, 10)`
 * would add in `a`'s 4 bits first: 14. Undefined when a part's number of bits is not
 * known or is more than `bits`, or the value calculates with other operators.
 */
export function widenedCalculation(source: PlacedValue, bits: number): string | undefined {
  const expression = parseOperations(source.value);
  const placed = expression && resizesFor(expression, { source, bits });
  if (placed === undefined) return undefined;
  const text = withConversions(source.value, placed);
  const type = typeOfValue(text, source);
  return isNumericVector(type) && type.bits === bits ? text : undefined;
}

/**
 * `source`'s value in `bits` bits, for an `unsigned` or `signed` target: widened when
 * it is shorter, else cut by `resize`. Undefined when it is shorter and cannot be
 * widened without losing a carry, its number of bits is not known, or it has a number
 * numeric_std does not take as it is (`riskyNumberIn`).
 */
export function resizedCalculation(source: PlacedValue, bits: number): string | undefined {
  const ownBits = typeOfValue(source.value, source)?.bits;
  if (ownBits === undefined || riskyNumberIn(source) !== undefined) return undefined;
  return ownBits > bits ? `resize(${withoutOuterParentheses(source.value)}, ${bits})` : widenedCalculation(source, bits);
}
