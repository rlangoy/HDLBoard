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

import type { Advice, QuickFix, Span } from './diagnosticAdvice';
import { typeText } from './diagnosticText';
import type { CheckedFile } from './rangeAdvice';
import { canBe, isFamily, mayHaveSameBits, typeOfValue } from './operationTypes';
import {
  callConversion,
  conversionBetween,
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
import { lacksUseClause, mayUseName } from './useClauseFix';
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
import { boundsOf, lengthOf, type PortMode } from './vhdlDeclarations';
import { assignmentOn, codeShape, namedParts, widthOf, withoutOuterParentheses, type Assignment } from './vhdlExpression';
import { tokenizeVhdlLine, type Token } from './vhdlHighlight';
import { ARITHMETIC_OPERATORS } from './vhdlOperations';
import { packageDeclaring, type VhdlPackage } from './vhdlPackages';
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
function widthText(assignment: Assignment | undefined, place: TypeErrorPlace): string {
  if (assignment === undefined) return UNKNOWN_WIDTH;
  const bits = widthOf(assignment.target.text, place.line, place.declarations);
  return bits === undefined ? `${assignment.targetName}'length` : String(bits);
}

/** The lowest index of a vector, for advice that picks one bit of it. */
function lowIndex(type: KnownType): number {
  return boundsOf(type.range)?.low ?? 0;
}

/** `5` in `bits` bits, `"00000101"`; undefined when it does not fit. */
function bitsOf(value: number, bits: number | undefined): string | undefined {
  if (bits === undefined || value < 0 || value >= 2 ** bits) return undefined;
  return value.toString(2).padStart(bits, '0');
}

/** The assignment on the line, when GHDL's caret is in its value: then its target is what needs the type. */
function assignmentAround(place: TypeErrorPlace): Assignment | undefined {
  const assignment = assignmentOn(place.text);
  const inValue = assignment !== undefined && assignment.value.start <= place.caret && place.caret < assignment.value.end;
  return inValue ? assignment : undefined;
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

function spanOf(token: { readonly start: number; readonly end: number }): Span {
  return { start: token.start, end: token.end };
}

// ------------------------------------------------------------ can't match

const CANT_MATCH =
  /^can't match (?:"(?<name>[^"]+)"|(?<literal>integer literal|character literal|string literal)(?: '.')?) with type (?<type>.+)$/;

/** A single bit assigned to a vector: one bit of it, or every bit. */
function bitToVector(value: string, wanted: KnownType, assignment: Assignment): Advice {
  const { target, operator } = assignment;
  const oneBit = `${target.text}(${lowIndex(wanted)}) ${operator} ${value};`;
  return { headline: typeText.bitToVector(value, target.text, oneBit, `${target.text} ${operator} (others => ${value});`) };
}

/** A one-bit value where a vector is needed, or the other way round. */
function bitWidthAdvice(value: string, from: KnownType, wanted: KnownType, assignment: Assignment | undefined): Advice | undefined {
  if (ONE_BIT_FAMILIES.has(from.family) && VECTOR_FAMILIES.has(wanted.family)) {
    return assignment === undefined ? undefined : bitToVector(value, wanted, assignment);
  }
  if (VECTOR_FAMILIES.has(from.family) && ONE_BIT_FAMILIES.has(wanted.family)) {
    return { headline: typeText.vectorToBit(value, assignment?.target.text, `${value}(${lowIndex(from)})`) };
  }
  return undefined;
}

/** The library functions `value` calls, each with its package. */
function libraryCallsIn(value: string): { readonly pkg: VhdlPackage; readonly name: string }[] {
  return namedParts(value).flatMap(({ name }) => {
    const pkg = packageDeclaring(name.text);
    return pkg === undefined ? [] : [{ pkg, name: name.text }];
  });
}

/**
 * The Quick Fix that writes `rewritten` as the assigned value, with the `use` clause
 * it needs. Only when all of the old value is on this line, and the new one has
 * the type `wanted`, has no other number of bits than the target when both are
 * known, and calls no function the file's `use` clauses rule out.
 */
function rewriteFix(rewritten: string, wanted: Family, assignment: Assignment, place: TypeErrorPlace): QuickFix | undefined {
  const { target, value, isComplete } = assignment;
  const { lines, line, declarations } = place;
  const type = typeOfValue(rewritten, place);
  const fitsTarget = canBe(type, wanted) && mayHaveSameBits(type?.bits, widthOf(target.text, line, declarations));
  const calls = libraryCallsIn(rewritten);
  if (!isComplete || !fitsTarget || !calls.every((call) => mayUseName(lines, line, call))) return undefined;
  const pkg = calls.find((call) => lacksUseClause(lines, line, call.pkg))?.pkg;
  return { kind: 'convertValue', written: value.text, start: value.start, conversion: rewritten, ...(pkg && { pkg }) };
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
  return widened && sameBitsConversion(from.family, family)?.(widened, UNKNOWN_WIDTH);
}

/** A Quick Fix for a name, and the bits it was widened to. */
interface NameFix {
  readonly fix: QuickFix;
  readonly widenedTo?: number;
}

/**
 * The Quick Fix for one name, when it is the whole assigned value, maybe in
 * parentheses: part of a longer one (`a & b`) may need another change.
 */
function nameFix(name: string, from: KnownType, to: Family, place: TypeErrorPlace): NameFix | undefined {
  const assignment = assignmentAround(place);
  if (assignment === undefined) return undefined;
  const written = withoutOuterParentheses(assignment.value.text);
  if (written.toLowerCase() !== name.toLowerCase()) return undefined;
  const target = { family: to, bits: widthOf(assignment.target.text, place.line, place.declarations) };
  const widened = widenedNumber(written, from, target, place);
  const conversion =
    widened ??
    sameBitsConversion(from.family, to)?.(written, UNKNOWN_WIDTH) ??
    numberToVector(written, from, target) ??
    vectorToNumber(written, from, target);
  const fix = conversion === undefined ? undefined : rewriteFix(conversion, to, assignment, place);
  return fix && { fix, ...(widened && { widenedTo: target.bits }) };
}

/** The headline that shows the Quick Fix's conversion of a name, else `conversion`. */
function nameHeadline(types: ConversionTypes, target: string | undefined, conversion: string, named: NameFix | undefined): string {
  const { value, valueType, targetType } = types;
  const { fix, widenedTo } = named ?? {};
  if (fix?.kind !== 'convertValue' || widenedTo === undefined || target === undefined) {
    return typeText.convert(value, valueType, target, targetType, conversion);
  }
  return typeText.convertWidened({ ...types, conversion: fix.conversion, widenedTo: { target, bits: widenedTo } });
}

function nameAdvice(name: string, wanted: KnownType, place: TypeErrorPlace): Advice | undefined {
  const from = typeOfName(name, place);
  if (from === undefined || from.family === wanted.family) return undefined;
  const assignment = assignmentAround(place);
  const target = assignment?.target.text;
  const targetType = typeOfName(assignment?.targetName ?? '', place);
  const shown = targetType?.family === wanted.family ? targetType : wanted;
  const width = bitWidthAdvice(name, from, shown, assignment);
  if (width !== undefined) return width;
  const conversion = conversionBetween(from.family, wanted.family);
  const widthArgument = widthText(assignment, place);
  if (conversion === undefined) return { headline: typeText.noConversion(name, from.name, target, shown.name) };
  const named = nameFix(name, from, wanted.family, place);
  const types = { value: name, valueType: from.name, targetType: shown.name };
  return { headline: nameHeadline(types, target, conversion(name, widthArgument), named), ...(named && { fix: named.fix }) };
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
  const written = bits === undefined || !/^[01]$/.test(bit) ? undefined : `${'0'.repeat(bits - 1)}${bit}`;
  return { headline: typeText.characterToVector(literal, assignment.target.text, bits, written) };
}

function stringLiteralAdvice(literal: string, wanted: KnownType): Advice | undefined {
  if (!ONE_BIT_FAMILIES.has(wanted.family)) return undefined;
  const single = /^"(?<bit>.)"$/.exec(literal)?.groups?.bit;
  return { headline: typeText.stringToBit(literal, single) };
}

const cantMatch: TypeRule = (place) => {
  const found = CANT_MATCH.exec(place.message)?.groups;
  if (found === undefined) return undefined;
  const wanted = ghdlType(found.type);
  if (found.name !== undefined) return nameAdvice(found.name, wanted, place);
  const tokens = tokensOf(place.text);
  const literal = tokens[tokenAt(tokens, place.caret)]?.text;
  if (literal === undefined) return undefined;
  if (found.literal === 'integer literal') return integerLiteralAdvice(literal, wanted, place);
  if (found.literal === 'character literal') return characterLiteralAdvice(literal, wanted, place);
  return stringLiteralAdvice(literal, wanted);
};

// ------------------------------------------------------------ operators

const NO_OPERATOR = /^no function declarations for operator "(?<operator>[^"]+)"$/;
const RELATIONAL: ReadonlySet<string> = new Set(['=', '/=', '<', '<=', '>', '>=']);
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

/** The vectors that are only bits, not numbers. */
const LOGIC_VECTOR_FAMILIES: ReadonlySet<Family> = new Set(['logicVector', 'bitVector']);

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
  readonly assignment: Assignment;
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
  const fix = rewrite.isSafe ? rewriteFix(rewrite.text, wanted, assignment, place) : undefined;
  const notes = rewriteNotes(rewrite, assignment, place).map((note) => ` ${note}`);
  return { headline: `${headline}${notes.join('')}`, span: spanOf(assignment.value), ...(fix && { fix }) };
}

/** What the rewritten value still needs: a number numeric_std takes as it is, the target's number of bits. */
function rewriteNotes(rewrite: Rewrite, assignment: Assignment, place: TypeErrorPlace): string[] {
  const bits = typeOfValue(rewrite.text, place)?.bits;
  const targetBits = widthOf(assignment.target.text, place.line, place.declarations);
  const hasOtherBits = bits !== undefined && targetBits !== undefined && bits !== targetBits;
  return [
    ...(rewrite.riskyNumber === undefined ? [] : [riskyNumberNote(rewrite.riskyNumber)]),
    ...(hasOtherBits ? [typeText.otherBits(bits, assignment.target.text, targetBits)] : []),
  ];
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

const noOperator: TypeRule = (place) => {
  const operator = NO_OPERATOR.exec(place.message)?.groups?.operator;
  if (operator === undefined) return undefined;
  const advice = assignedOperationAdvice(operator, place);
  if (advice !== undefined) return advice;
  if (ARITHMETIC_OPERATORS.has(operator)) return vectorArithmetic(operator, place);
  if (RELATIONAL.has(operator)) return conditionAsBit(operator, place) ?? vectorWithNumber(operator, place);
  return undefined;
};

// ------------------------------------------------------------ calls and casts

const NO_OVERLOAD = /^no overloaded function found matching "(?<fn>\w+)"$/;
const CLOSELY_RELATED = 'conversion allowed only between closely related types';

/** The `name(…)` whose name or `(` GHDL's caret is on, with its one argument's type. */
function callAt(place: TypeErrorPlace, name?: string): { readonly name: string; readonly argument: string; readonly span: Span } | undefined {
  const part = namedParts(place.text).find(
    (p) => p.name.start <= place.caret && place.caret <= p.inside.start && (name === undefined || p.name.text.toLowerCase() === name),
  );
  return part && { name: part.name.text, argument: part.inside.text, span: spanOf(part.whole) };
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
  const from = call && typeOfName(call.argument, place);
  if (call === undefined || from === undefined) return undefined;
  const castFamily = familyOfName(call.name);
  const conversion = conversionBetween(from.family, castFamily);
  const width = widthText(assignmentAround(place), place);
  if (conversion === undefined) return undefined;
  return { headline: typeText.castNotAllowed(from.name, call.name, conversion(call.argument, width)), span: call.span };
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
  return advice(`if ${condition} /= ${zeros} then`, `if ${condition}(${lowIndex(type)}) = '1' then`);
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

/** The low bits of `actual`, as many as the port has, when it is a `downto` vector. */
function fittingSlice(actual: string, bits: number, place: TypeErrorPlace): string | undefined {
  const type = place.declarations.typeAt(actual, place.line);
  const range = type?.kind === 'vector' ? type.range : undefined;
  if (range?.direction !== 'downto' || range.right === undefined) return undefined;
  return `${actual}(${range.right + bits - 1} downto ${range.right})`;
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
  const slice = actualBits > portBits ? fittingSlice(actual, portBits, place) : undefined;
  return { headline: typeText.portWidth(actual, actualBits, formal, entity, portBits, slice) };
};

// ------------------------------------------------------------ public

const RULES: readonly TypeRule[] = [cantMatch, noOperator, noOverload, castNotAllowed, notACondition, wrongAssignment, portWidth];

export function adviseTypeError(place: TypeErrorPlace): Advice | undefined {
  for (const rule of RULES) {
    const advice = rule(place);
    if (advice !== undefined) return advice;
  }
  return undefined;
}
