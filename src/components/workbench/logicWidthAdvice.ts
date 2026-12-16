// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on a value made with `not`, `and`, `or` and the other logical operators
 * that is a vector where a single bit is needed, or a single bit where a vector is:
 * `LEDR(0) <= not SW;`. Since VHDL-2008 `SW and SW(1)` is allowed, and is a vector,
 * so GHDL only says `no function declarations for operator "not"` and points at an
 * operator that is not wrong. The advice names the vector in the value and shows the
 * value with one bit of it. No Quick Fix: which bit is meant, only the student knows.
 * Measured on GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.13). Pure.
 */

import type { Advice, Span } from './diagnosticAdvice';
import { logicText, typeText } from './diagnosticText';
import { isFamily, typeOfExpression, type ValuePlace, type ValueType } from './operationTypes';
import { elementOf, isBitLiteral, ONE_BIT_FAMILIES, standardFamily, VECTOR_FAMILIES, type Family } from './typeFamilies';
import { boundsOf, lengthOf, type DeclaredRange } from './vhdlDeclarations';
import { isRangeText, namedParts, widthOf, withoutOuterParentheses, type Piece, type ValueAssignment } from './vhdlExpression';
import { LOGICAL_OPERATORS, parseOperations, type Expression } from './vhdlOperations';

/** A value where a single bit or a vector of them is needed: an assigned one, or an argument. */
export interface LogicValue {
  readonly value: Piece;
  /** The target, or the parameter's name. */
  readonly target: string;
  readonly wanted: Family;
  /** GHDL's column on the line: the operator it found no declaration for. */
  readonly caret: number;
  /** The statement, when the value is assigned. */
  readonly assignment?: ValueAssignment;
  /** The statement assigns only this value: no condition, choice or delay that another statement would lose. */
  readonly isWholeStatement?: boolean;
}

// ------------------------------------------------------------ what the value is

/** An operand of the value: as written, where it is in the value, and its type. */
interface LogicOperand {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly family: ValueType['family'];
}

/** A value of logical operators: the type of its bits, its operands, and the type of its vectors, if any. */
interface LogicShape {
  /** Undefined while only literals (`'1'`) are read, which take theirs from what is next to them. */
  readonly bit?: Family;
  /** Undefined when it has no vector, and so is a single bit. */
  readonly vector?: Family;
  readonly operands: readonly LogicOperand[];
}

function isLogicalOperator(operator: string): boolean {
  return operator === 'not' || LOGICAL_OPERATORS.has(operator);
}

function isVectorFamily(family: ValueType['family']): family is Family {
  return isFamily(family) && VECTOR_FAMILIES.has(family);
}

/** The type of one bit of `family`: itself for a single bit. Undefined for anything else. */
function bitOf(family: Family): Family | undefined {
  if (ONE_BIT_FAMILIES.has(family)) return family;
  return VECTOR_FAMILIES.has(family) ? elementOf(family) : undefined;
}

/** The types an operand gives the value: a literal none yet; undefined for an operand of no logical type. */
function typesOf(family: ValueType['family']): Omit<LogicShape, 'operands'> | undefined {
  if (family === 'character literal') return {};
  const bit = isFamily(family) ? bitOf(family) : undefined;
  if (bit === undefined) return undefined;
  return isVectorFamily(family) ? { bit, vector: family } : { bit };
}

/** A name, a slice, a bit or a character literal, without the parentheses around it. */
function operandShape(expression: Expression, text: string, place: ValuePlace): LogicShape | undefined {
  const family = typeOfExpression(expression, text, place)?.family;
  const types = family && typesOf(family);
  if (family === undefined || types === undefined) return undefined;
  const written = text.slice(expression.start, expression.end);
  const inside = withoutOuterParentheses(written);
  const start = expression.start + written.indexOf(inside);
  return { ...types, operands: [{ text: inside, start, end: start + inside.length, family }] };
}

/** Whether the two are both known, and differ. */
function conflicts(first: Family | undefined, second: Family | undefined): boolean {
  return first !== undefined && second !== undefined && first !== second;
}

/** Two parts of one value: their bits of one type, and their vectors too when both have some. */
function joined(first: LogicShape, second: LogicShape): LogicShape | undefined {
  if (conflicts(first.bit, second.bit) || conflicts(first.vector, second.vector)) return undefined;
  const bit = first.bit ?? second.bit;
  const vector = first.vector ?? second.vector;
  return { ...(bit && { bit }), ...(vector && { vector }), operands: [...first.operands, ...second.operands] };
}

/** What `expression` is, when it is only the library's logical operators on names, slices and bits: else undefined. */
function shapeOf(expression: Expression, text: string, place: ValuePlace): LogicShape | undefined {
  if (expression.kind === 'operand') return operandShape(expression, text, place);
  const isLibraryOperator = isLogicalOperator(expression.operator) && !place.declarations.declaresOperator(expression.operator);
  if (!isLibraryOperator) return undefined;
  const [first, ...others] = expression.operands.map((operand) => shapeOf(operand, text, place));
  return others.reduce((sum, shape) => sum && shape && joined(sum, shape), first);
}

/** Whether each character literal in the value is a value of its bits: `'2'` and `'X'` for a `bit` are not. */
function hasValidLiterals({ bit, operands }: LogicShape): boolean {
  const literals = operands.filter((operand) => operand.family === 'character literal');
  return bit !== undefined && literals.every((literal) => isBitLiteral(literal.text, bit));
}

function logicShape(text: string, place: ValuePlace): LogicShape | undefined {
  const expression = parseOperations(text);
  const shape = expression && shapeOf(expression, text, place);
  return shape && hasValidLiterals(shape) ? shape : undefined;
}

// ------------------------------------------------------------ one bit of a vector

/** A vector's name, and the range of its bits: `SW(3 downto 1)` has those of `SW` from 1 to 3. */
interface VectorBits {
  readonly name: string;
  readonly range?: DeclaredRange;
}

/** A name, or a slice of one: its name, and the range in its parentheses. */
function sliceOf(vector: string): { readonly name: string; readonly sliced?: string } {
  const [part] = namedParts(vector);
  const isSlice = part !== undefined && part.whole.text === vector && isRangeText(part.inside.text);
  return isSlice ? { name: part.name.text, sliced: part.inside.text } : { name: vector };
}

/**
 * Whether a slice has bits, all inside its vector and in its direction: `SW(1 downto 2)`
 * has none, `SW(0 to 9)` turns `SW(9 downto 0)` round, and no standard vector has `-1`.
 */
function isUsable({ range, declared }: VectorRanges): boolean {
  return !isEmpty({ range, declared }) && !hasImpossibleEnd(range) && (range === undefined || declared === undefined || fitsIn(range, declared));
}

/** Whether a vector, or the vector a slice is of, is known to have no bits: `0 downto 1`. */
function isEmpty({ range, declared }: VectorRanges): boolean {
  return lengthOf(range) === 0 || lengthOf(declared) === 0;
}

/**
 * Either end known to be no index of a standard vector, also when the other is not
 * known: below 0 (`i downto -1`), or too large to count to, which would never end the
 * search for an unused bit.
 */
function hasImpossibleEnd(range: DeclaredRange | undefined): boolean {
  const isImpossible = (end: number | undefined) => end !== undefined && (end < 0 || !Number.isSafeInteger(end));
  return isImpossible(range?.left) || isImpossible(range?.right);
}

/** Whether a slice is inside its vector, in the same direction; each end that is known is checked against each that is. */
function fitsIn(range: DeclaredRange, declared: DeclaredRange): boolean {
  const { low, high } = endsOf(declared);
  const ends = [range.left, range.right].filter((end): end is number => end !== undefined);
  const isInside = ends.every((end) => (low === undefined || low <= end) && (high === undefined || end <= high));
  return range.direction === declared.direction && isInside;
}

/** The lowest and highest index of a range, each when it is known: `WIDTH downto 4` has 4 as its lowest. */
function endsOf({ left, right, direction }: DeclaredRange): { readonly low?: number; readonly high?: number } {
  return direction === 'downto' ? { low: right, high: left } : { low: left, high: right };
}

/** The range of a name or a slice, and of the vector it is a slice of. */
interface VectorRanges {
  readonly range?: DeclaredRange;
  readonly declared?: DeclaredRange;
}

/** A declared vector or a slice of one: its name and ranges; undefined for anything else. */
function rangesOf(vector: string, { line, declarations }: ValuePlace): (VectorRanges & { readonly name: string }) | undefined {
  const { name, sliced } = sliceOf(vector);
  const type = declarations.typeAt(name, line);
  if (type?.kind !== 'vector') return undefined;
  return { name, declared: type.range, range: sliced === undefined ? type.range : declarations.rangeOf(sliced, line) };
}

/** The bits of a declared vector or a slice of one; undefined for anything else, or a slice with no bits or outside its vector. */
function bitsOfVector(vector: string, place: ValuePlace): VectorBits | undefined {
  const ranges = rangesOf(vector, place);
  return ranges && isUsable(ranges) ? { name: ranges.name, range: ranges.range } : undefined;
}

/** Whether a vector in the value is known to have no bits: there is no bit to pick. */
function hasEmptyVector(shape: LogicShape, place: ValuePlace): boolean {
  return vectorsOf(shape).some((vector) => {
    const ranges = rangesOf(vector.text, place);
    return ranges !== undefined && isEmpty(ranges);
  });
}

/** Indexes are compared as written, without spaces and in lower case: `sw( 0 )` is `SW(0)`. */
function sameCode(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

/** A bit or slice as `partKey` writes it: `SW((0))` and `SW(ZERO)` as `sw(0)` when `ZERO` is 0. */
function partKey(name: string, inside: string, { line, declarations }: ValuePlace): string {
  return `${sameCode(name)}(${declarations.valueOf(inside, line) ?? sameCode(withoutOuterParentheses(inside))})`;
}

/** The indexes and slices `value` uses, as `partKey` writes them. */
function usedParts(value: string, place: ValuePlace): Set<string> {
  return new Set(namedParts(value).map((part) => partKey(part.name.text, part.inside.text, place)));
}

/** The lowest bit of `vector`, and its index as written: `SW(SW'low)` when a name's range is not known. */
function lowestBit(vector: string, place: ValuePlace): { readonly index: string; readonly bit: string } | undefined {
  const bits = bitsOfVector(vector, place);
  const low = boundsOf(bits?.range)?.low;
  if (bits === undefined) return undefined;
  if (low !== undefined) return { index: String(low), bit: `${bits.name}(${low})` };
  return bits.name === vector ? { index: `${vector}'low`, bit: `${vector}(${vector}'low)` } : undefined;
}

/**
 * One bit of `vector`, a name or a slice, for an example: the lowest that `value` does
 * not already use; `SW(SW'low)` when a name's range is not known. Undefined when each
 * is used, for a slice whose range is not known, or one that has no bits.
 */
export function unusedBit(vector: string, value: string, place: ValuePlace): string | undefined {
  const bits = bitsOfVector(vector, place);
  const bounds = boundsOf(bits?.range);
  const used = usedParts(value, place);
  const isFree = (index: string) => !used.has(partKey(bits?.name ?? vector, index, place));
  if (bits === undefined || bounds === undefined) return unknownRangeBit(lowestBit(vector, place), isFree);
  for (let index = bounds.low; index <= bounds.high; index++) {
    if (isFree(String(index))) return `${bits.name}(${index})`;
  }
  return undefined;
}

function unknownRangeBit(lowest: { readonly index: string; readonly bit: string } | undefined, isFree: (index: string) => boolean): string | undefined {
  return lowest && isFree(lowest.index) ? lowest.bit : undefined;
}

/** As `unusedBit`, but the lowest bit when each is used: one bit may well be written twice in a value. */
export function exampleBit(vector: string, value: string, place: ValuePlace): string | undefined {
  return unusedBit(vector, value, place) ?? lowestBit(vector, place)?.bit;
}

/**
 * Where a value is, and the code around it whose bits an example must not repeat: the
 * other side of `=`, where a bit compared with itself would be no example.
 */
interface ExamplePlace extends ValuePlace {
  readonly around?: string;
}

/** `value` with each of its vectors written as one bit of it, each another; undefined when a range is not known. */
function withBits(value: string, vectors: readonly LogicOperand[], place: ExamplePlace): string | undefined {
  const pick = place.around === undefined ? exampleBit : unusedBit;
  let written = value;
  for (const vector of [...vectors].sort((a, b) => b.start - a.start)) {
    const bit = pick(vector.text, `${written} ${place.around ?? ''}`, place);
    if (bit === undefined) return undefined;
    written = `${written.slice(0, vector.start)}${bit}${written.slice(vector.end)}`;
  }
  return written;
}

// ------------------------------------------------------------ a vector where a single bit is needed

function vectorsOf({ operands }: LogicShape): LogicOperand[] {
  return operands.filter((operand) => isVectorFamily(operand.family));
}

/** The vectors' names once each, as first written: `SW` in `SW and not SW`. */
function namesOf(vectors: readonly LogicOperand[]): string[] {
  const names = new Map<string, string>();
  for (const { text } of vectors) {
    if (!names.has(sameCode(text))) names.set(sameCode(text), text);
  }
  return [...names.values()];
}

/** What to underline: the only vector in the value, where it is on the line; else all of the value. */
function underlined(vectors: readonly LogicOperand[], value: Piece): Span {
  const [only, ...others] = vectors;
  if (only === undefined || others.length > 0) return { start: value.start, end: value.end };
  return { start: value.start + only.start, end: value.start + only.end };
}

/** The vector a one-bit target is part of, and the statement that gives all of it the value. */
interface WholeTarget {
  readonly vector: string;
  readonly statement: string;
}

/** The vector `target` is one bit of: `LEDR` of `LEDR(0)`; undefined for a name or a slice. */
function vectorOfBit(target: string): string | undefined {
  const [part] = namedParts(target);
  const isOneBit = part !== undefined && part.whole.text === target && !isRangeText(part.inside.text);
  return isOneBit ? part.name.text : undefined;
}

function hasOnlyVectors(shape: LogicShape): boolean {
  return vectorsOf(shape).length === shape.operands.length;
}

/** Whether every vector in the value is a declared one, or a slice of one that `isUsable`: only then is all of it shown in an example. */
function hasUsableVectors(shape: LogicShape, place: ValuePlace): boolean {
  return vectorsOf(shape).every((vector) => bitsOfVector(vector.text, place) !== undefined);
}

/**
 * The number of bits every vector in the value has, each known on its own: `SW and
 * KEY(i downto 0)` has none, though the value is read as having the 10 of `SW`.
 */
function commonWidth(shape: LogicShape, { line, declarations }: ValuePlace): number | undefined {
  const widths = new Set(vectorsOf(shape).map((vector) => widthOf(vector.text, line, declarations)));
  const [width] = widths;
  return widths.size === 1 ? width : undefined;
}

/** Whether every vector in the value has the type of `vector`, and as many bits. */
function isSameVector(vector: string, shape: LogicShape, place: ValuePlace): boolean {
  const { line, declarations } = place;
  const bits = widthOf(vector, line, declarations);
  return shape.vector === standardFamily(declarations.typeAt(vector, line)) && bits !== undefined && bits === commonWidth(shape, place);
}

/**
 * `LEDR <= not SW;` for `LEDR(0) <= not SW;`: when the statement assigns only this
 * value, of vectors only and with as many bits as the vector the target is one bit
 * of, it may be meant for all of it.
 */
function wholeTarget(shape: LogicShape, { value, assignment, isWholeStatement }: LogicValue, place: ValuePlace): WholeTarget | undefined {
  const isCandidate = isWholeStatement === true && hasOnlyVectors(shape) && hasUsableVectors(shape, place);
  const vector = isCandidate && assignment ? vectorOfBit(assignment.target.text) : undefined;
  if (assignment === undefined || vector === undefined || !isSameVector(vector, shape, place)) return undefined;
  return { vector, statement: `${vector} ${assignment.operator} ${value.text};` };
}

/** Undefined when a vector in the value has no bits: there is none to pick. */
function vectorForBit(shape: LogicShape, logic: LogicValue, place: ValuePlace): Advice | undefined {
  if (hasEmptyVector(shape, place)) return undefined;
  const { value, target } = logic;
  const vectors = vectorsOf(shape);
  const headline = logicText.vectorForBit({
    value: value.text,
    vectors: namesOf(vectors),
    target,
    example: withBits(value.text, vectors, place),
    whole: wholeTarget(shape, logic, place),
  });
  return { headline, span: underlined(vectors, value) };
}

// ------------------------------------------------------------ a single bit where a vector is needed

/**
 * `LEDR <= not SW(0);`: one bit of the target, or every bit, gets the value. A value
 * after `when` or `select` stays where it is: only `(others => …)` is shown for it.
 */
function bitForVector({ value, assignment, isWholeStatement }: LogicValue, place: ValuePlace): Advice | undefined {
  if (assignment === undefined) return undefined;
  const { target, operator } = assignment;
  const everyBit = `(others => ${value.text})`;
  const oneBit = isWholeStatement ? exampleBit(target.text, '', place) : undefined;
  const headline =
    oneBit === undefined
      ? logicText.bitForVector(value.text, target.text, everyBit)
      : typeText.bitToVector(value.text, target.text, `${oneBit} ${operator} ${value.text};`, `${target.text} ${operator} ${everyBit};`);
  return { headline, span: { start: value.start, end: value.end } };
}

// ------------------------------------------------------------ public

/**
 * Whether GHDL's caret is in the value but outside its operands: on one of its logical
 * operators, as GHDL puts it, or a parenthesis. Not in `SW(SW + 1)`: GHDL means the `+`.
 */
function isOutsideOperands(shape: LogicShape, { value, caret }: LogicValue): boolean {
  const at = caret - value.start;
  return at >= 0 && at < value.text.length && !shape.operands.some((operand) => operand.start <= at && at < operand.end);
}

/**
 * The advice on a logical value with vectors in it where a single bit is needed, or
 * the other way round; undefined for any other value.
 */
export function adviseLogicWidth(logic: LogicValue, place: ValuePlace): Advice | undefined {
  const shape = logicShape(logic.value.text, place);
  const wantedBit = bitOf(logic.wanted);
  if (shape === undefined || wantedBit !== shape.bit || !isOutsideOperands(shape, logic)) return undefined;
  const isVector = shape.vector !== undefined;
  const wantsVector = logic.wanted !== wantedBit;
  if (isVector && !wantsVector) return vectorForBit(shape, logic, place);
  return !isVector && wantsVector ? bitForVector(logic, place) : undefined;
}

/** A logical value that is a vector: its type, its bits when known, and the value with one bit of each vector. */
export interface LogicalVector {
  readonly family: Family;
  readonly bits?: number;
  readonly oneBit?: string;
}

/**
 * `SW and KEY(0)` as a vector, with `SW(0) and KEY(0)`, with bits `around` does not use
 * when it is given; undefined for any other value, or one with a slice that is not `isUsable`.
 */
export function logicalVector(value: string, place: ValuePlace, around?: string): LogicalVector | undefined {
  const shape = logicShape(value, place);
  if (shape?.vector === undefined || !hasUsableVectors(shape, place)) return undefined;
  const oneBit = withBits(value, vectorsOf(shape), { ...place, ...(around !== undefined && { around }) });
  return { family: shape.vector, bits: commonWidth(shape, place), ...(oneBit && { oneBit }) };
}
