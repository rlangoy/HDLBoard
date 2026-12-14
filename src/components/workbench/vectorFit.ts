// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A vector made as long as its target, for every standard vector type: `SW` into 3 bits
 * is `SW(2 downto 0)`, `count` into 10 bits `resize(count, 10)`. Conversions written
 * around it stay: `unsigned(SW(2 downto 0))`. Every way is tried in order, and the first
 * that can be written in the file is taken. Measured on GHDL 6.0.0
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.10). Pure.
 */

import { assignedSlot, slotFix, type AssignmentPlace, type Rewritten, type ValueSlot } from './assignmentFix';
import type { QuickFix } from './diagnosticAdvice';
import { isFamily, typeOfValue } from './operationTypes';
import {
  BIT_VECTOR_CONVERSIONS,
  callConversion,
  familyOfName,
  INTEGER_BITS,
  NUMERIC_FAMILIES,
  sameBitsConversion,
  VECTOR_FAMILIES,
  type Family,
} from './typeFamilies';
import { resizedCalculation } from './valueRewrite';
import {
  isPlainVector,
  keepsWidth,
  lowestBits,
  namedParts,
  widthOf,
  withoutOuterParentheses,
  type ValueAssignment,
} from './vhdlExpression';

/**
 * What happens to the bits: the lowest ones of `vector` are taken; a number is read and
 * written again; `resize` makes it longer, with zeros or copies of the sign bit, or cuts
 * it; every number of a calculation is made longer first; or zeros are put in front.
 */
export type FitKind = 'lowestBits' | 'throughInteger' | 'resizedWithZeros' | 'resizedWithSign' | 'longerCalculation' | 'cut' | 'zerosInFront';

/** A value, its own number of bits and its target's, which differ. */
export interface BitMismatch {
  readonly value: string;
  readonly valueBits: number;
  readonly targetBits: number;
}

export interface FittedVector extends BitMismatch {
  readonly kind: FitKind;
  /** The vector whose bits are taken or read, without the conversions around it. */
  readonly vector: string;
  /** The new value. */
  readonly text: string;
  readonly fix: QuickFix;
}

/** `std_logic_vector(resize(u, 8))` is a `resize(u, 8)` in one conversion. */
interface Conversion {
  readonly fn: string;
  readonly result: Family;
}

/** A value taken apart: the vector inside, and the conversions around it, the innermost first. */
interface ConvertedVector {
  readonly vector: string;
  readonly family: Family;
  readonly conversions: readonly Conversion[];
}

/** A vector to make as long as the target, in its file. */
interface FitRequest extends ConvertedVector, BitMismatch {
  readonly wanted: Family;
  readonly place: AssignmentPlace;
}

type Fitted = Pick<FittedVector, 'kind' | 'text'>;
type FitRule = (request: FitRequest) => Fitted | undefined;

/** What `resize` puts in front of a shorter number. */
const LONGER_NUMBER: Readonly<Partial<Record<Family, FitKind>>> = { unsigned: 'resizedWithZeros', signed: 'resizedWithSign' };

const UNUSED_WIDTH = '';
/** A longer row of zeros cannot be read, nor counted by the student. */
const MOST_ZEROS = 32;

// ------------------------------------------------------------ the conversions around a vector

/** `to_bitvector(SW)` as its function and argument, when the function only changes the type. */
function conversionIn(value: string, { declarations }: AssignmentPlace): (Conversion & { readonly argument: string }) | undefined {
  const [part] = namedParts(value);
  if (part?.whole.text !== value) return undefined;
  const name = part.name.text.toLowerCase();
  if (!keepsWidth(name, declarations)) return undefined;
  return { fn: part.name.text, result: BIT_VECTOR_CONVERSIONS.get(name) ?? familyOfName(name), argument: part.inside.text };
}

function takenApart(value: string, place: AssignmentPlace): ConvertedVector | undefined {
  const inner = withoutOuterParentheses(value);
  const conversion = conversionIn(inner, place);
  if (conversion !== undefined) {
    const { fn, result, argument } = conversion;
    const inside = takenApart(argument, place);
    return inside && { ...inside, conversions: [...inside.conversions, { fn, result }] };
  }
  const family = typeOfValue(inner, place)?.family;
  return family !== undefined && isFamily(family) && VECTOR_FAMILIES.has(family) ? { vector: inner, family, conversions: [] } : undefined;
}

function converted(vector: string, conversions: readonly Conversion[]): string {
  return conversions.reduce((inside, { fn }) => `${fn}(${inside})`, vector);
}

function isLonger({ valueBits, targetBits }: BitMismatch): boolean {
  return targetBits > valueBits;
}

// ------------------------------------------------------------ the ways to fit

const lowBits: FitRule = (request) => {
  const { vector, conversions, targetBits, place } = request;
  const lowest = isLonger(request) ? undefined : lowestBits(vector, targetBits, place);
  return lowest === undefined ? undefined : { kind: 'lowestBits', text: converted(lowest, conversions) };
};

/** A `bit_vector` has no `resize`, and three conversions to get one would hide what happens. */
const bitsWithZeros: FitRule = (request) => {
  const isOnlyBits = request.family === 'bitVector' && request.conversions.length === 0;
  return isOnlyBits ? zerosInFront(request) : undefined;
};

/** A `std_logic_vector` on its own is read as a whole number (§ 1.6), when an `integer` can hold it. */
const throughInteger: FitRule = (request) => {
  const isShortEnough = isLonger(request) && request.valueBits <= INTEGER_BITS;
  if (!isShortEnough || !isOnlyLogicVector(request)) return undefined;
  const number = callConversion('logicVector', 'integer')?.(request.vector, UNUSED_WIDTH);
  const text = number && callConversion('integer', 'logicVector')?.(number, String(request.targetBits));
  return text ? { kind: 'throughInteger', text } : undefined;
};

function isOnlyLogicVector({ vector, family, conversions }: ConvertedVector): boolean {
  return family === 'logicVector' && conversions.length === 0 && isPlainVector(vector);
}

/** `v(i + 7 downto i)`, `ram(i)`: of `signed` ones, `resize` would keep the sign bit and not the lowest bits. */
function isPartOfVector(vector: string, { line, declarations }: AssignmentPlace): boolean {
  const [part] = namedParts(vector);
  return part?.whole.text === vector && declarations.typeAt(part.name.text, line)?.kind === 'vector';
}

/** What a `resize` written as `text` does to `number`: alone, or to each number of a calculation. */
function resizeKind(request: FitRequest, resized: { readonly text: string; readonly number: string; readonly type: Family }): FitKind {
  if (!isLonger(request)) return 'cut';
  const isOneNumber = resized.text === `resize(${resized.number}, ${request.targetBits})`;
  return (isOneNumber ? LONGER_NUMBER[resized.type] : undefined) ?? 'longerCalculation';
}

/**
 * `resize` of the outermost `unsigned` or `signed`, so that the number as written keeps its
 * value: `resize(signed(u), 10)`, for the student may mean the bits of `u` to have a sign.
 */
const resizedNumber: FitRule = (request) => {
  const { vector, family, conversions, targetBits, place } = request;
  const types = [family, ...conversions.map(({ result }) => result)];
  const outermost = types.map((type) => NUMERIC_FAMILIES.has(type)).lastIndexOf(true);
  if (outermost < 0) return undefined;
  const number = converted(vector, conversions.slice(0, outermost));
  const text = resizedCalculation({ ...place, value: number }, targetBits);
  const keepsSignBit = types[outermost] === 'signed' && !isLonger(request) && isPartOfVector(vector, place);
  if (text === undefined || keepsSignBit) return undefined;
  const kind = resizeKind(request, { text, number, type: types[outermost] });
  return { kind, text: converted(text, conversions.slice(outermost)) };
};

/** A vector of bits is made an `unsigned` to get a `resize`. */
const throughUnsigned: FitRule = (request) => {
  const { vector, family, conversions, targetBits } = request;
  if ([family, ...conversions.map(({ result }) => result)].some((type) => NUMERIC_FAMILIES.has(type))) return undefined;
  const number = sameBitsConversion(family, 'unsigned')?.(vector, UNUSED_WIDTH);
  const text = number && sameBitsConversion('unsigned', request.wanted)?.(`resize(${number}, ${targetBits})`, UNUSED_WIDTH);
  return text ? { kind: isLonger(request) ? 'resizedWithZeros' : 'cut', text } : undefined;
};

/** Needs no package: the way left when the file uses std_logic_arith. */
const zerosInFront: FitRule = (request) => {
  const { vector, conversions, valueBits, targetBits } = request;
  const missing = targetBits - valueBits;
  if (missing <= 0 || missing > MOST_ZEROS || request.wanted === 'signed' || !isPlainVector(vector)) return undefined;
  return { kind: 'zerosInFront', text: `"${'0'.repeat(missing)}" & ${converted(vector, conversions)}` };
};

const RULES: readonly FitRule[] = [lowBits, bitsWithZeros, throughInteger, resizedNumber, throughUnsigned, zerosInFront];

// ------------------------------------------------------------ public

/** The number of bits of a value, as far as the file says. */
export function bitsOfValue(value: string, place: AssignmentPlace): number | undefined {
  return widthOf(value, place.line, place.declarations) ?? typeOfValue(value, place)?.bits;
}

/** The numbers of bits of a value and of its place, when both are known, not 0, and differ. */
function mismatchOf(value: string, targetBits: number | undefined, place: AssignmentPlace): BitMismatch | undefined {
  const valueBits = bitsOfValue(value, place);
  return valueBits && targetBits && valueBits !== targetBits ? { value, valueBits, targetBits } : undefined;
}

/**
 * A value that has the type `wanted` but other bits than `slot` needs, made to fit it, with
 * the Quick Fix that writes it there.
 */
export function fitSlot({ text: value, wanted }: Rewritten, slot: ValueSlot, place: AssignmentPlace): FittedVector | undefined {
  const mismatch = mismatchOf(value, slot.bits, place);
  const parts = takenApart(value, place);
  if (mismatch === undefined || parts === undefined) return undefined;
  for (const rule of RULES) {
    const fitted = rule({ ...parts, ...mismatch, wanted, place });
    const fix = fitted && slotFix({ text: fitted.text, wanted }, slot, place);
    if (fitted !== undefined && fix !== undefined) return { ...fitted, ...mismatch, vector: parts.vector, fix };
  }
  return undefined;
}

/** `fitSlot` for an assigned value, made as long as its target. */
export function fitVector(value: Rewritten, assignment: ValueAssignment, place: AssignmentPlace): FittedVector | undefined {
  return fitSlot(value, assignedSlot(assignment, place), place);
}
