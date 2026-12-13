// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { typeOfValue } from './operationTypes';
import { VhdlDeclarations } from './vhdlDeclarations';

const LINES = [
  'architecture rtl of e is',
  '  type memory_t is array (0 to 3) of std_logic_vector(7 downto 0);',
  '  type own_t is array (7 downto 0) of std_logic;',
  '  subtype byte_t is std_logic_vector(7 downto 0);',
  '  subtype digit_t is integer range 0 to 9;',
  '  signal a : std_logic_vector(7 downto 0);',
  '  signal a4 : std_logic_vector(3 downto 0);',
  '  signal bv : bit_vector(7 downto 0);',
  '  signal u : unsigned(7 downto 0);',
  '  signal u4 : unsigned(3 downto 0);',
  '  signal s : signed(7 downto 0);',
  '  signal l : std_logic;',
  '  signal b : bit;',
  '  signal p, resize : boolean;',
  '  signal memory : memory_t;',
  '  signal own : own_t;',
  '  signal byte : byte_t;',
  '  signal digit : digit_t;',
  'begin',
];
const PLACE = { line: LINES.length, declarations: new VhdlDeclarations(LINES) };

test("the student's own function hides the library's", () => {
  const lines = [...LINES.slice(0, -1), '  function TO_BITVECTOR(v : std_logic_vector) return bit_vector is', 'begin'];
  const place = { line: lines.length, declarations: new VhdlDeclarations(lines) };
  expect(typeOfValue('to_bitvector(a)', place)).toBeUndefined();
  expect(typeOfValue('to_stdlogicvector(bv)', place)?.family).toBe('logicVector');
});

describe('the type and number of bits of a value', () => {
  test.each([
    ['a', 'logicVector', 8],
    ['byte', 'logicVector', 8],
    ['memory(1)', 'logicVector', 8],
    ['own(1)', 'logic', 1],
    ['bv(1)', 'bit', 1],
    ['u(3 downto 1)', 'unsigned', 3],
    ['digit + 1', 'integer', undefined],
    ['a and l', 'logicVector', 8],
    ["'1' and b", 'bit', 1],
    ['bv xor "00001111"', 'bitVector', 8],
    ['p or p', 'boolean', undefined],
    ['bv sra 1', 'bitVector', 8],
    ['u + u4', 'unsigned', 8],
    ['l + u', 'unsigned', 8],
    ['u * u4', 'unsigned', 12],
    ['u4 * 2', 'unsigned', 8],
    ['u / u4', 'unsigned', 8],
    ['u mod u4', 'unsigned', 4],
    ['10 rem u4', 'unsigned', 4],
    ['- s', 'signed', 8],
    ['a & a4', 'logicVector', 12],
    ['l & a4', 'logicVector', 5],
    ['b & b', 'bitVector', 2],
    ['to_stdlogicvector(bv ror 1)', 'logicVector', 8],
    ["a(bv'range)", 'logicVector', 8],
    ['to_unsigned(digit, 6)', 'unsigned', 6],
    ['shift_left(u4, 1)', 'unsigned', 4],
    ['to_integer(u)', 'integer', undefined],
    ['"0001" rol digit', 'string literal', 4],
    ['a4 and ("0001" rol digit)', 'logicVector', 4],
  ])('`%s` is a %s', (value, family, bits) => {
    const type = typeOfValue(value, PLACE);
    expect([type?.family, type?.family === 'integer' || type?.family === 'boolean' ? undefined : type?.bits]).toEqual([family, bits]);
  });

  test.each([
    ['no operator takes them', ['a and bv', 'a and a4', 'a + 1', 'bv + 1', 'u + s', 'u * l', 'a sra 1', 'a ror u', 'u and 1', 'own ror 1', 'u & s', '- u', 'l ror 1']],
    ['literals alone', ['"01" and "10"', "'1' & '0'", '"01" sla 1']],
    ['a negative number', ['-1', 'u + (-1)']],
    ['a cast the language does not allow', ['unsigned(bv)', 'std_logic_vector(digit)', 'to_bitvector(u)']],
    ['a cast that does not say what its operand is', ['unsigned(a & a4)', 'unsigned(l nand "0101")', 'unsigned(not (l & l))', 'unsigned("01")', 'unsigned(l & ("01" rol 1))']],
    ['not known here', ['elsewhere', 'elsewhere(1)', 'f(a)', 'own', 'memory']],
    ['an object that hides a function', ['resize(u, 4)']],
  ])('%s', (_, values) => {
    for (const value of values) expect(typeOfValue(value, PLACE), value).toBeUndefined();
  });

  test('one operand that has its own type is enough for a cast', () => {
    expect(typeOfValue('unsigned(a and (l & a(6 downto 0)))', PLACE)).toMatchObject({ family: 'unsigned', bits: 8 });
  });
});
