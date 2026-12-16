// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on an operator whose two sides have different types, wherever it is: in
 * a condition (`if antall = "111" then`), an index, a port map or a value. GHDL
 * says `no function declarations for operator "="`, or that the operator `is
 * overloaded`, and never which types the sides have. The advice names them, and
 * the Quick Fix writes one side as the other's type when that keeps its value:
 * the right side first, else the left. Measured on GHDL 6.0.0
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.8). Pure.
 */

import { libraryUseOf, type AssignmentPlace } from './assignmentFix';
import type { Advice, QuickFix, Span } from './diagnosticAdvice';
import { logicText, typeText, type TypedSide } from './diagnosticText';
import { logicalVector, unusedBit } from './logicWidthAdvice';
import { isFamily, typeOfExpression, typeOfValue, type ValueType } from './operationTypes';
import {
  callConversion,
  elementOf,
  FAMILY_NAME,
  isBitLiteral,
  MOST_WRITTEN_BITS,
  INTEGER_BITS,
  knownType,
  NUMERIC_FAMILIES,
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type Family,
  type KnownType,
} from './typeFamilies';
import { boundsOf } from './vhdlDeclarations';
import { assignmentOn, codeShape, withoutOuterParentheses } from './vhdlExpression';
import { parseOperations, RELATIONAL_OPERATORS, SHIFT_OPERATORS, type Expression, type Operation } from './vhdlOperations';
import { isReservedWord } from './vhdlWords';

/** An operator at GHDL's column, on a line of a file. */
export interface OperatorPlace extends AssignmentPlace {
  readonly text: string;
  /** The character GHDL's column points at. */
  readonly caret: number;
}

/** One side of the operator: as written, where it is on the line, and its type. */
interface Side {
  /** Without parentheses around it. */
  readonly text: string;
  readonly span: Span;
  readonly type: ValueType;
  /** The declared type, when the side is one name. */
  readonly declared?: KnownType;
}

/** The binary operation at GHDL's column. */
interface OperationAt {
  readonly operator: string;
  readonly left: Side;
  readonly right: Side;
  /** The condition of an `if`, `elsif`, `while`, `until`, `when` or `assert` it is in, maybe in parentheses. */
  readonly condition?: Span;
}

// ------------------------------------------------------------ the expression around the column

/** What the line is read in: words, marks and parentheses, one at a time. */
const PIECE = /[A-Za-z]\w*|=>|:=|<=|[(),;]/g;
/** Marks that end an expression: a list, a statement, an association, a variable's assignment. */
const MARKS: ReadonlySet<string> = new Set([',', ';', '=>', ':=']);
/** Words of the language that are operators, and so part of an expression. */
const OPERATOR_WORDS: ReadonlySet<string> = new Set([
  'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'not', 'abs', 'mod', 'rem', 'sll', 'srl', 'sla', 'sra', 'rol', 'ror',
]);

interface LinePiece {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** A mark, a word of the language that is no operator (`if`, `then`, `else`), or the assignment's own `<=`. */
  readonly endsExpression: boolean;
}

function isLanguageWord(piece: string): boolean {
  return /^[A-Za-z]/.test(piece) && isReservedWord(piece) && !OPERATOR_WORDS.has(piece.toLowerCase());
}

/** The pieces of the line; any other `<=` than the assignment's is a comparison. */
function piecesOf(text: string): LinePiece[] {
  const assignment = assignmentOn(text);
  return [...codeShape(text).matchAll(PIECE)].map(({ 0: piece, index: start }) => {
    const isAssignment = piece === '<=' && assignment !== undefined && start < assignment.value.start;
    const endsExpression = MARKS.has(piece) || isLanguageWord(piece) || isAssignment;
    return { text: piece, start, end: start + piece.length, endsExpression };
  });
}

/** Where the expression that holds `inner` starts: after the nearest end before it, at its depth of parentheses. */
function expressionStart(pieces: readonly LinePiece[], inner: Span): number {
  const startAtDepth = [0];
  for (const piece of pieces.filter(({ end }) => end <= inner.start)) {
    if (piece.text === '(') startAtDepth.push(piece.end);
    else if (piece.text === ')' && startAtDepth.length > 1) startAtDepth.pop();
    else if (piece.endsExpression) startAtDepth[startAtDepth.length - 1] = piece.end;
  }
  return startAtDepth[startAtDepth.length - 1];
}

/** Where it ends: at the nearest end after `inner` that is not inside parentheses opened after it. */
function expressionEnd(pieces: readonly LinePiece[], inner: Span, lineEnd: number): number {
  let depth = 0;
  for (const piece of pieces.filter(({ start }) => start >= inner.end)) {
    if (piece.text === '(') depth++;
    else if (piece.text === ')' && depth-- === 0) return piece.start;
    else if (piece.endsExpression && depth === 0) return piece.start;
  }
  return lineEnd;
}

/** The expression `inner` is part of, on the line: an operator, or an expression in parentheses. */
function expressionAround(inner: Span, text: string): Span {
  const pieces = piecesOf(text);
  return { start: expressionStart(pieces, inner), end: expressionEnd(pieces, inner, text.length) };
}

/** The word in front of a condition: then the expression has to be a `boolean`. */
const CONDITION_WORD = /\b(?:if|elsif|while|until|when|assert)\s*$/i;
/** `(` right before an expression, and what is in front of it. */
const OPENING = /(?:(?<before>[A-Za-z]\w*|\))\s*)?\(\s*$/;
const CLOSING = /^\s*\)/;

/** Where the `(` right before `expression` is, unless it is a call's or an index's: a name or `)` in front. */
function groupingStart(expression: Span, shape: string): number | undefined {
  const before = shape.slice(0, expression.start);
  const opening = OPENING.exec(before);
  const name = opening?.groups?.before;
  const isCall = name !== undefined && (name === ')' || !isReservedWord(name));
  return opening === null || isCall ? undefined : before.lastIndexOf('(');
}

/** `expression` with the parentheses around it, as often as there are some, then the expression they are in. */
function outermost(expression: Span, text: string): Span {
  const shape = codeShape(text);
  const start = groupingStart(expression, shape);
  const closing = CLOSING.exec(shape.slice(expression.end));
  if (start === undefined || closing === null) return expression;
  const inParentheses = { start, end: expression.end + closing[0].length };
  return outermost(expressionAround(inParentheses, text), text);
}

/** The condition `expression` is, or is in parentheses in. */
function conditionOf(expression: Span, text: string): Span | undefined {
  const whole = outermost(expression, text);
  return CONDITION_WORD.test(codeShape(text).slice(0, whole.start)) ? whole : undefined;
}

// ------------------------------------------------------------ the operation at the column

/** The binary operation whose operator lies between its two sides at `caret`. */
function operationAtCaret(expression: Expression, caret: number): Operation | undefined {
  if (expression.kind === 'operand') return undefined;
  const [left, right] = expression.operands;
  if (right !== undefined && left.end <= caret && caret < right.start) return expression;
  return expression.operands.map((operand) => operationAtCaret(operand, caret)).find((found) => found !== undefined);
}

function sideOf(operand: Expression, expression: Span, place: OperatorPlace): Side | undefined {
  const written = place.text.slice(expression.start, expression.end);
  const type = typeOfExpression(operand, written, place);
  if (type === undefined) return undefined;
  const text = withoutOuterParentheses(written.slice(operand.start, operand.end));
  const span = { start: expression.start + operand.start, end: expression.start + operand.end };
  const declared = /^\w+$/.test(text) ? knownType(place.declarations.typeAt(text, place.line)) : undefined;
  return { text, span, type, ...(declared && { declared }) };
}

/** The operator GHDL's column is on: one character is enough to find the expression it is in. */
function operatorAt({ caret }: OperatorPlace): Span {
  return { start: caret, end: caret + 1 };
}

function operationAt(place: OperatorPlace): OperationAt | undefined {
  const expression = expressionAround(operatorAt(place), place.text);
  const tree = parseOperations(place.text.slice(expression.start, expression.end));
  const operation = tree && operationAtCaret(tree, place.caret - expression.start);
  if (operation === undefined || SHIFT_OPERATORS.has(operation.operator)) return undefined;
  const [left, right] = operation.operands.map((operand) => sideOf(operand, expression, place));
  const condition = conditionOf(expression, place.text);
  return left && right && { operator: operation.operator, left, right, ...(condition && { condition }) };
}

// ------------------------------------------------------------ one side as the other's type

/**
 * `from` written as the type of `to`, keeping its value; undefined when that is
 * not certain. One function for each kind of side.
 */
type SideConversion = (from: Side, to: Side) => string | undefined;

const BIT_STRING = /^(?<base>[box]?)"(?<digits>[0-9a-f_]+)"$/i;
const DIGITS: Readonly<Record<string, RegExp>> = { '': /^[01]+$/, b: /^[01]+$/, o: /^[0-7]+$/, x: /^[0-9a-f]+$/i };
const RADIX: Readonly<Record<string, number>> = { '': 2, b: 2, o: 8, x: 16 };
const WHOLE_NUMBER = /^\d+$/;
const ONE_BIT_VALUE = /^[01]$/;
/** The vectors that are only bits: a number next to one is written as its bits. */
const BIT_VECTOR_FAMILIES: ReadonlySet<Family> = new Set(['logicVector', 'bitVector']);

function familyOf(side: Side): Family | undefined {
  return isFamily(side.type.family) ? side.type.family : undefined;
}

function isOneBit(side: Side): boolean {
  return ONE_BIT_FAMILIES.has(familyOf(side) ?? 'other');
}

/** `"111"`, `x"7"` as the number they hold, read as an `unsigned`: `7`. */
const bitStringAsNumber: SideConversion = (from, to) => {
  const found = familyOf(to) === 'integer' ? BIT_STRING.exec(from.text)?.groups : undefined;
  if (found === undefined) return undefined;
  const base = found.base.toLowerCase();
  const digits = found.digits.replace(/_/g, '');
  const value = DIGITS[base].test(digits) ? parseInt(digits, RADIX[base]) : NaN;
  return value < 2 ** INTEGER_BITS ? String(value) : undefined;
};

/** `5` as the bits of a vector of `std_logic` or `bit`, when it fits: `"0101"`. */
const numberAsBits: SideConversion = (from, to) => {
  const bits = to.type.bits;
  if (!WHOLE_NUMBER.test(from.text) || bits === undefined || !BIT_VECTOR_FAMILIES.has(familyOf(to) ?? 'other')) return undefined;
  const value = Number(from.text);
  return value < 2 ** bits && bits <= MOST_WRITTEN_BITS ? `"${value.toString(2).padStart(bits, '0')}"` : undefined;
};

/** `"1"` or `1` as the single bit `'1'`. */
const literalAsBit: SideConversion = (from, to) => {
  const bit = /^"(?<bit>.)"$/.exec(from.text)?.groups?.bit ?? from.text;
  const isBitLiteral = from.type.family === 'string literal' || familyOf(from) === 'integer';
  return isBitLiteral && isOneBit(to) && ONE_BIT_VALUE.test(bit) ? `'${bit}'` : undefined;
};

/** `'1'` as the number `1`. */
const bitAsNumber: SideConversion = (from, to) => {
  const bit = /^'(?<bit>.)'$/.exec(from.text)?.groups?.bit ?? '';
  return familyOf(to) === 'integer' && ONE_BIT_VALUE.test(bit) ? bit : undefined;
};

/**
 * The conversions that keep every bit (typeFamilies.ts). An `unsigned` or `signed`
 * stays a number: as a `std_logic_vector`, `"1111" < "0001"` is no longer -1 < 1.
 */
const sameBits: SideConversion = (from, to) => {
  const [fromFamily, toFamily] = [familyOf(from), familyOf(to)];
  if (fromFamily === undefined || toFamily === undefined || NUMERIC_FAMILIES.has(fromFamily)) return undefined;
  return sameBitsConversion(fromFamily, toFamily)?.(from.text, '');
};

/** A vector of at most 31 bits as an `integer`: `to_integer` fails above 2147483647. */
const vectorAsInteger: SideConversion = (from, to) => {
  const family = familyOf(from);
  const bits = from.type.bits;
  const fits = family !== undefined && VECTOR_FAMILIES.has(family) && bits !== undefined && bits <= INTEGER_BITS;
  return fits && familyOf(to) === 'integer' ? callConversion(family, 'integer')?.(from.text, '') : undefined;
};

/** Whether every number from `low` to `high` has `bits` bits in `family`. */
function fitsBits(family: Family, bits: number, { low, high }: { readonly low: number; readonly high: number }): boolean {
  if (family === 'signed') return low >= -(2 ** (bits - 1)) && high < 2 ** (bits - 1);
  return low >= 0 && high < 2 ** bits;
}

/** An `integer` name whose declared range fits in the vector's bits: `std_logic_vector(to_unsigned(antall, 4))`. */
const integerAsVector: SideConversion = (from, to) => {
  const family = familyOf(to);
  const bits = to.type.bits;
  const range = boundsOf(from.declared?.range);
  const fits = family !== undefined && bits !== undefined && range !== undefined && fitsBits(family, bits, range);
  return fits && familyOf(from) === 'integer' ? callConversion('integer', family)?.(from.text, String(bits)) : undefined;
};

/** `text` as one operand: a calculation goes in parentheses. */
export function asOperand(text: string): string {
  return parseOperations(text)?.kind === 'operand' ? text : `(${text})`;
}

/** A single bit as a condition, in parentheses: `ready and b` would read `ready and b = '1'` otherwise. */
const bitAsCondition: SideConversion = (from, to) => {
  return isOneBit(from) && familyOf(to) === 'boolean' ? `(${asOperand(from.text)} = '1')` : undefined;
};

const SIDE_CONVERSIONS: readonly SideConversion[] = [
  bitStringAsNumber,
  numberAsBits,
  literalAsBit,
  bitAsNumber,
  sameBits,
  vectorAsInteger,
  integerAsVector,
  bitAsCondition,
];

/** The side to convert, and the side whose type it takes. */
interface Direction {
  readonly from: Side;
  readonly to: Side;
}

/** One side written as `conversion`. */
interface SideChange {
  readonly side: Side;
  readonly conversion: string;
}

/** What `direction.from` is written as, by the first conversion that knows how. */
function sideChange({ from, to }: Direction): SideChange | undefined {
  const conversion = SIDE_CONVERSIONS.map((convert) => convert(from, to)).find((found) => found !== undefined);
  return conversion === undefined ? undefined : { side: from, conversion };
}

/** The text of `span` on `line`, with the change made. */
function changedText(span: Span, { side, conversion }: SideChange, line: string): string {
  return `${line.slice(span.start, side.span.start)}${conversion}${line.slice(side.span.end, span.end)}`;
}

/** The operation from its left side to its right, on the line. */
function operationSpan({ left, right }: OperationAt): Span {
  return { start: left.span.start, end: right.span.end };
}

/**
 * A condition that would still not be a `boolean`: `if v and bv then` has an `and`
 * once `bv` is converted, but is a vector. A condition of no known type may be one.
 */
function isStillNoCondition({ condition }: OperationAt, change: SideChange, place: OperatorPlace): boolean {
  const family = condition && typeOfValue(changedText(condition, change, place.text), place)?.family;
  return family !== undefined && family !== 'boolean';
}

/** A change after which the operation has a type, and a condition is still one. */
function isTypedAfter(operation: OperationAt, change: SideChange, place: OperatorPlace): boolean {
  const changed = changedText(operationSpan(operation), change, place.text);
  return typeOfValue(changed, place) !== undefined && !isStillNoCondition(operation, change, place);
}

/** The right side as the left one's type, else the left as the right one's. */
function chosenChange(operation: OperationAt, place: OperatorPlace): SideChange | undefined {
  const { left, right } = operation;
  const directions: readonly Direction[] = [
    { from: right, to: left },
    { from: left, to: right },
  ];
  return directions
    .map(sideChange)
    .find((change) => change !== undefined && isTypedAfter(operation, change, place));
}

// ------------------------------------------------------------ public

/** The type's name as the student declared it, else its family's; a literal has none of its own. */
function typeNameOf(side: Side): string {
  const { family } = side.type;
  return side.declared?.name ?? (isFamily(family) ? FAMILY_NAME[family] : family);
}

function typedSide(side: Side): TypedSide {
  return { text: side.text, type: typeNameOf(side) };
}

/**
 * Whether the sides are why GHDL has no operator: they have two types, and no
 * operator takes them together. `u + antall` is fine, and GHDL means another one.
 */
function hasMismatchedSides(operation: OperationAt, place: OperatorPlace): boolean {
  const { left, right } = operation;
  const written = place.text.slice(left.span.start, right.span.end);
  return left.type.family !== right.type.family && typeOfValue(written, place) === undefined;
}

/** The Quick Fix that makes the change on its line, with the `use` clause the conversion needs. */
function changeFix({ side, conversion }: SideChange, place: OperatorPlace): QuickFix | undefined {
  const use = libraryUseOf(conversion, place);
  const written = place.text.slice(side.span.start, side.span.end);
  return use && { kind: 'convertOperand', written, start: side.span.start, conversion, ...use };
}

/** The headline, showing the operation with the change made when there is one. */
function sidesHeadline(operation: OperationAt, change: SideChange | undefined, place: OperatorPlace): string {
  const { left, right, operator } = operation;
  const sides = { left: typedSide(left), right: typedSide(right), operator };
  if (change === undefined) return typeText.mismatchedSides(sides);
  const other = change.side === right ? left : right;
  const changed = withoutOuterParentheses(changedText(operationSpan(operation), change, place.text));
  const converted = { side: { text: change.side.text, type: typeNameOf(other) }, operation: changed };
  return typeText.mismatchedSides({ ...sides, converted });
}

/** A vector, and a single bit of the type of its bits. */
interface VectorAndBit {
  readonly vector: Side;
  readonly bit: Side;
}

/** Whether `bit` is a single bit of the type of the bits of `vector`: `'2'` is no bit at all. */
function isBitOf(bit: Side, vector: Side): boolean {
  const vectorFamily = familyOf(vector);
  const element = vectorFamily && VECTOR_FAMILIES.has(vectorFamily) ? elementOf(vectorFamily) : undefined;
  if (element === undefined || !hasValidLiterals(bit.text, element)) return false;
  return bit.type.family === 'character literal' || familyOf(bit) === element;
}

/** Whether each character literal in `text` is a bit of `element`: `(b and 'x')` has one that is not. */
function hasValidLiterals(text: string, element: Family): boolean {
  return [...text.matchAll(/'.'/g)].every(([literal]) => isBitLiteral(literal, element));
}

function vectorAndBit({ left, right }: OperationAt): VectorAndBit | undefined {
  if (isBitOf(right, left)) return { vector: left, bit: right };
  return isBitOf(left, right) ? { vector: right, bit: left } : undefined;
}

/** One bit of the vector side, as an operand: `SW(0)`, or `(SW(0) and KEY(0))` for `(SW and KEY(0))`. */
function oneBitOfSide(vector: Side, operation: string, place: OperatorPlace): string | undefined {
  // `SW(0 downto 0) = SW(0)` has no other bit: a bit compared with itself is no example.
  const bit = unusedBit(vector.text, operation, place) ?? logicalVector(vector.text, place, operation)?.oneBit;
  return bit && asOperand(bit);
}

/** `SW = '1'`: a vector compared with a single bit, where one bit of it is meant. No Quick Fix: which one, only the student knows. */
function comparedWithBit(operation: OperationAt, place: OperatorPlace): Advice | undefined {
  const isLibraryComparison = RELATIONAL_OPERATORS.has(operation.operator) && !place.declarations.declaresOperator(operation.operator);
  const sides = isLibraryComparison ? vectorAndBit(operation) : undefined;
  const span = operationSpan(operation);
  const bit = sides && oneBitOfSide(sides.vector, place.text.slice(span.start, span.end), place);
  if (sides === undefined || bit === undefined) return undefined;
  const example = withoutOuterParentheses(changedText(span, { side: sides.vector, conversion: bit }, place.text));
  return { headline: logicText.compareVectorWithBit(sides.vector.text, sides.bit.text, example), span };
}

/**
 * The advice on an operator whose two sides have different types: the Quick Fix
 * writes the right side as the left one's type, else the left as the right one's.
 */
export function adviseMismatchedSides(place: OperatorPlace): Advice | undefined {
  const operation = operationAt(place);
  if (operation === undefined || !hasMismatchedSides(operation, place)) return undefined;
  return comparedWithBit(operation, place) ?? convertedSides(operation, place);
}

/** The advice that writes one side as the other's type, when that is safe; else names the types. */
function convertedSides(operation: OperationAt, place: OperatorPlace): Advice {
  const found = chosenChange(operation, place);
  const fix = found && changeFix(found, place);
  // A conversion the file's `use` clauses rule out is not shown either.
  const change = fix && found;
  return { headline: sidesHeadline(operation, change, place), span: operationSpan(operation), ...(fix && { fix }) };
}
