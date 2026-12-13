// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on GHDL's type errors: a value of one type where another is needed. GHDL
 * names its own types (`can't match "count" with type array type
 * "STD_ULOGIC_VECTOR"`), says `no function declarations for operator "ror"` when
 * there is one but its result is of another type than the target, and never says
 * which conversion to write. The advice names the types and shows the conversion.
 * Measured on GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md). Pure.
 */

import { retypeFix, rewriteFix } from './assignmentFix';
import { assignedValueAt, type AssignedValue } from './assignmentValue';
import type { Advice, QuickFix, Span } from './diagnosticAdvice';
import { rangeText, typeText } from './diagnosticText';
import { adviseMismatchedSides } from './operandAdvice';
import type { CheckedFile } from './rangeAdvice';
import { isFamily, typeOfValue } from './operationTypes';
import {
  BIT_VECTOR_CONVERSIONS,
  callConversion,
  conversionBetween,
  elementOf,
  FAMILY_NAME,
  familyOfName,
  INTEGER_BITS,
  knownType,
  NUMERIC_FAMILIES,
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type Family,
  type KnownType,
} from './typeFamilies';
import {
  convertArithmetic,
  convertOperands,
  convertShiftCounts,
  convertWhole,
  widenedCalculation,
  type NumericRewrite,
  type Rewrite,
  type RewriteSource,
  type RiskyNumber,
} from './valueRewrite';
import { boundsOf, isOutside, lengthOf, type PortMode } from './vhdlDeclarations';
import {
  assignmentOn,
  codeShape,
  isRangeText,
  lowestBits,
  namedParts,
  widthOf,
  withoutOuterParentheses,
  type ValueAssignment,
  type NamedPart,
} from './vhdlExpression';
import { tokenizeVhdlLine, type Token } from './vhdlHighlight';
import { bitsOfValue, fitVector, type FittedVector } from './vectorFit';
import { ARITHMETIC_OPERATORS, RELATIONAL_OPERATORS } from './vhdlOperations';
import { isReservedWord } from './vhdlWords';

/** A port of an entity in the project: a port map's widths, and which way it goes. */
export interface DeclaredPort {
  readonly bits?: number;
  readonly mode?: PortMode;
}

export type PortLookup = (entity: string, port: string) => DeclaredPort | undefined;

/** A GHDL type error at a column, in a file of the project. */
export interface TypeErrorPlace extends CheckedFile {
  readonly message: string;
  /** 1-based. */
  readonly line: number;
  readonly text: string;
  /** The character GHDL's column points at. */
  readonly caret: number;
  readonly ports: PortLookup;
}

type TypeRule = (place: TypeErrorPlace) => Advice | undefined;

// ------------------------------------------------------------ types and widths

/** GHDL's name of the type it wanted: `array type "STD_ULOGIC_VECTOR"`, `enumeration subtype "STD_LOGIC"`, `integer`. */
function ghdlType(text: string): KnownType {
  // GHDL 6 sometimes identifies the logic subtype by its library source location.
  if (/^anonymous enumeration subtype defined at (?:.*[/\\])?std_logic_1164\.vhdl?:\d+:\d+$/i.test(text)) {
    return { family: 'logic', name: FAMILY_NAME.logic };
  }
  const name = /"(?<name>[^"]+)"/.exec(text)?.groups?.name ?? text;
  const family = familyOfName(name);
  return { family, name: family === 'other' ? name.toLowerCase() : FAMILY_NAME[family] };
}

function typeOfName(name: string, place: TypeErrorPlace): KnownType | undefined {
  return /^\w+$/.test(name) ? knownType(place.declarations.typeAt(name, place.line)) : undefined;
}

/** Stands for the width in a conversion when no target says it: the student fills it in. */
const UNKNOWN_WIDTH = 'number_of_bits';

/** The width a conversion to the target needs: its number of bits, else `target'length`, else a name to replace. */
function widthText(assignment: ValueAssignment | undefined, place: TypeErrorPlace): string {
  if (assignment === undefined) return UNKNOWN_WIDTH;
  const bits = widthOf(assignment.target.text, place.line, place.declarations);
  return bits === undefined ? `${assignment.targetName}'length` : String(bits);
}

const RANGE_ENDS = /^(?<left>.+?)\s+(?:to|downto)\s+(?<right>.+)$/i;

/**
 * The lowest index of `vector`, for advice that picks one bit of it: as written when it
 * changes, `i` of `9 downto i`, and `v'low` when its range is not known, as 0 may be outside it.
 */
function lowIndex(vector: string, { range }: KnownType): string {
  const end = range?.direction === 'to' ? 'left' : 'right';
  const low = range?.[end] ?? RANGE_ENDS.exec(range?.text ?? '')?.groups?.[end] ?? `${vector}'low`;
  return String(low);
}

/** `5` in `bits` bits, `"00000101"`; undefined when it does not fit. */
function bitsOf(value: number, bits: number | undefined): string | undefined {
  if (bits === undefined || value < 0 || value >= 2 ** bits) return undefined;
  return value.toString(2).padStart(bits, '0');
}

/** A value and its target; without `isOnlyValue` when the statement is not finished. */
type AssignmentAtCaret = ValueAssignment & Partial<AssignedValue>;

/** The assigned value GHDL's caret is in: then its target, maybe on an earlier line, is what needs the type. */
function assignmentAround(place: TypeErrorPlace): AssignmentAtCaret | undefined {
  const assignment = assignedValueAt(place.lines, place.line, place.caret) ?? assignmentOn(place.text);
  const inValue = assignment !== undefined && assignment.value.start <= place.caret && place.caret < assignment.value.end;
  return inValue ? assignment : undefined;
}

/** That assignment, when its target is what needs a `wanted`: in `ABC <= (others => L);` one element of it does. */
function assignmentNeeding(wanted: Family, place: TypeErrorPlace): AssignmentAtCaret | undefined {
  const assignment = assignmentAround(place);
  const needed = assignment && typeOfValue(assignment.target.text, place)?.family;
  return needed === undefined || needed === wanted ? assignment : undefined;
}

/** That assignment, when `written`, maybe in parentheses, is all of its value: part of a longer one (`a & b`) may need another change. */
function assignmentOf(written: string, wanted: Family, place: TypeErrorPlace): AssignmentAtCaret | undefined {
  const assignment = assignmentNeeding(wanted, place);
  const value = withoutOuterParentheses(assignment?.value.text ?? '');
  return value.toLowerCase() === written.toLowerCase() ? assignment : undefined;
}

// ------------------------------------------------------------ the caret's token

interface PlacedToken {
  readonly text: string;
  readonly type: Token['type'];
  readonly start: number;
  readonly end: number;
}

function tokensOf(text: string): PlacedToken[] {
  const placed: PlacedToken[] = [];
  let start = 0;
  for (const { text: token, type } of tokenizeVhdlLine(text)) {
    if (type !== 'whitespace') placed.push({ text: token, type, start, end: start + token.length });
    start += token.length;
  }
  return placed;
}

function tokenAt(tokens: readonly PlacedToken[], index: number): number {
  return tokens.findIndex((token) => token.start <= index && index < token.end);
}

/** The `name(…)`, of that `name` if given, whose name or `(` GHDL's caret is on. */
function partAt(place: TypeErrorPlace, name?: string): NamedPart | undefined {
  return namedParts(place.text).find(
    (part) => part.name.start <= place.caret && place.caret <= part.inside.start && (name === undefined || part.name.text.toLowerCase() === name),
  );
}

function spanOf(token: { readonly start: number; readonly end: number }): Span {
  return { start: token.start, end: token.end };
}

// ------------------------------------------------------------ can't match

const CANT_MATCH =
  /^can't match (?:"(?<name>[^"]+)"|(?<part>slice|indexed name)|(?<literal>integer literal|character literal|string literal)(?: '.')?) with type (?<type>.+)$/;

/** A value GHDL points at, and its type: a name, a slice (`SW(2 downto 0)`) or one element (`SW(0)`). */
interface TypedValue {
  readonly text: string;
  readonly type: KnownType;
  /** The vector to pick a bit of, when the value is a vector: `SW` of a slice of it. */
  readonly vector: string;
}

function namedValue(name: string, place: TypeErrorPlace): TypedValue | undefined {
  const type = typeOfName(name, place);
  return type && { text: name, type, vector: name };
}

/** Whether a slice is one GHDL refuses whatever its type is: the other direction than its vector, or outside it. */
function isBrokenSlice({ name, inside }: NamedPart, { declarations, line }: TypeErrorPlace): boolean {
  const type = declarations.typeAt(name.text, line);
  const declared = type?.kind === 'vector' ? type.range : undefined;
  const slice = declarations.rangeOf(inside.text, line);
  if (declared === undefined || slice === undefined) return false;
  return slice.direction !== declared.direction || isOutside(slice, declared) === true;
}

/** The range of a slice, or of the vector an index picks: `mem(3)` has that of a word. */
function rangeOfPart({ name, inside }: NamedPart, { declarations, line }: TypeErrorPlace): KnownType['range'] {
  if (isRangeText(inside.text)) return declarations.rangeOf(inside.text, line);
  const array = declarations.typeAt(name.text, line);
  const element = array?.kind === 'vector' && array.element !== undefined ? declarations.typeOf(array.element, line) : undefined;
  return element?.kind === 'vector' ? element.range : undefined;
}

/** `SW(2 downto 0)`, `SW(0)`: a slice has its array's type, an index one element's. */
function partValue(part: NamedPart, place: TypeErrorPlace): TypedValue | undefined {
  const { whole, name, inside } = part;
  const type = typeOfValue(whole.text, place);
  if (type === undefined || !isFamily(type.family) || isBrokenSlice(part, place)) return undefined;
  const known = { family: type.family, name: FAMILY_NAME[type.family], range: rangeOfPart(part, place) };
  return { text: whole.text, type: known, vector: isRangeText(inside.text) ? name.text : whole.text };
}

/** A value written as one name, a slice or one element. */
function typedValue(text: string, place: TypeErrorPlace): TypedValue | undefined {
  const [part] = namedParts(text);
  if (part === undefined) return namedValue(text, place);
  return part.whole.text === text ? partValue(part, place) : undefined;
}

/** The standard family of a value's type; undefined for a literal or a type of the student's own. */
function typeFamilyOf(text: string, place: TypeErrorPlace): Family | undefined {
  const family = typeOfValue(text, place)?.family;
  return family !== undefined && isFamily(family) ? family : undefined;
}

/** `bit`, a single `from`, as a single `to`: `to_bit(L)`. As it is when they are the same. */
function singleBitAs(bit: string, from: Family | undefined, to: Family | undefined): string {
  const conversion = from && to && sameBitsConversion(from, to);
  return conversion?.(bit, UNKNOWN_WIDTH) ?? bit;
}

/** The lowest bit of a vector, as an example: `SW(0)`, also of `SW(2 downto 0)`. */
function lowestBit({ vector, type }: TypedValue): string {
  return `${vector}(${lowIndex(vector, type)})`;
}

/** What a vector's bits are: read from one of them, as a type of the student's own may be of `bit`, else from its family (`mem(3)(0)`). */
function bitFamilyOf(value: TypedValue, place: TypeErrorPlace): Family | undefined {
  return typeFamilyOf(`${value.vector}(0)`, place) ?? elementOf(value.type.family);
}

/** A single bit assigned to a vector: one bit of it, or every bit. */
function bitToVector(value: TypedValue, wanted: KnownType, place: TypeErrorPlace, { target, operator }: ValueAssignment): Advice {
  const targetValue = typedValue(target.text, place) ?? { text: target.text, type: wanted, vector: target.text };
  const bit = singleBitAs(value.text, value.type.family, bitFamilyOf(targetValue, place));
  const oneBit = `${lowestBit(targetValue)} ${operator} ${bit};`;
  return { headline: typeText.bitToVector(value.text, target.text, oneBit, `${target.text} ${operator} (others => ${bit});`) };
}

/** A one-bit value where a vector is needed, or the other way round. */
function bitWidthAdvice(value: TypedValue, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const { text, type: from } = value;
  const assignment = assignmentNeeding(wanted.family, place);
  if (ONE_BIT_FAMILIES.has(from.family) && VECTOR_FAMILIES.has(wanted.family)) {
    return assignment === undefined ? undefined : bitToVector(value, wanted, place, assignment);
  }
  if (VECTOR_FAMILIES.has(from.family) && ONE_BIT_FAMILIES.has(wanted.family)) {
    const bit = singleBitAs(lowestBit(value), bitFamilyOf(value, place), wanted.family);
    return { headline: typeText.vectorToBit(text, assignment?.target.text, bit) };
  }
  return undefined;
}

/** What an assigned name is converted to: the target's type, and its number of bits when known. */
interface ConversionTarget {
  readonly family: Family;
  readonly bits?: number;
}

/**
 * A number that cannot be negative, into a target whose bits are known: `to_unsigned`
 * of a plain `integer` stops the run at 0 ns, for its first value is -2147483648.
 */
function numberToVector(written: string, from: KnownType, { family, bits }: ConversionTarget): string | undefined {
  const low = boundsOf(from.range)?.low;
  const isNeverNegative = from.family === 'integer' && low !== undefined && low >= 0;
  return isNeverNegative && bits !== undefined ? callConversion('integer', family)?.(written, String(bits)) : undefined;
}

/** A vector of at most 31 bits into an `integer`: `to_integer` fails above 2147483647. */
function vectorToNumber(written: string, from: KnownType, { family }: ConversionTarget): string | undefined {
  const bits = lengthOf(from.range);
  const fits = family === 'integer' && VECTOR_FAMILIES.has(from.family) && bits !== undefined && bits <= INTEGER_BITS;
  return fits ? callConversion(from.family, family)?.(written, UNKNOWN_WIDTH) : undefined;
}

/**
 * A shorter `unsigned` or `signed` into a vector whose bits are known, made as long
 * first: `std_logic_vector(resize(count, 10))`. `resize` keeps its value.
 */
function widenedNumber(written: string, from: KnownType, { family, bits }: ConversionTarget, place: TypeErrorPlace): string | undefined {
  const isShorter = NUMERIC_FAMILIES.has(from.family) && bits !== undefined && (lengthOf(from.range) ?? bits) < bits;
  const widened = isShorter ? widenedCalculation({ ...place, value: written }, bits) : undefined;
  // Every `unsigned` fits in a longer `signed`; a negative `signed` fits in no `unsigned`.
  const isUnsignedToSigned = from.family === 'unsigned' && family === 'signed';
  const conversion = isUnsignedToSigned ? callConversion(from.family, family) : sameBitsConversion(from.family, family);
  return widened && conversion?.(widened, UNKNOWN_WIDTH);
}

/** Between `unsigned` and `signed`: the bits stay, but may be another number, which the advice says. */
function readOtherwise(written: string, from: Family, to: Family): string | undefined {
  return NUMERIC_FAMILIES.has(from) && NUMERIC_FAMILIES.has(to) ? callConversion(from, to)?.(written, UNKNOWN_WIDTH) : undefined;
}

/** A value that has to become a `to`. */
interface WantedConversion {
  readonly value: TypedValue;
  /** What the conversion replaces: the value itself, or the cast around it that VHDL does not allow. */
  readonly written: string;
  readonly to: Family;
}

/** A Quick Fix for one value, the conversion it writes, and the bits it widens the value to. */
interface ValueFix {
  readonly fix: QuickFix;
  readonly conversion: string;
  readonly widenedTo?: number;
  /** Set when the conversion is also made as long as the target. */
  readonly fitted?: FittedVector;
  /** The same bits may now be another number. */
  readonly isOtherNumber?: boolean;
}

/** The vectors that are only bits, not numbers. */
const LOGIC_VECTOR_FAMILIES: ReadonlySet<Family> = new Set(['logicVector', 'bitVector']);

/**
 * Whether the next run is certain to assign the value, and so to stop when it has other
 * bits than its target. The conversion is then offered on its own, and the next advice is
 * about the bits (vectorFit.ts): the student meets one thing at a time. In a process, or
 * as one of several values, it may run for long without a word about the bits.
 */
function isAssignedAtStart({ isOnlyValue }: AssignmentAtCaret, { declarations, line }: TypeErrorPlace): boolean {
  return isOnlyValue === true && !declarations.isSequential(line);
}

/** A conversion to a `to` as the Quick Fix writes it: made as long as the target too, unless the next run is about that. */
function writtenConversion(conversion: string, to: Family, assignment: AssignmentAtCaret, place: TypeErrorPlace): ValueFix | undefined {
  const bits = bitsOfValue(conversion, place);
  const targetBits = bitsOfValue(assignment.target.text, place);
  const fits = bits === undefined || targetBits === undefined || bits === targetBits;
  if (fits || isAssignedAtStart(assignment, place)) {
    const fix = retypeFix({ text: conversion, wanted: to }, assignment, place);
    return fix && { fix, conversion };
  }
  const fitted = fitVector({ text: conversion, wanted: to }, assignment, place);
  return fitted && { fix: fitted.fix, conversion: fitted.text, fitted };
}

/** The Quick Fix for one value, when it is the whole assigned value. */
function valueFix({ value, written, to }: WantedConversion, place: TypeErrorPlace): ValueFix | undefined {
  const assignment = assignmentOf(written, to, place);
  if (assignment === undefined) return undefined;
  const { text, type: from } = value;
  const target = { family: to, bits: widthOf(assignment.target.text, place.line, place.declarations) };
  const widened = widenedNumber(text, from, target, place);
  const otherNumber = widened === undefined ? readOtherwise(text, from.family, to) : undefined;
  const conversion =
    widened ??
    otherNumber ??
    sameBitsConversion(from.family, to)?.(text, UNKNOWN_WIDTH) ??
    numberToVector(text, from, target) ??
    vectorToNumber(text, from, target);
  const fixed = conversion === undefined ? undefined : writtenConversion(conversion, to, assignment, place);
  return fixed && { ...fixed, ...(widened && { widenedTo: target.bits }), ...(otherNumber && { isOtherNumber: true }) };
}

/** What the student has to know about the bits of a converted value: their number, and what they mean now. */
function conversionNotes(conversion: string, fixed: ValueFix | undefined, assignment: ValueAssignment | undefined, place: TypeErrorPlace): string[] {
  return [
    ...(fixed?.fitted && assignment ? [rangeText.fittedToo(fixed.fitted, assignment.target.text)] : otherBitsNotes(fixed?.conversion ?? conversion, assignment, place)),
    ...(fixed?.isOtherNumber ? [typeText.sameBitsOtherNumber()] : []),
  ];
}

/** The headline that shows the Quick Fix's conversion of a value, else `conversion`. */
function conversionText(types: ConversionTypes, target: string | undefined, conversion: string, fixed: ValueFix | undefined): string {
  const { value, valueType, targetType } = types;
  if (fixed?.widenedTo === undefined || target === undefined) {
    return typeText.convert(value, valueType, target, targetType, conversion);
  }
  return typeText.convertWidened({ ...types, conversion: fixed.conversion, widenedTo: { target, bits: fixed.widenedTo } });
}

/** A value of one type where another is needed: the conversion to write, and its Quick Fix. */
function valueAdvice(value: TypedValue, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const { text, type: from } = value;
  if (from.family === wanted.family) return undefined;
  const assignment = assignmentNeeding(wanted.family, place);
  const target = assignment?.target.text;
  const targetType = typeOfName(assignment?.targetName ?? '', place);
  const shown = targetType?.family === wanted.family ? targetType : wanted;
  const width = bitWidthAdvice(value, shown, place);
  if (width !== undefined) return width;
  const conversion = conversionBetween(from.family, wanted.family)?.(text, widthText(assignment, place));
  if (conversion === undefined) return { headline: typeText.noConversion(text, from.name, target, shown.name) };
  const fixed = valueFix({ value, written: text, to: wanted.family }, place);
  const types = { value: text, valueType: from.name, targetType: shown.name };
  const notes = conversionNotes(conversion, fixed, assignmentOf(text, wanted.family, place), place);
  const headline = withNotes(conversionText(types, target, fixed?.conversion ?? conversion, fixed), notes);
  return { headline, ...(fixed && { fix: fixed.fix }) };
}

/** What GHDL calls a `name(…)`, by what is in its parentheses. */
function kindOfPart(part: NamedPart): string {
  return isRangeText(part.inside.text) ? 'slice' : 'indexed name';
}

/** The slice or indexed name (`kind`) GHDL's column is in: it points at the `(`. `SW(tiny)`, with a subtype, only looks like an index. */
function partAdvice(kind: string, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const part = partAt(place);
  const value = part && kindOfPart(part) === kind ? partValue(part, place) : undefined;
  const advice = value && valueAdvice(value, wanted, place);
  return part && advice && { ...advice, span: spanOf(part.whole) };
}

function integerLiteralAdvice(literal: string, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const assignment = assignmentAround(place);
  if (ONE_BIT_FAMILIES.has(wanted.family)) {
    return { headline: /^[01]$/.test(literal) ? typeText.bitInQuotes(literal) : typeText.notABit(literal, assignment?.target.text) };
  }
  const conversion = conversionBetween('integer', wanted.family);
  if (conversion === undefined) return undefined;
  const bits = assignment && widthOf(assignment.target.text, place.line, place.declarations);
  const width = widthText(assignment, place);
  const written = bitsOf(Number(literal), bits);
  const targetType = typeOfName(assignment?.targetName ?? '', place);
  return { headline: typeText.numberToVector(targetType?.name ?? wanted.name, written, conversion(literal, width)) };
}

function characterLiteralAdvice(literal: string, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const assignment = assignmentAround(place);
  if (!VECTOR_FAMILIES.has(wanted.family) || assignment === undefined) return undefined;
  const bits = widthOf(assignment.target.text, place.line, place.declarations);
  const bit = literal.slice(1, -1);
  const written = !bits || !/^[01]$/.test(bit) ? undefined : `${'0'.repeat(bits - 1)}${bit}`;
  return { headline: typeText.characterToVector(literal, assignment.target.text, bits, written) };
}

function stringLiteralAdvice(literal: string, wanted: KnownType): Advice | undefined {
  if (!ONE_BIT_FAMILIES.has(wanted.family)) return undefined;
  const validBit = wanted.family === 'bit' ? /^"([01])"$/ : /^"([01UXZWLH-])"$/;
  const single = validBit.exec(literal)?.[1];
  return { headline: typeText.stringToBit(literal, single) };
}

const cantMatch: TypeRule = (place) => {
  const found = CANT_MATCH.exec(place.message)?.groups;
  if (found === undefined) return undefined;
  const wanted = ghdlType(found.type);
  if (found.part !== undefined) return partAdvice(found.part, wanted, place);
  if (found.name !== undefined) {
    const value = namedValue(found.name, place);
    return value && valueAdvice(value, wanted, place);
  }
  const tokens = tokensOf(place.text);
  const literal = tokens[tokenAt(tokens, place.caret)]?.text;
  if (literal === undefined) return undefined;
  if (found.literal === 'integer literal') return integerLiteralAdvice(literal, wanted, place);
  if (found.literal === 'character literal') return characterLiteralAdvice(literal, wanted, place);
  return stringLiteralAdvice(literal, wanted);
};

// ------------------------------------------------------------ operators

/** GHDL's words when no operator takes the two sides, or (with numeric_std) more than one might. */
const NO_OPERATOR = /^(?:no function declarations for operator "(?<operator>[^"]+)"|operator "(?<overloaded>[^"]+)" is overloaded)$/;
const OPERAND_TYPES: ReadonlySet<Token['type']> = new Set(['identifier', 'type', 'number', 'string']);

/** A name or a literal, the whole operand: not `resize` in `resize(u, 8)`, nor `srl` in `a srl - b`. */
function isOperand(token: PlacedToken | undefined, next: PlacedToken | undefined): token is PlacedToken {
  return token !== undefined && OPERAND_TYPES.has(token.type) && !isReservedWord(token.text) && !next?.text.startsWith('(');
}

/** The operator at GHDL's caret and the single tokens either side of it: `sw + 1`. */
function operandsAt(place: TypeErrorPlace): { readonly left: PlacedToken; readonly right: PlacedToken } | undefined {
  const tokens = tokensOf(place.text);
  const at = tokenAt(tokens, place.caret);
  const left = tokens[at - 1];
  const right = tokens[at + 1];
  return isOperand(left, tokens[at]) && isOperand(right, tokens[at + 2]) ? { left, right } : undefined;
}

/** A vector of bits as an `unsigned`, to calculate or compare with; any other value as it is. */
function asUnsigned(value: string, family: Family): string {
  const conversion = LOGIC_VECTOR_FAMILIES.has(family) ? sameBitsConversion(family, 'unsigned') : undefined;
  return conversion?.(value, UNKNOWN_WIDTH) ?? value;
}

/** A calculation with a vector where the whole value is not understood: in a condition, say. */
function vectorArithmetic(operator: string, place: TypeErrorPlace): Advice | undefined {
  const operands = operandsAt(place);
  if (operands === undefined) return undefined;
  const { left, right } = operands;
  const familyOf = (token: PlacedToken) => typeOfName(token.text, place)?.family ?? 'other';
  const vector = [left, right].find((token) => LOGIC_VECTOR_FAMILIES.has(familyOf(token)));
  // An `unsigned` does not calculate with a `signed`.
  if (vector === undefined || familyOf(left) === 'signed' || familyOf(right) === 'signed') return undefined;
  // Every vector operand: `unsigned(a) + b` with `b` a vector still has no `+`.
  const expression = `${asUnsigned(left.text, familyOf(left))} ${operator} ${asUnsigned(right.text, familyOf(right))}`;
  const targetFamily = typeOfName(assignmentAround(place)?.targetName ?? '', place)?.family;
  const rewritten = targetFamily === 'unsigned' ? expression : `std_logic_vector(${expression})`;
  const type = typeOfName(vector.text, place)?.name ?? FAMILY_NAME.logicVector;
  const headline = typeText.vectorArithmetic({ name: vector.text, type, operator, numeric: 'unsigned', rewritten });
  return { headline, span: { start: left.start, end: right.end } };
}

/** An assigned value with an operator in it, and the type its target needs. */
interface AssignedOperation {
  readonly assignment: ValueAssignment;
  readonly wanted: Family;
  readonly source: RewriteSource;
}

/** The value GHDL's caret is in, when all of it is on this line and its target has a standard type. */
function assignedOperation(place: TypeErrorPlace): AssignedOperation | undefined {
  const assignment = assignmentAround(place);
  if (assignment === undefined || !assignment.isComplete) return undefined;
  const wanted = typeOfValue(assignment.target.text, place)?.family;
  if (wanted === undefined || !isFamily(wanted)) return undefined;
  const { line, declarations } = place;
  const bits = widthOf(assignment.target.text, line, declarations);
  const value = assignment.value.text;
  return { assignment, wanted, source: { line, declarations, value, width: widthText(assignment, place), bits } };
}

/** `headline`, under the whole value, with the Quick Fix when the rewrite is safe. */
function rewriteAdvice(headline: string, rewrite: Rewrite, { assignment, wanted }: AssignedOperation, place: TypeErrorPlace): Advice {
  const fix = rewrite.isSafe ? rewriteFix({ text: rewrite.text, wanted }, assignment, place) : undefined;
  return { headline: withNotes(headline, rewriteNotes(rewrite, assignment, place)), span: spanOf(assignment.value), ...(fix && { fix }) };
}

/** What the rewritten value still needs: a number numeric_std takes as it is, the target's number of bits. */
function rewriteNotes(rewrite: Rewrite, assignment: ValueAssignment, place: TypeErrorPlace): string[] {
  return [
    ...(rewrite.riskyNumber === undefined ? [] : [riskyNumberNote(rewrite.riskyNumber)]),
    ...otherBitsNotes(rewrite.text, assignment, place),
  ];
}

/** Says that the converted value has another number of bits than the target, when both are known. */
function otherBitsNotes(converted: string, assignment: ValueAssignment | undefined, place: TypeErrorPlace): string[] {
  const bits = typeOfValue(converted, place)?.bits;
  const target = assignment?.target.text;
  const targetBits = target === undefined ? undefined : widthOf(target, place.line, place.declarations);
  if (target === undefined || bits === undefined || targetBits === undefined || bits === targetBits) return [];
  return [typeText.otherBits(bits, target, targetBits)];
}

function withNotes(headline: string, notes: readonly string[]): string {
  return [headline, ...notes].join(' ');
}

function riskyNumberNote(risky: RiskyNumber): string {
  return risky.kind === 'negative' ? typeText.negativeNextToUnsigned(risky.number) : typeText.numberCut(risky.number, risky.vector, risky.bits);
}

/**
 * `leds <= bv ror 1;`: `bv` has a `ror`, but its result is a `bit_vector`. `leds <=
 * sw and bv;`: no `and` takes both. GHDL names the operator for either mistake,
 * and the outermost one when there are several.
 */
function mismatchedOperation(operation: AssignedOperation, place: TypeErrorPlace): Advice | undefined {
  const { assignment, wanted, source } = operation;
  const rewrite = convertWhole(source, wanted) ?? convertOperands(source, wanted);
  if (rewrite === undefined) return undefined;
  const { text, family } = rewrite.parts[0];
  const types = { value: text, valueType: FAMILY_NAME[family], targetType: FAMILY_NAME[wanted] };
  return rewriteAdvice(conversionHeadline(types, assignment.target.text, rewrite), rewrite, operation, place);
}

/** A value and its target's types, for a headline that converts the one to the other. */
interface ConversionTypes {
  readonly value: string;
  readonly valueType: string;
  readonly targetType: string;
}

/** Shows the conversion, and says when it also widens the value to the target's bits. */
function conversionHeadline(types: ConversionTypes, target: string, rewrite: Rewrite): string {
  const { text: conversion, widenedTo } = rewrite;
  if (widenedTo !== undefined) return typeText.convertWidened({ ...types, conversion, widenedTo: { target, bits: widenedTo } });
  const { value, valueType, targetType } = types;
  return typeText.convert(value, valueType, target, targetType, rewrite.parts[0].conversion);
}

/** `leds <= sw + 1;`: a vector has to become a number first. */
function assignedArithmetic(operator: string, operation: AssignedOperation, place: TypeErrorPlace): Advice | undefined {
  const rewrite = convertArithmetic(operation.source, operation.wanted);
  if (rewrite === undefined) return undefined;
  return rewriteAdvice(arithmeticHeadline(operator, rewrite, operation), rewrite, operation, place);
}

/**
 * Names the vector of bits, which has no `operator`; an `unsigned` next to it has one.
 * Without one, the numbers are of two types that no `operator` takes together.
 */
function arithmeticHeadline(operator: string, rewrite: NumericRewrite, { wanted, assignment }: AssignedOperation): string {
  const { numeric, text: rewritten, parts, widenedTo } = rewrite;
  const target = assignment.target.text;
  const bits = parts.find((part) => LOGIC_VECTOR_FAMILIES.has(part.family));
  if (bits === undefined) {
    const numbers = parts.map(({ text, family }) => ({ name: text, type: FAMILY_NAME[family] }));
    return typeText.mixedNumbers({ numbers, operator, target, rewritten });
  }
  const widened = widenedTo === undefined ? {} : { widenedTo: { target, bits: widenedTo } };
  const calculation = { name: bits.text, type: FAMILY_NAME[bits.family], operator, numeric, rewritten, ...widened };
  return wanted === 'integer' ? typeText.integerArithmetic(calculation, target) : typeText.vectorArithmetic(calculation);
}

/** `leds <= "0001" rol sw;`: the number of places has to be an `integer`. */
function shiftCount(operation: AssignedOperation, place: TypeErrorPlace): Advice | undefined {
  const rewrite = convertShiftCounts(operation.source, operation.wanted);
  if (rewrite === undefined) return undefined;
  const { text, family, conversion } = rewrite.parts[0];
  return rewriteAdvice(typeText.shiftCount(text, FAMILY_NAME[family], rewrite.operator, conversion), rewrite, operation, place);
}

/** The advice on a whole assigned value: the only place that shows which type the operator's result has to have. */
function assignedOperationAdvice(operator: string, place: TypeErrorPlace): Advice | undefined {
  const operation = assignedOperation(place);
  if (operation === undefined) return undefined;
  const shift = shiftCount(operation, place);
  if (shift !== undefined) return shift;
  const hasType = typeOfValue(operation.source.value, place) !== undefined;
  return ARITHMETIC_OPERATORS.has(operator) && !hasType ? assignedArithmetic(operator, operation, place) : mismatchedOperation(operation, place);
}

/** `led <= (a = b);`: a condition where a `std_logic` is needed. */
function conditionAsBit(operator: string, place: TypeErrorPlace): Advice | undefined {
  const assignment = assignmentAround(place);
  const operands = operandsAt(place);
  const target = typeOfName(assignment?.targetName ?? '', place);
  if (assignment === undefined || operands === undefined || target?.family !== 'logic') return undefined;
  const condition = `${operands.left.text} ${operator} ${operands.right.text}`;
  const statement = `${assignment.target.text} ${assignment.operator} '1' when ${condition} else '0';`;
  return { headline: typeText.conditionAsBit(condition, target.name, statement), span: { start: operands.left.start, end: operands.right.end } };
}

/** `sw = 5`: a vector compared with a number. */
function vectorWithNumber(operator: string, place: TypeErrorPlace): Advice | undefined {
  const operands = operandsAt(place);
  if (operands === undefined) return undefined;
  const [vector, number] = operands.left.type === 'number' ? [operands.right, operands.left] : [operands.left, operands.right];
  const type = typeOfName(vector.text, place);
  if (number.type !== 'number' || type === undefined || !VECTOR_FAMILIES.has(type.family)) return undefined;
  // The operands stay where the student wrote them: `5 < sw` is not `sw < 5`.
  const inOrder = (vectorText: string, numberText: string) =>
    vector === operands.left ? `${vectorText} ${operator} ${numberText}` : `${numberText} ${operator} ${vectorText}`;
  const asNumber = inOrder(asUnsigned(vector.text, type.family), number.text);
  const bits = bitsOf(Number(number.text), lengthOf(type.range));
  const asBits = bits === undefined ? undefined : inOrder(vector.text, `"${bits}"`);
  const span = { start: Math.min(vector.start, number.start), end: Math.max(vector.end, number.end) };
  return { headline: typeText.compareVectorWithNumber(vector.text, type.name, asNumber, asBits), span };
}

/** The advice that shows another way to write an operation, when neither side can be converted. */
function rewrittenOperation(operator: string, place: TypeErrorPlace): Advice | undefined {
  if (ARITHMETIC_OPERATORS.has(operator)) return vectorArithmetic(operator, place);
  return RELATIONAL_OPERATORS.has(operator) ? vectorWithNumber(operator, place) : undefined;
}

/** An operator outside an assigned value, or in one whose target does not say which type it needs. */
function operandAdvice(operator: string, place: TypeErrorPlace): Advice | undefined {
  const condition = RELATIONAL_OPERATORS.has(operator) ? conditionAsBit(operator, place) : undefined;
  if (condition !== undefined) return condition;
  const sides = adviseMismatchedSides(place);
  return sides?.fix === undefined ? (rewrittenOperation(operator, place) ?? sides) : sides;
}

const noOperator: TypeRule = (place) => {
  const found = NO_OPERATOR.exec(place.message)?.groups;
  const operator = found?.operator ?? found?.overloaded;
  if (operator === undefined) return undefined;
  return assignedOperationAdvice(operator, place) ?? operandAdvice(operator, place);
};

// ------------------------------------------------------------ calls and casts

const NO_OVERLOAD = /^no overloaded function found matching "(?<fn>\w+)"$/;
const CLOSELY_RELATED = 'conversion allowed only between closely related types';

/** The call or cast at GHDL's caret, with its one argument's type. */
function callAt(place: TypeErrorPlace, name?: string): { readonly name: string; readonly argument: string; readonly whole: string; readonly span: Span } | undefined {
  const part = partAt(place, name);
  return part && { name: part.name.text, argument: part.inside.text, whole: part.whole.text, span: spanOf(part.whole) };
}

const TO_INTEGER = 'to_integer';

const noOverload: TypeRule = (place) => {
  const fn = NO_OVERLOAD.exec(place.message)?.groups?.fn.toLowerCase();
  const call = fn === TO_INTEGER ? callAt(place, TO_INTEGER) : undefined;
  const type = call && typeOfName(call.argument, place);
  if (call === undefined || type === undefined || !LOGIC_VECTOR_FAMILIES.has(type.family)) return undefined;
  return { headline: typeText.needsNumericType(call.name, call.argument, type.name, `${call.name}(${asUnsigned(call.argument, type.family)})`), span: call.span };
};

const castNotAllowed: TypeRule = (place) => {
  const call = place.message === CLOSELY_RELATED ? callAt(place) : undefined;
  const value = call && typedValue(call.argument, place);
  if (call === undefined || value === undefined) return undefined;
  const castFamily = familyOfName(call.name);
  const assignment = assignmentAround(place);
  const conversion = conversionBetween(value.type.family, castFamily)?.(call.argument, widthText(assignment, place));
  if (conversion === undefined) return undefined;
  const isTargetsType = assignment !== undefined && typeFamilyOf(assignment.target.text, place) === castFamily;
  const fixed = isTargetsType ? valueFix({ value, written: call.whole, to: castFamily }, place) : undefined;
  const shown = fixed?.conversion ?? conversion;
  const headline = withNotes(typeText.castNotAllowed(value.type.name, call.name, shown), conversionNotes(shown, fixed, assignmentOf(call.whole, castFamily, place), place));
  return { headline, span: call.span, ...(fixed && { fix: fixed.fix }) };
};

const WRONG_CONVERSION = /^(?:cannot match function "\w+" with actuals|can't match function call with type .+)$/;
/** std_logic_1164's functions between `std_logic` and `bit`, lower case. */
const SINGLE_BIT_CONVERSIONS: ReadonlySet<string> = new Set(['to_bit', 'to_stdulogic']);

function isBitConversion(name: string): boolean {
  const lower = name.toLowerCase();
  return BIT_VECTOR_CONVERSIONS.has(lower) || SINGLE_BIT_CONVERSIONS.has(lower);
}

/** `ABC <= to_bit(SW);`: a conversion of the right kind, but for one bit, or the other way round. */
const wrongConversion: TypeRule = (place) => {
  const call = WRONG_CONVERSION.test(place.message) ? callAt(place) : undefined;
  const value = call && isBitConversion(call.name) ? typedValue(call.argument, place) : undefined;
  const assignment = assignmentAround(place);
  const to = assignment && typeFamilyOf(assignment.target.text, place);
  if (call === undefined || value === undefined || to === undefined) return undefined;
  const fixed = valueFix({ value, written: call.whole, to }, place);
  if (fixed === undefined) return undefined;
  const headline = typeText.wrongConversion({ fn: call.name, value: value.text, valueType: value.type.name, targetType: FAMILY_NAME[to], conversion: fixed.conversion });
  const notes = conversionNotes(fixed.conversion, fixed, assignment, place);
  return { headline: withNotes(headline, notes), span: call.span, fix: fixed.fix };
};

// ------------------------------------------------------------ conditions and assignments

const NOT_BOOLEAN = /^cannot convert expression to boolean/;
const CONDITION = /\b(?:if|elsif|while|when|until)\s+(?<condition>.+?)\s*(?:\bthen\b|\bloop\b|\belse\b|;|$)/i;

const notACondition: TypeRule = (place) => {
  if (!NOT_BOOLEAN.test(place.message)) return undefined;
  const condition = CONDITION.exec(codeShape(place.text))?.groups?.condition;
  const type = condition === undefined ? undefined : typeOfName(condition, place);
  if (condition === undefined || type === undefined) return undefined;
  const bits = lengthOf(type.range);
  const start = place.text.indexOf(condition);
  const advice = (comparison: string, oneBit?: string): Advice => ({
    headline: typeText.notACondition(condition, type.name, comparison, oneBit),
    ...(start >= 0 && { span: { start, end: start + condition.length } }),
  });
  if (type.family === 'integer') return advice(`if ${condition} /= 0 then`);
  if (!VECTOR_FAMILIES.has(type.family)) return undefined;
  const zeros = bits === undefined ? `(others => '0')` : `"${'0'.repeat(bits)}"`;
  return advice(`if ${condition} /= ${zeros} then`, `if ${condition}(${lowIndex(condition, type)}) = '1' then`);
};

const VARIABLE_TARGET = /^target \(variable "(?<name>\w+)"\) is not a signal$/;
const SIGNAL_TARGET = /^signal "(?<name>\w+)" is not a variable to be assigned$/;
const COLON_EQUALS_OUTSIDE_PROCESS = /^':=' not allowed in concurrent statement/;

const wrongAssignment: TypeRule = (place) => {
  const variable = VARIABLE_TARGET.exec(place.message)?.groups?.name;
  if (variable !== undefined) return { headline: typeText.variableWithArrow(variable) };
  const signal = SIGNAL_TARGET.exec(place.message)?.groups?.name;
  if (signal !== undefined) return { headline: typeText.signalWithColon(signal) };
  const target = COLON_EQUALS_OUTSIDE_PROCESS.test(place.message) ? assignmentOn(place.text)?.targetName : undefined;
  return target === undefined ? undefined : { headline: typeText.signalWithColon(target) };
};

// ------------------------------------------------------------ port maps

const PORT_CONSTRAINTS = "actual constraints don't match formal ones";
const INSTANCE = /\b\w+\s*:\s*(?:entity\s+\w+\.)?(?<entity>\w+)(?:\s*\(\w+\))?\s*(?:generic|port)\s+map\b/i;
/** Instances whose `port map` spreads over more lines than this are not looked up. */
const MAX_INSTANCE_LINES = 20;

function instanceEntity(place: TypeErrorPlace): string | undefined {
  for (let line = place.line; line >= Math.max(1, place.line - MAX_INSTANCE_LINES); line--) {
    const entity = INSTANCE.exec(codeShape(place.lines[line - 1]))?.groups?.entity;
    if (entity !== undefined) return entity;
  }
  return undefined;
}

const portWidth: TypeRule = (place) => {
  if (place.message !== PORT_CONSTRAINTS) return undefined;
  const formal = /(?<formal>\w+)\s*=>\s*$/.exec(place.text.slice(0, place.caret))?.groups?.formal;
  const actual = /^\w+/.exec(place.text.slice(place.caret))?.[0];
  const entity = instanceEntity(place);
  if (formal === undefined || actual === undefined || entity === undefined) return undefined;
  const portBits = place.ports(entity, formal)?.bits;
  const actualBits = widthOf(actual, place.line, place.declarations);
  if (portBits === undefined || actualBits === undefined || portBits === actualBits) return undefined;
  const slice = actualBits > portBits ? lowestBits(actual, portBits, place) : undefined;
  return { headline: typeText.portWidth(actual, actualBits, formal, entity, portBits, slice) };
};

// ------------------------------------------------------------ public

const RULES: readonly TypeRule[] = [cantMatch, noOperator, noOverload, castNotAllowed, wrongConversion, notACondition, wrongAssignment, portWidth];

export function adviseTypeError(place: TypeErrorPlace): Advice | undefined {
  for (const rule of RULES) {
    const advice = rule(place);
    if (advice !== undefined) return advice;
  }
  return undefined;
}
