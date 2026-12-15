// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The VHDL types a beginner meets, grouped into families by what converts to what,
 * and the conversion to write between two of them. Measured on GHDL 6.0.0
 * (docs/editor_diagnostics_range_and_type_advice.md). Pure data and lookups.
 */

import type { DeclaredRange, ObjectType } from './vhdlDeclarations';

/** The most bits whose numbers all fit in an `integer`, also as an `unsigned`. */
export const INTEGER_BITS = 31;

export type Family = 'logicVector' | 'unsigned' | 'signed' | 'integer' | 'logic' | 'bit' | 'bitVector' | 'boolean' | 'other';

const FAMILY_OF_NAME: Readonly<Record<string, Family>> = {
  std_logic_vector: 'logicVector',
  std_ulogic_vector: 'logicVector',
  unsigned: 'unsigned',
  unresolved_unsigned: 'unsigned',
  signed: 'signed',
  unresolved_signed: 'signed',
  integer: 'integer',
  natural: 'integer',
  positive: 'integer',
  std_logic: 'logic',
  std_ulogic: 'logic',
  bit: 'bit',
  bit_vector: 'bitVector',
  boolean: 'boolean',
};

/** How the advice names a family when the student's own name for the type is not known. */
export const FAMILY_NAME: Readonly<Record<Family, string>> = {
  logicVector: 'std_logic_vector',
  unsigned: 'unsigned',
  signed: 'signed',
  integer: 'integer',
  logic: 'std_logic',
  bit: 'bit',
  bitVector: 'bit_vector',
  boolean: 'boolean',
  other: 'other type',
};

export const VECTOR_FAMILIES: ReadonlySet<Family> = new Set(['logicVector', 'unsigned', 'signed', 'bitVector']);
export const ONE_BIT_FAMILIES: ReadonlySet<Family> = new Set(['logic', 'bit']);
/** The vectors that are numbers, with numeric_std's arithmetic. */
export const NUMERIC_FAMILIES: ReadonlySet<Family> = new Set(['unsigned', 'signed']);

/** What one element of a vector is. */
const ELEMENT: Readonly<Partial<Record<Family, Family>>> = {
  logicVector: 'logic',
  unsigned: 'logic',
  signed: 'logic',
  bitVector: 'bit',
};

/**
 * Bit strings longer than this are not written out in advice: no student types one, and
 * a width read from code that does not compile may be too large to write at all.
 */
export const MOST_WRITTEN_BITS = 64;

/** The values a single bit of each type can have, as a character literal: `'X'` is no `bit`. */
const BIT_LITERALS: Readonly<Partial<Record<Family, RegExp>>> = {
  bit: /^'[01]'$/,
  // Character literals are case-sensitive: `'x'` is no std_logic.
  logic: /^'[UX01ZWLH-]'$/,
};

/** Whether `literal`, a character literal such as `'1'`, is a value of the single bit `family`. */
export function isBitLiteral(literal: string, family: Family): boolean {
  return BIT_LITERALS[family]?.test(literal) ?? false;
}

export function elementOf(vector: Family): Family | undefined {
  return ELEMENT[vector];
}

/** A type as the advice talks about it: its family and the name the student wrote. */
export interface KnownType {
  readonly family: Family;
  readonly name: string;
  readonly range?: DeclaredRange;
}

export function familyOfName(name: string): Family {
  return FAMILY_OF_NAME[name.toLowerCase()] ?? 'other';
}

/** The family of a type by its own name or, for a subtype, the one it is a subtype of. */
function familyOfType(type: Exclude<ObjectType, { kind: 'enumeration' }>): Family {
  return familyOfName(type.kind === 'scalar' ? type.name : (type.base ?? type.name));
}

export function knownType(type: ObjectType | undefined): KnownType | undefined {
  if (type === undefined || type.kind === 'enumeration') return undefined;
  if (type.kind === 'number') return { family: 'integer', name: type.name, range: type.range };
  const family = familyOfType(type);
  if (type.kind === 'vector') return { family: family === 'other' ? 'logicVector' : family, name: type.name, range: type.range };
  return family === 'other' ? undefined : { family, name: type.name };
}

/** The family of a standard type or a subtype of one; undefined for a new type, which has no operators or conversions of theirs. */
export function standardFamily(type: ObjectType | undefined): Family | undefined {
  if (type === undefined || type.kind === 'enumeration') return undefined;
  const family = familyOfType(type);
  return family === 'other' ? undefined : family;
}

// ------------------------------------------------------------ conversions

/** `width` is for a conversion from a number, which has no number of bits of its own. */
export type Conversion = (value: string, width: string) => string;

/**
 * Calls that keep every 0 and 1 and are the only conversion between their two types,
 * so they can be written for the student. (A bit type has no `X` or `Z`: its
 * conversions make them 0.) Not between `unsigned` and `signed`: the same bits are
 * then another number.
 */
const SAME_BITS: Readonly<Record<string, Conversion | undefined>> = {
  'logicVector>unsigned': (v) => `unsigned(${v})`,
  'logicVector>signed': (v) => `signed(${v})`,
  'unsigned>logicVector': (v) => `std_logic_vector(${v})`,
  'signed>logicVector': (v) => `std_logic_vector(${v})`,
  'logic>bit': (v) => `to_bit(${v})`,
  'bit>logic': (v) => `to_stdulogic(${v})`,
  'bitVector>logicVector': (v) => `to_stdlogicvector(${v})`,
  'logicVector>bitVector': (v) => `to_bitvector(${v})`,
  // A bit_vector's elements are not an unsigned's: GHDL allows no cast between them.
  'bitVector>unsigned': (v) => `unsigned(to_stdlogicvector(${v}))`,
  'bitVector>signed': (v) => `signed(to_stdlogicvector(${v}))`,
  'unsigned>bitVector': (v) => `to_bitvector(std_logic_vector(${v}))`,
  'signed>bitVector': (v) => `to_bitvector(std_logic_vector(${v}))`,
};

/** std_logic_1164's functions between the two vectors that are only bits, lower case, and what each gives. */
export const BIT_VECTOR_CONVERSIONS: ReadonlyMap<string, Family> = new Map([
  ['to_bitvector', 'bitVector'],
  ['to_stdlogicvector', 'logicVector'],
]);

/** Calls that change what the value means, or need a choice only the student can make. */
const OTHER_CALLS: Readonly<Record<string, Conversion | undefined>> = {
  'integer>logicVector': (v, w) => `std_logic_vector(to_unsigned(${v}, ${w}))`,
  'integer>unsigned': (v, w) => `to_unsigned(${v}, ${w})`,
  'integer>signed': (v, w) => `to_signed(${v}, ${w})`,
  'integer>bitVector': (v, w) => `to_bitvector(std_logic_vector(to_unsigned(${v}, ${w})))`,
  'logicVector>integer': (v) => `to_integer(unsigned(${v}))`,
  'unsigned>integer': (v) => `to_integer(${v})`,
  'signed>integer': (v) => `to_integer(${v})`,
  'bitVector>integer': (v) => `to_integer(unsigned(to_stdlogicvector(${v})))`,
  'unsigned>signed': (v) => `signed(${v})`,
  'signed>unsigned': (v) => `unsigned(${v})`,
};

/** Not calls, so right only around one name that is the whole value. */
const CONDITIONS: Readonly<Record<string, Conversion | undefined>> = {
  'logic>boolean': (v) => `${v} = '1'`,
  'logic>integer': (v) => `1 when ${v} = '1' else 0`,
  'boolean>logic': (v) => `'1' when ${v} else '0'`,
};

/** Looks up a conversion between two families. */
export type ConversionLookup = (from: Family, to: Family) => Conversion | undefined;

export function sameBitsConversion(from: Family, to: Family): Conversion | undefined {
  return SAME_BITS[`${from}>${to}`];
}

/** A conversion that can be written around any expression. */
export function callConversion(from: Family, to: Family): Conversion | undefined {
  return sameBitsConversion(from, to) ?? OTHER_CALLS[`${from}>${to}`];
}

/** How to convert one name. */
export function conversionBetween(from: Family, to: Family): Conversion | undefined {
  return callConversion(from, to) ?? CONDITIONS[`${from}>${to}`];
}
