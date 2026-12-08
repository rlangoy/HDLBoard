// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The few VHDL types a testbench template knows how to give a value. Pure. */

const SCALAR_TYPES: ReadonlySet<string> = new Set(['std_logic', 'std_ulogic', 'bit']);
const VECTOR_TYPES: ReadonlySet<string> = new Set(['std_logic_vector', 'std_ulogic_vector', 'bit_vector', 'unsigned', 'signed']);

/** What a generic with no default gets in the testbench, by type, until the student sets it. */
const STAND_IN: ReadonlyMap<string, string> = new Map([
  ['integer', '1'],
  ['natural', '1'],
  ['positive', '1'],
  ['boolean', 'false'],
  ['time', '10 ns'],
]);

const STANDARD_LIBRARIES: ReadonlySet<string> = new Set(['ieee', 'std']);

/**
 * The type mark of a subtype, lower case and without a standard library's prefix:
 * `ieee.numeric_std.unsigned(3 downto 0)` is `unsigned`. '' for a type of another library
 * (`work.pkg.bit`), which only shares a standard type's name.
 */
export function typeMark(subtype: string): string {
  const names = (/^[\w.]+/.exec(subtype)?.[0] ?? '').toLowerCase().split('.');
  const isStandard = names.length === 1 || STANDARD_LIBRARIES.has(names[0]);
  return isStandard ? names[names.length - 1] : '';
}

/** Whether a signal can be declared with this subtype: a vector type needs its range. */
export function isConstrained(subtype: string): boolean {
  return !VECTOR_TYPES.has(typeMark(subtype)) || subtype.includes('(');
}

/**
 * A range constraint (`bit range '1' to '1'`, `integer range 5 to 10`) may rule a value out,
 * so a scalar type gets one only as a bare type mark, and a vector only with its index range.
 */
const isBareTypeMark = (subtype: string): boolean => /^[\w.]+$/.test(subtype);
const hasIndexRange = (subtype: string): boolean => /^[\w.]+\s*\(/.test(subtype);

/** All zeros for a bit or vector type, so an input starts at a known value; `undefined` when zero may not be legal. */
export function zeroValue(subtype: string): string | undefined {
  const mark = typeMark(subtype);
  if (SCALAR_TYPES.has(mark) && isBareTypeMark(subtype)) return "'0'";
  return VECTOR_TYPES.has(mark) && hasIndexRange(subtype) ? "(others => '0')" : undefined;
}

/** A legal value for a generic the design gives no default, or `undefined` when none is sure to be. */
export function standInValue(subtype: string): string | undefined {
  const standIn = isBareTypeMark(subtype) ? STAND_IN.get(typeMark(subtype)) : undefined;
  return standIn ?? zeroValue(subtype);
}
