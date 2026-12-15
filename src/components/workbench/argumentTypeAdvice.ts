// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on an argument of another type than its parameter or port, as in `l3 <= f(u10);`
 * with an `unsigned`: what both are, the conversion to write, and its Quick Fix. GHDL says
 * `can't associate "u10" with constant interface "a"`
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.12). Pure.
 */

import { ghdlTypeOfActual, unfitFormal } from './argumentErrors';
import { slotFix } from './assignmentFix';
import type { Advice } from './diagnosticAdvice';
import { argumentText, rangeText, typeText } from './diagnosticText';
import type { KnownFormal } from './formalLookup';
import { argumentAround, argumentSlot, shownArgument, type CallPlace, type KnownArgument } from './knownArgument';
import { asOperand } from './operandAdvice';
import { isFamily, typeOfValue, type ValueType } from './operationTypes';
import { callConversion, elementOf, FAMILY_NAME, familyOfName, knownType, MOST_WRITTEN_BITS, ONE_BIT_FAMILIES, sameBitsConversion, VECTOR_FAMILIES, type Family, type KnownType } from './typeFamilies';
import { conversionFix, type ValueFix } from './valueConversion';
import { isPlainVector, lowestBits } from './vhdlExpression';

/** GHDL's error on an argument, on a line of a file. */
export interface ArgumentErrorPlace extends CallPlace {
  readonly message: string;
  /** The character GHDL's column points at: where the argument starts. */
  readonly caret: number;
  readonly details?: readonly string[];
}

/** An argument with a type, and the parameter it does not fit. */
interface UnfitArgument extends KnownArgument {
  readonly text: string;
  readonly type: KnownType;
  readonly bits?: number;
  readonly place: ArgumentErrorPlace;
}

type ArgumentRule = (unfit: UnfitArgument) => Advice | undefined;

/** In a conversion when nothing says the number of bits: the student fills it in. */
const UNKNOWN_WIDTH = 'number_of_bits';

/** The width a conversion to the parameter's type needs. */
function widthOf({ bits }: KnownFormal): string {
  return bits === undefined ? UNKNOWN_WIDTH : String(bits);
}

const WHOLE_NUMBER = /^\d+$/;
const ONE_BIT = /^[01]$/;

function isVector(family: Family): boolean {
  return VECTOR_FAMILIES.has(family);
}

function isOneBit(family: Family): boolean {
  return ONE_BIT_FAMILIES.has(family);
}

/** The two types, and what to do. */
function headlineOf({ text, type, argument, formal }: UnfitArgument, remedy: string): string {
  return argumentText.otherType({ value: text, valueType: type.name, formal: formal.name, formalType: formal.type.name, callee: argument.callee }, remedy);
}

// ------------------------------------------------------------ one bit and many

/** `sel`, as an element of the vector it is put in: `to_bit(sel)`. */
function asElement(text: string, from: Family, vector: Family): string {
  const element = elementOf(vector);
  return (element && sameBitsConversion(from, element)?.(text, UNKNOWN_WIDTH)) ?? text;
}

/** `"00" & sel`; undefined when the number of zeros is not known, or an output would get them. */
function withZerosInFront({ text, type, formal }: UnfitArgument): string | undefined {
  const { bits = 1, family, takesOnly } = formal;
  // A reversed range, `(0 downto 2)`, has no bits at all.
  if (bits <= 1 || bits > MOST_WRITTEN_BITS || takesOnly !== undefined) return undefined;
  return `"${'0'.repeat(bits - 1)}" & ${asElement(asOperand(text), type.family, family)}`;
}

/** A single bit where a vector is needed. */
const bitForVector: ArgumentRule = (unfit) => {
  if (!isOneBit(unfit.type.family) || !isVector(unfit.formal.family)) return undefined;
  return { headline: headlineOf(unfit, argumentText.bitForVector(withZerosInFront(unfit))) };
};

/** `l3(0)`, the lowest bit of a name or a slice, as the parameter's type; undefined for an output that would need a conversion. */
function lowestBitOf({ text, type, formal, place }: UnfitArgument): string | undefined {
  const lowest = isPlainVector(text) ? lowestBits(text, 1, place) : undefined;
  // `SW(0 downto 0)` is still a vector: the bit is `SW(0)`.
  const bit = lowest?.replace(/\((?<index>\w+) (?:down)?to \w+\)$/i, '($<index>)');
  const element = elementOf(type.family);
  if (bit === undefined || element === undefined || element === formal.family) return bit;
  return formal.takesOnly === undefined ? sameBitsConversion(element, formal.family)?.(bit, UNKNOWN_WIDTH) : undefined;
}

/** A vector where a single bit is needed: the student picks one. */
const vectorForBit: ArgumentRule = (unfit) => {
  if (!isVector(unfit.type.family) || !isOneBit(unfit.formal.family)) return undefined;
  return { headline: headlineOf(unfit, argumentText.vectorForBit(lowestBitOf(unfit))) };
};

// ------------------------------------------------------------ outputs

/** The types VHDL converts by their names alone, which is all it allows for an output. */
const CAST_FAMILIES: ReadonlySet<Family> = new Set(['logicVector', 'unsigned', 'signed']);

/** Whether the design may drive `text`: a signal, a port that is no input, or a slice of one. */
function isDriven(text: string, { declarations, line }: CallPlace): boolean {
  const name = isPlainVector(text) ? /^\w+/.exec(text)?.[0] : undefined;
  const object = name === undefined ? undefined : declarations.objectAt(name, line);
  return object?.objectClass === 'signal' || (object?.objectClass === 'port' && object.mode !== 'in');
}

/** Whether the argument is a signal on an output port that VHDL can cast to its type. */
function canCastOutput({ argument, formal, text, type, place }: UnfitArgument): boolean {
  const isOutput = argument.callee.kind !== 'subprogram' && formal.mode === 'out';
  return isOutput && CAST_FAMILIES.has(type.family) && CAST_FAMILIES.has(formal.family) && isDriven(text, place);
}

/** `unsigned(y) => u3`: an output is converted on the port's side of the arrow. */
const castOutput: ArgumentRule = (unfit) => {
  if (!canCastOutput(unfit)) return undefined;
  const { formal, text, type, bits } = unfit;
  const { association } = unfit.argument;
  const written = association?.text ?? `${formal.name} => ${text}`;
  const conversion = written.replace(/^\w+/, (port) => `${FAMILY_NAME[type.family]}(${port})`);
  const headline = withNotes(headlineOf(unfit, argumentText.castOutput(formal.name, conversion)), bitsNotes(unfit));
  const hasSameBits = bits !== undefined && bits === formal.bits;
  if (association === undefined || !hasSameBits) return { headline };
  return { headline, fix: argumentSlot(unfit).fixOf({ written: association.text, start: association.start, conversion }) };
};

const needsName: ArgumentRule = (unfit) => {
  const { takesOnly } = unfit.formal;
  return takesOnly && { headline: headlineOf(unfit, argumentText.takesOnly(takesOnly, unfit.formal.type.name)) };
};

// ------------------------------------------------------------ conversions

function withNotes(headline: string, notes: readonly string[]): string {
  return [headline, ...notes].join(' ');
}

function bitsNotes({ bits, formal }: UnfitArgument): string[] {
  return bits === undefined || formal.bits === undefined || bits === formal.bits ? [] : [typeText.otherBits(bits, formal.name, formal.bits)];
}

/** What happens to the bits, by the way the Quick Fix converts them. */
function conversionNotes(unfit: UnfitArgument, fixed: ValueFix | undefined): string[] {
  const bits = fixed?.fitted ? [rangeText.fittedToo(fixed.fitted, unfit.formal.name)] : fixed?.widenedTo === undefined ? bitsNotes(unfit) : [];
  return fixed?.isOtherNumber ? [...bits, typeText.sameBitsOtherNumber()] : bits;
}

/** A single bit where a condition is needed: `sel = '1'`. */
const bitAsCondition: ArgumentRule = (unfit) => {
  const { text, type, formal, place } = unfit;
  if (!isOneBit(type.family) || formal.family !== 'boolean') return undefined;
  const condition = `${asOperand(text)} = '1'`;
  const fix = slotFix({ text: condition, wanted: 'boolean' }, argumentSlot(unfit), place);
  return { headline: headlineOf(unfit, argumentText.compare(condition)), ...(fix && { fix }) };
};

/** A condition where a single bit is needed: a call has no place for `when … else`, so a signal gets it first. */
const conditionAsBit: ArgumentRule = (unfit) =>
  unfit.type.family === 'boolean' && isOneBit(unfit.formal.family)
    ? { headline: headlineOf(unfit, argumentText.conditionAsBit(`'1' when ${unfit.text} else '0'`, unfit.formal.type.name)) }
    : undefined;

/** A conversion around the argument: a choice (`'1' when ok else '0'`) cannot be one. */
const convert: ArgumentRule = (unfit) => {
  const { argument, formal, text, type, bits, place } = unfit;
  const isReadAtStart = argument.isReadAtStart && !place.declarations.isSequential(place.line);
  const fixed = conversionFix({ text, type, bits, wanted: formal.family }, { slot: argumentSlot(unfit), isReadAtStart }, place);
  const conversion = fixed?.conversion ?? callConversion(type.family, formal.family)?.(text, widthOf(formal));
  if (conversion === undefined) return { headline: headlineOf(unfit, argumentText.noConversion()) };
  const headline = headlineOf(unfit, argumentText.convert(conversion, fixed?.widenedTo));
  return { headline: withNotes(headline, conversionNotes(unfit, fixed)), ...(fixed && { fix: fixed.fix }) };
};

const RULES: readonly ArgumentRule[] = [bitForVector, vectorForBit, castOutput, needsName, bitAsCondition, conditionAsBit, convert];

// ------------------------------------------------------------ literals

/** `5` in `bits` bits: `"101"`; undefined when it does not fit, or the parameter has no bits. */
function numberInBits(number: string, bits: number | undefined): string | undefined {
  const isWritten = bits !== undefined && bits > 0 && bits <= MOST_WRITTEN_BITS && Number(number) < 2 ** bits;
  return isWritten ? `"${Number(number).toString(2).padStart(bits, '0')}"` : undefined;
}

/** `true` for `'1'`, `"1"` and `1`. */
function booleanLiteral(text: string): string | undefined {
  const bit = /^['"]?(?<bit>[01])['"]?$/.exec(text)?.groups?.bit;
  return bit && (bit === '1' ? 'true' : 'false');
}

/** `5` for `"101"`. */
function plainNumber(text: string): string | undefined {
  const bits = /^['"](?<bits>[01]{1,31})['"]$/.exec(text)?.groups?.bits;
  return bits && String(Number.parseInt(bits, 2));
}

/** `true` and `5` are written without quotes. */
function unquotedAdvice(text: string, { argument, formal }: KnownArgument): string | undefined {
  const written = formal.family === 'boolean' ? booleanLiteral(text) : formal.family === 'integer' ? plainNumber(text) : undefined;
  return written && argumentText.unquoted({ value: text, formal: formal.name, formalType: formal.type.name, callee: argument.callee }, written);
}

function numberAdvice(number: string, { argument, formal }: KnownArgument): string | undefined {
  if (isOneBit(formal.family)) return ONE_BIT.test(number) ? typeText.bitInQuotes(number) : typeText.notABit(number, formal.name);
  const conversion = isVector(formal.family) ? callConversion('integer', formal.family) : undefined;
  const written = formal.family === 'logicVector' || formal.family === 'bitVector' ? numberInBits(number, formal.bits) : undefined;
  const types = { value: number, valueType: FAMILY_NAME.integer, formal: formal.name, formalType: formal.type.name, callee: argument.callee };
  return conversion && argumentText.otherType(types, argumentText.writeNumber(written, conversion(number, widthOf(formal))));
}

function bitLiteralAdvice(literal: string, { argument, formal }: KnownArgument): string | undefined {
  const bit = literal.slice(1, -1);
  if (!isVector(formal.family)) return undefined;
  const isWritten = formal.bits !== undefined && formal.bits > 0 && formal.bits <= MOST_WRITTEN_BITS && ONE_BIT.test(bit);
  const written = isWritten ? `"${bit.padStart(formal.bits ?? 0, '0')}"` : undefined;
  const types = { value: literal, valueType: FAMILY_NAME.logic, formal: formal.name, formalType: formal.type.name, callee: argument.callee };
  return argumentText.otherType(types, argumentText.writeBits(written));
}

function stringAdvice(literal: string, { formal }: KnownArgument): string | undefined {
  const bit = /^"(?<bit>[01])"$/.exec(literal)?.groups?.bit;
  return isOneBit(formal.family) ? typeText.stringToBit(literal, bit) : undefined;
}

/** A literal has no type of its own: the student wrote it another way than its parameter needs. */
function literalHeadline(text: string, type: ValueType | undefined, known: KnownArgument): string | undefined {
  const unquoted = unquotedAdvice(text, known);
  if (unquoted !== undefined) return unquoted;
  if (WHOLE_NUMBER.test(text)) return numberAdvice(text, known);
  if (type?.family === 'character literal') return bitLiteralAdvice(text, known);
  return type?.family === 'string literal' ? stringAdvice(text, known) : undefined;
}

// ------------------------------------------------------------ public

/** The type's family as the file says, else as GHDL names it: of `g(x)`, say. */
function actualFamily(text: string, place: ArgumentErrorPlace): Family {
  const found = typeOfValue(text, place)?.family;
  return found !== undefined && isFamily(found) ? found : familyOfName(ghdlTypeOfActual(place.details ?? []) ?? '');
}

/** The argument's type, by its declared name for one name. */
function actualType(text: string, place: ArgumentErrorPlace): KnownType | undefined {
  const family = actualFamily(text, place);
  const declared = /^\w+$/.test(text) ? knownType(place.declarations.typeAt(text, place.line)) : undefined;
  if (declared?.family === family) return declared;
  return family === 'other' ? undefined : { family, name: FAMILY_NAME[family] };
}

function typeHeadlineOf(known: KnownArgument, place: ArgumentErrorPlace): Advice | undefined {
  const { text } = known.argument.value;
  const valueType = typeOfValue(text, place);
  const literal = literalHeadline(text, valueType, known);
  if (literal !== undefined) return { headline: literal };
  const type = actualType(text, place);
  if (type === undefined || type.family === known.formal.family) return undefined;
  const unfit: UnfitArgument = { ...known, text, type, bits: valueType?.bits, place };
  return RULES.map((rule) => rule(unfit)).find((advice) => advice !== undefined);
}

/** The advice on GHDL's `can't associate …`; undefined for another message, or when the project does not say what the parameter is. */
export function adviseArgumentType(place: ArgumentErrorPlace): Advice | undefined {
  const name = unfitFormal(place.message);
  const known = name === undefined ? undefined : argumentAround(place, place.caret);
  if (known === undefined || known.formal.name.toLowerCase() !== name?.toLowerCase()) return undefined;
  const advice = typeHeadlineOf(known, place);
  return advice && { ...shownArgument(known, place), ...advice };
}
