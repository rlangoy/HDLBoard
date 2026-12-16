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

import { adviseArgumentType } from './argumentTypeAdvice';
import { assignedSlot, slotFix, type ValueSlot } from './assignmentFix';
import { assignedValueAt, type AssignedValue } from './assignmentValue';
import type { Advice, Span } from './diagnosticAdvice';
import { rangeText, typeText } from './diagnosticText';
import { argumentAround, argumentSlot } from './knownArgument';
import { adviseLogicWidth, logicalVector } from './logicWidthAdvice';
import { adviseMismatchedSides } from './operandAdvice';
import { adviseArgumentCalculation, adviseVectorCalculation, callsOwnFunction, withoutIntegerAmongBits, castAsParameter, castAsTarget, numberBitsFor, vectorTypeName, type Calculation } from './vectorCalculationAdvice';
import type { CheckedFile } from './rangeAdvice';
import { isFamily, typeOfValue } from './operationTypes';
import {
  BIT_VECTOR_CONVERSIONS,
  conversionBetween,
  elementOf,
  FAMILY_NAME,
  familyOfName,
  knownType,
  MOST_WRITTEN_BITS,
  ONE_BIT_FAMILIES,
  sameBitsConversion,
  standardFamily,
  VECTOR_FAMILIES,
  type Family,
  type KnownType,
} from './typeFamilies';
import {
  convertArithmetic,
  convertOperands,
  convertShiftCounts,
  convertWhole,
  type NumericRewrite,
  type Rewrite,
  type RewriteSource,
  type RiskyNumber,
} from './valueRewrite';
import { conversionFix, isBrokenSlice, type ValueFix } from './valueConversion';
import { lengthOf, rangeParts } from './vhdlDeclarations';
import {
  assignmentOn,
  codeShape,
  isRangeText,
  namedParts,
  widthOf,
  withoutOuterParentheses,
  type ValueAssignment,
  type NamedPart,
} from './vhdlExpression';
import { tokenizeVhdlLine, type Token } from './vhdlHighlight';
import { ARITHMETIC_OPERATORS, RELATIONAL_OPERATORS } from './vhdlOperations';
import { isReservedWord } from './vhdlWords';

/** A GHDL type error at a column, in a file of the project. */
export interface TypeErrorPlace extends CheckedFile {
  readonly message: string;
  /** 1-based. */
  readonly line: number;
  readonly text: string;
  /** The character GHDL's column points at. */
  readonly caret: number;
  /** GHDL's lines after the message. */
  readonly details?: readonly string[];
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

/**
 * The lowest index of `vector`, for advice that picks one bit of it: as written when it
 * changes, `i` of `9 downto i`, and `v'low` when its range is not known, as 0 may be outside it.
 */
function lowIndex(vector: string, { range }: KnownType): string {
  const end = range?.direction === 'to' ? 'left' : 'right';
  const low = range?.[end] ?? rangeParts(range?.text ?? '')?.[end] ?? `${vector}'low`;
  return String(low);
}

/** `5` in `bits` bits, `"00000101"`; undefined when it does not fit. */
function bitsOf(value: number, bits: number | undefined): string | undefined {
  if (bits === undefined || value < 0 || value >= 2 ** bits) return undefined;
  return bits > MOST_WRITTEN_BITS ? undefined : value.toString(2).padStart(bits, '0');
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

/** A value that has to become a `to`. */
interface WantedConversion {
  readonly value: TypedValue;
  /** What the conversion replaces: the value itself, or the cast around it that VHDL does not allow. */
  readonly written: string;
  readonly to: Family;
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

/** The Quick Fix for one value, when it is the whole assigned value. */
function valueFix({ value, written, to }: WantedConversion, place: TypeErrorPlace): ValueFix | undefined {
  const assignment = assignmentOf(written, to, place);
  if (assignment === undefined) return undefined;
  return conversionFix({ ...value, wanted: to }, { slot: assignedSlot(assignment, place), isReadAtStart: isAssignedAtStart(assignment, place) }, place);
}

/** A target as written, and its number of bits when known. */
interface TargetSize {
  readonly text: string;
  readonly bits?: number;
}

function targetSize(assignment: ValueAssignment | undefined, { line, declarations }: TypeErrorPlace): TargetSize | undefined {
  const text = assignment?.target.text;
  return text === undefined ? undefined : { text, bits: widthOf(text, line, declarations) };
}

/** What the student has to know about the bits of a converted value: their number, and what they mean now. */
function conversionNotes(conversion: string, fixed: ValueFix | undefined, assignment: ValueAssignment | undefined, place: TypeErrorPlace): string[] {
  return [
    ...(fixed?.fitted && assignment ? [rangeText.fittedToo(fixed.fitted, assignment.target.text)] : otherBitsNotes(fixed?.conversion ?? conversion, targetSize(assignment, place), place)),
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
  const isWritten = bits !== undefined && bits > 0 && bits <= MOST_WRITTEN_BITS && /^[01]$/.test(bit);
  const written = isWritten ? `${'0'.repeat(bits - 1)}${bit}` : undefined;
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
/** The two sides of an operator, as written. */
interface Operands {
  readonly left: PlacedToken;
  readonly right: PlacedToken;
}

function operandsAt(place: TypeErrorPlace): Operands | undefined {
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

/** An assigned value, or an argument, with an operator in it, and the type its target or parameter needs. */
interface AssignedOperation {
  readonly slot: ValueSlot;
  /** The target, or the parameter's name. */
  readonly target: string;
  readonly wanted: Family;
  readonly source: RewriteSource;
  /** The statement, when the value is assigned rather than an argument. */
  readonly assignment?: ValueAssignment;
  /** The statement assigns only this value: no condition, choice or delay. */
  readonly isWholeStatement?: boolean;
  /** The parameter's type as declared, when the value is an argument. */
  readonly typeText?: string;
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
  const source = { line, declarations, value, width: widthText(assignment, place), bits };
  const isWholeStatement = assignment.isOnlyValue === true && assignment.endsStatement === true && assignment.isComplete;
  return { slot: assignedSlot(assignment, place), target: assignment.target.text, wanted, source, assignment, isWholeStatement };
}

/** The argument GHDL's caret is in: `l3 + 1` in `f(l3 + 1)`. One that has to be a signal or variable takes no calculation. */
function argumentOperation(place: TypeErrorPlace): AssignedOperation | undefined {
  const known = argumentAround(place, place.caret);
  if (known === undefined || known.formal.takesOnly !== undefined) return undefined;
  const { line, declarations } = place;
  const { name, family, bits } = known.formal;
  const source = { line, declarations, value: known.argument.value.text, width: bits === undefined ? UNKNOWN_WIDTH : String(bits), bits };
  return { slot: argumentSlot(known), target: name, wanted: family, source, typeText: known.formal.declaration?.typeText ?? known.formal.type.name };
}

/** `headline`, under the whole value, with the Quick Fix when the rewrite is safe. */
function rewriteAdvice(headline: string, rewrite: Rewrite, operation: AssignedOperation, place: TypeErrorPlace): Advice {
  const { slot, wanted } = operation;
  const fix = rewrite.isSafe ? slotFix({ text: rewrite.text, wanted }, slot, place) : undefined;
  return { headline: withNotes(headline, rewriteNotes(rewrite, operation, place)), span: spanOf(slot.value), ...(fix && { fix }) };
}

/** What the rewritten value still needs: a number numeric_std takes as it is, the target's number of bits. */
function rewriteNotes(rewrite: Rewrite, { target, slot }: AssignedOperation, place: TypeErrorPlace): string[] {
  return [
    ...(rewrite.riskyNumber === undefined ? [] : [riskyNumberNote(rewrite.riskyNumber)]),
    ...otherBitsNotes(rewrite.text, { text: target, bits: slot.bits }, place),
  ];
}

/** Says that the converted value has another number of bits than the target, when both are known. */
function otherBitsNotes(converted: string, target: TargetSize | undefined, place: TypeErrorPlace): string[] {
  const bits = typeOfValue(converted, place)?.bits;
  if (bits === undefined || target?.bits === undefined || bits === target.bits) return [];
  return [typeText.otherBits(bits, target.text, target.bits)];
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
  const { target, wanted, source } = operation;
  const rewrite = convertWhole(source, wanted) ?? convertOperands(source, wanted);
  if (rewrite === undefined) return undefined;
  const { text, family } = rewrite.parts[0];
  const types = { value: text, valueType: FAMILY_NAME[family], targetType: FAMILY_NAME[wanted] };
  return rewriteAdvice(conversionHeadline(types, target, rewrite), rewrite, operation, place);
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
  const converted = convertArithmetic(operation.source, operation.wanted);
  if (converted === undefined) return undefined;
  const rewrite = withTargetCast(converted, operation, place);
  return rewriteAdvice(arithmeticHeadline({ operator, rewrite, operation }, place), rewrite, operation, place);
}

/** A rewrite cast with the target's or the parameter's own vector type, `std_ulogic_vector(…)` into a `std_ulogic_vector` (§ 1.15). */
function withTargetCast(rewrite: NumericRewrite, { assignment, target, typeText }: AssignedOperation, place: TypeErrorPlace): NumericRewrite {
  if (assignment !== undefined) return { ...rewrite, text: castAsTarget(rewrite.text, target, place) };
  return typeText === undefined ? rewrite : { ...rewrite, text: castAsParameter(rewrite.text, typeText, place) };
}

/** A calculation rewritten with the numbers that have its operator, for the value or argument it is. */
interface RewrittenCalculation {
  readonly operator: string;
  readonly rewrite: NumericRewrite;
  readonly operation: AssignedOperation;
}

/**
 * Names the vector of bits, which has no `operator`; an `unsigned` next to it has one.
 * Without one, the numbers are of two types that no `operator` takes together.
 */
function arithmeticHeadline({ operator, rewrite, operation }: RewrittenCalculation, place: TypeErrorPlace): string {
  const { wanted, target } = operation;
  const { numeric, text: rewritten, parts, widenedTo } = rewrite;
  const bits = parts.find((part) => LOGIC_VECTOR_FAMILIES.has(part.family));
  if (bits === undefined) {
    const numbers = parts.map(({ text, family }) => ({ name: text, type: FAMILY_NAME[family] }));
    return typeText.mixedNumbers({ numbers, operator, target, rewritten });
  }
  const widened = widenedTo === undefined ? {} : { widenedTo: { target, bits: widenedTo } };
  // The student's own name for the type: `std_ulogic_vector` is in the same family as `std_logic_vector`.
  const type = vectorTypeName(bits.text, place) ?? FAMILY_NAME[bits.family];
  const calculation = { name: bits.text, type, operator, numeric, rewritten, ...widened };
  return wanted === 'integer' ? typeText.integerArithmetic(calculation, target) : typeText.vectorArithmetic(calculation);
}

/** `leds <= "0001" rol sw;`: the number of places has to be an `integer`. */
function shiftCount(operation: AssignedOperation, place: TypeErrorPlace): Advice | undefined {
  const rewrite = convertShiftCounts(operation.source, operation.wanted);
  if (rewrite === undefined) return undefined;
  const { text, family, conversion } = rewrite.parts[0];
  return rewriteAdvice(typeText.shiftCount(text, FAMILY_NAME[family], rewrite.operator, conversion), rewrite, operation, place);
}

/** `LEDR(0) <= not SW;`: a vector of logical operators where a single bit is needed, or the other way round. */
function logicWidth({ slot, target, wanted, assignment, isWholeStatement }: AssignedOperation, place: TypeErrorPlace): Advice | undefined {
  return adviseLogicWidth({ value: slot.value, target, wanted, caret: place.caret, ...(assignment && { assignment, isWholeStatement }) }, place);
}

/** The advice on a whole assigned value or argument: the only place that shows which type the operator's result has to have. */
function assignedOperationAdvice(operator: string, operation: AssignedOperation | undefined, place: TypeErrorPlace): Advice | undefined {
  if (operation === undefined) return undefined;
  const specific = shiftCount(operation, place) ?? logicWidth(operation, place);
  if (specific !== undefined) return specific;
  const hasType = typeOfValue(operation.source.value, place) !== undefined;
  return ARITHMETIC_OPERATORS.has(operator) && !hasType ? assignedArithmetic(operator, operation, place) : mismatchedOperation(operation, place);
}

/**
 * Whether the comparison may itself be what is wrong: both sides have a type that is
 * known and no comparison takes them together (`SW = '1'`), or the student declared the
 * operator. A side that is not known, as `idle` of the student's own type, may be right.
 */
function isWrongComparison(operator: string, { left, right }: Operands, place: TypeErrorPlace): boolean {
  // Which of the student's own declarations of the operator is meant is not read: it may be any.
  if (place.declarations.declaresOperator(operator)) return true;
  const isKnown = (token: PlacedToken) => typeOfValue(token.text, place) !== undefined;
  return isKnown(left) && isKnown(right) && typeOfValue(`${left.text} ${operator} ${right.text}`, place) === undefined;
}

/**
 * Whether `condition` is all a statement assigns: in `b <= not b = '1';` or after a
 * `when`, a statement written around it alone would lose the rest.
 */
function isWholeComparison({ value, isOnlyValue, endsStatement, isComplete }: AssignmentAtCaret, condition: string): boolean {
  const isWholeStatement = isOnlyValue === true && endsStatement === true && isComplete;
  return isWholeStatement && sameText(withoutOuterParentheses(value.text), condition);
}

/**
 * Whether `condition` is a right comparison that is all `assignment` assigns, so that
 * `'1' when … else '0'` gives its value. `b <= SW = '1';` is wrong itself, and stays so after `when`.
 */
function isAssignedComparison(
  operator: string,
  { assignment, operands, condition }: { readonly assignment: AssignmentAtCaret; readonly operands: Operands; readonly condition: string },
  place: TypeErrorPlace,
): boolean {
  return !isWrongComparison(operator, operands, place) && isWholeComparison(assignment, condition);
}

/** Whether two pieces of code are the same but for spaces and case. */
function sameText(first: string, second: string): boolean {
  const shape = (text: string) => text.replace(/\s+/g, '').toLowerCase();
  return shape(first) === shape(second);
}

/** `led <= (a = b);`: a condition where a `std_logic` is needed. */
function conditionAsBit(operator: string, place: TypeErrorPlace): Advice | undefined {
  const assignment = assignmentAround(place);
  const operands = operandsAt(place);
  const target = typeOfName(assignment?.targetName ?? '', place);
  if (assignment === undefined || operands === undefined || target?.family !== 'logic') return undefined;
  const condition = `${operands.left.text} ${operator} ${operands.right.text}`;
  if (!isAssignedComparison(operator, { assignment, operands, condition }, place)) return undefined;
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
  return condition ?? sidesAdvice(operator, place);
}

/** Only what the operator's own two sides say. */
function sidesAdvice(operator: string, place: TypeErrorPlace): Advice | undefined {
  const sides = adviseMismatchedSides(place);
  return sides?.fix === undefined ? (rewrittenOperation(operator, place) ?? sides) : sides;
}

const noOperator: TypeRule = (place) => {
  const found = NO_OPERATOR.exec(place.message)?.groups;
  const operator = found?.operator ?? found?.overloaded;
  if (operator === undefined) return undefined;
  // In a call it is the parameter that needs the value, not the target: `sel <= yes(l3 = 1);`.
  const argument = argumentAround(place, place.caret);
  const calculation = argument === undefined ? calculationAt(operator, place) : { operator, value: argument.argument.value, caret: place.caret };
  // What a function of the file's own returns is not read, so no advice guesses it (§ 1.15).
  if (calculation !== undefined && callsOwnFunction(calculation, place)) return undefined;
  if (argument !== undefined && calculation !== undefined) return argumentAdvice(argument, calculation, place);
  // Whichever advice gives the Quick Fix, it may make a sum an `integer` where bits are needed.
  const advice = calculationAdvice(operator, place) ?? operandAdvice(operator, place);
  return calculation === undefined ? advice : withoutIntegerAmongBits(advice, calculation, place);
};

/** The advice on a calculation in an argument: a single bit in it has no conversion that Quartus Prime Lite compiles (§ 1.15). */
function argumentAdvice(argument: NonNullable<ReturnType<typeof argumentAround>>, calculation: Calculation, place: TypeErrorPlace): Advice | undefined {
  const { operator } = calculation;
  const { family, bits } = argument.formal;
  const unsupported = adviseArgumentCalculation({ ...calculation, parameterBits: bits, parameterFamily: family }, place, numberBitsFor(family, bits));
  return unsupported ?? withoutIntegerAmongBits(assignedOperationAdvice(operator, argumentOperation(place), place) ?? sidesAdvice(operator, place), calculation, place);
}

/**
 * The calculation with vectors of bits when its Quick Fix works, else the conversion's,
 * which may widen the calculation to the target's bits, else the calculation's without
 * the Quick Fix.
 */
function calculationAdvice(operator: string, place: TypeErrorPlace): Advice | undefined {
  const calculation = calculationAt(operator, place);
  const viaVectors = calculation === undefined ? {} : adviseVectorCalculation(calculation, place);
  // Another conversion would not compile in Quartus Prime Lite either (§ 1.15).
  if (viaVectors.isOnly === true) return viaVectors.advice;
  return assignedOperationAdvice(operator, assignedOperation(place), place) ?? viaVectors.advice;
}

/** `SUM <= A + B;` or `if A + 1 = B`: the value or condition GHDL's caret is in, all of it on this line. */
function calculationAt(operator: string, place: TypeErrorPlace): Calculation | undefined {
  const { caret } = place;
  const assignment = assignmentAround(place);
  if (assignment !== undefined) {
    return assignment.isComplete ? { operator, value: assignment.value, target: assignment.target.text, caret } : undefined;
  }
  const condition = conditionAtCaret(place);
  const value = condition && { text: condition.text, start: condition.start, end: condition.start + condition.text.length };
  return value && { operator, value, caret };
}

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
const CONDITION_KEYWORD = /\b(?:if|elsif|while|when|until|assert)\b/gi;
/** The condition after its keyword, up to what ends it; `=>` ends a case choice's `when`. */
const CONDITION_AFTER = /\s*(?<condition>.+?)\s*(?:\bthen\b|\bloop\b|\belse\b|\breport\b|\bseverity\b|\bfor\b|=>|;|$)/iy;
/** What closes a condition after its keyword. */
const CONDITION_END: Readonly<Record<string, string>> = { if: ' then', elsif: ' then', while: ' loop', when: '', until: '', assert: '' };
/** Above this, a vector's zeros are written `(x'range => '0')`, not spelled out. */
const MOST_SPELLED_BITS = 32;

/** A condition on a line, after its keyword, without parentheses around it. */
interface WrittenCondition {
  readonly keyword: string;
  readonly text: string;
  readonly start: number;
}

/** A condition GHDL cannot read as one, and the vector or number it is. */
interface WrongCondition extends WrittenCondition {
  readonly type: KnownType;
  /** `x /= "0000"`: the whole value compared with 0, when that can be written. */
  readonly comparison?: string;
  /** One bit of it, as a single bit to compare with `'1'`. */
  readonly oneBit?: string;
}

type ConditionType = Omit<WrongCondition, keyof WrittenCondition>;

/** `x /= "0000"`, or `x /= (x'range => '0')` for a name of many or unknown bits; undefined for another value of unknown bits. */
function zerosComparison(operand: string, bits: number | undefined, name?: string): string | undefined {
  // A width worked out from code that does not compile may be 0 or below: `resize(u, -1)`.
  if (bits !== undefined && bits <= 0) return undefined;
  if (bits !== undefined && bits <= MOST_SPELLED_BITS) return `${operand} /= "${'0'.repeat(bits)}"`;
  return name && `${operand} /= (${name}'range => '0')`;
}

/**
 * Whether `name` is a vector of single bits: not an array of integers, whose bits no `'0'`
 * stands for, neither one the student declared nor `integer_vector` or `boolean_vector`.
 */
function isBitVector(name: string, { declarations, line }: TypeErrorPlace): boolean {
  const type = declarations.typeAt(name, line);
  if (type?.kind !== 'vector') return false;
  if (type.element === undefined) return VECTOR_FAMILIES.has(standardFamily(type) ?? 'other');
  return ONE_BIT_FAMILIES.has(standardFamily(declarations.typeOf(type.element, line)) ?? 'other');
}

/** A condition that is a name: `if sw then`. */
function namedCondition(text: string, place: TypeErrorPlace): ConditionType | undefined {
  const type = typeOfName(text, place);
  if (type?.family === 'integer') return { type, comparison: `${text} /= 0` };
  // A vector with no bits (`0 downto 1`) has no bit to test either.
  if (type === undefined || !VECTOR_FAMILIES.has(type.family) || lengthOf(type.range) === 0 || !isBitVector(text, place)) return undefined;
  return { type, comparison: zerosComparison(text, lengthOf(type.range), text), oneBit: `${text}(${lowIndex(text, type)})` };
}

/** A condition of logical operators that is a vector: `if sw and key(0) then`. */
function logicalCondition(text: string, place: TypeErrorPlace): ConditionType | undefined {
  const vector = logicalVector(text, place);
  if (vector === undefined) return undefined;
  const type = { family: vector.family, name: FAMILY_NAME[vector.family] };
  const comparison = zerosComparison(`(${text})`, vector.bits);
  return { type, ...(comparison && { comparison }), ...(vector.oneBit && { oneBit: `(${vector.oneBit})` }) };
}

/** The last keyword of a condition before GHDL's caret: `if` may follow a case choice's `when`. */
function keywordBefore(shape: string, caret: number): RegExpExecArray | undefined {
  const keywords = [...shape.matchAll(CONDITION_KEYWORD)].filter((keyword) => keyword.index < caret);
  return keywords[keywords.length - 1];
}

/** Where the condition after `keyword` starts in `shape`, and how long it is. */
function conditionAfter(shape: string, keyword: RegExpExecArray): { readonly start: number; readonly length: number } | undefined {
  const after = new RegExp(CONDITION_AFTER);
  after.lastIndex = keyword.index + keyword[0].length;
  const match = after.exec(shape);
  const condition = match?.groups?.condition;
  return match && condition !== undefined ? { start: match.index + match[0].indexOf(condition), length: condition.length } : undefined;
}

/** The condition GHDL's caret is in, without parentheses around it: `if(not SW) then` has `not SW`. */
function conditionAtCaret({ text, caret }: TypeErrorPlace): WrittenCondition | undefined {
  const shape = codeShape(text);
  const keyword = keywordBefore(shape, caret);
  const condition = keyword && conditionAfter(shape, keyword);
  if (keyword === undefined || condition === undefined) return undefined;
  const conditionStart = condition.start;
  const written = text.slice(conditionStart, conditionStart + condition.length);
  const inner = withoutOuterParentheses(written);
  const start = conditionStart + written.indexOf(inner);
  const hasCaret = start <= caret && caret < start + inner.length;
  return hasCaret ? { keyword: keyword[0], text: inner, start } : undefined;
}

function wrongCondition(place: TypeErrorPlace): WrongCondition | undefined {
  const written = conditionAtCaret(place);
  if (written === undefined) return undefined;
  const condition = namedCondition(written.text, place) ?? logicalCondition(written.text, place);
  return condition && { ...written, ...condition };
}

const notACondition: TypeRule = (place) => {
  const condition = NOT_BOOLEAN.test(place.message) ? wrongCondition(place) : undefined;
  if (condition === undefined) return undefined;
  const { keyword, text, start, type, comparison, oneBit } = condition;
  const statement = (test: string) => `${keyword} ${test}${CONDITION_END[keyword.toLowerCase()]}`;
  const headline = typeText.notACondition(text, type.name, comparison && statement(comparison), oneBit && statement(`${oneBit} = '1'`));
  return headline === undefined ? undefined : { headline, span: { start, end: start + text.length } };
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

// ------------------------------------------------------------ public

const RULES: readonly TypeRule[] = [cantMatch, adviseArgumentType, noOperator, noOverload, castNotAllowed, wrongConversion, notACondition, wrongAssignment];

export function adviseTypeError(place: TypeErrorPlace): Advice | undefined {
  for (const rule of RULES) {
    const advice = rule(place);
    if (advice !== undefined) return advice;
  }
  return undefined;
}
