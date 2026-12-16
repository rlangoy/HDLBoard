// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * GHDL's `no function declarations for operator`, from its measured text to the
 * fixed line: parser, advice and Quick Fix together. Every fixed line here
 * compiles with GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.3).
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, type QuickFix } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixTitle } from './diagnosticText';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const NUMERIC_STD = 'use ieee.numeric_std.all;';
const DECLARATIONS = [
  'entity hello is port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of hello is',
  '  type memory_t is array (0 to 3) of std_logic_vector(9 downto 0);',
  '  type own_t is array (9 downto 0) of std_logic;',
  '  subtype count_t is unsigned(9 downto 0);',
  '  signal test, brytere : bit_vector(9 downto 0);',
  '  signal count, other : unsigned(9 downto 0);',
  '  signal total : count_t;',
  '  signal level : signed(9 downto 0);',
  '  signal n : integer;',
  '  signal wide : unsigned(31 downto 0);',
  '  signal b : bit;',
  '  signal l : std_logic;',
  '  signal memory : memory_t;',
  '  signal own : own_t;',
  'begin',
];

interface Case {
  readonly statement: string;
  readonly operator: string;
  readonly use?: string;
}

/** The file with the Quick Fix made, when there is one. */
function fixedFile(content: string, fix: QuickFix | undefined, line: number) {
  const edit = fix && quickFixEdit(content, fix, line);
  if (edit === undefined) return {};
  const fixed = applyTextEdit(content, edit);
  // A new `use` clause moves the statement down; it stays right above the last line.
  return { fixed, caret: edit.caret, fixedLine: fixed.split('\n').at(-2) };
}

/** The advice on `statement`, with GHDL's column at the first ` operator ` of its value (or at the value's start). */
function adviceOn({ statement, operator, use = NUMERIC_STD }: Case) {
  const lines = ['library ieee;', 'use ieee.std_logic_1164.all;', use, ...DECLARATIONS, statement];
  const content = [...lines, 'end architecture;'].join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'hello.vhdl', content }] };
  const column = statement.indexOf(`${operator} `, statement.indexOf('<=') + 2) + 1;
  const parsed = parseDiagnostics(`hello.vhdl:${lines.length}:${column}:error: no function declarations for operator "${operator}"`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  const title = advice?.fix && quickFixTitle(advice.fix);
  return { content, headline: advice?.headline, title, ...fixedFile(content, advice?.fix, lines.length) };
}

describe('an operator whose result is of another type than the target', () => {
  test('the rotated bit_vector: the message says which type it has, and the fix converts it', () => {
    const { headline, fixedLine } = adviceOn({ statement: '    LEDR <= (test ror 1); -- Rotate right', operator: 'ror' });
    expect(headline).toBe('`test ror 1` is a `bit_vector`, but `LEDR` is a `std_logic_vector` — convert it: `to_stdlogicvector(test ror 1)`.');
    expect(fixedLine).toBe('    LEDR <= to_stdlogicvector(test ror 1); -- Rotate right');
  });

  test.each([
    ['sla', 'LEDR <= test sla n;', 'LEDR <= to_stdlogicvector(test sla n);'],
    ['rol', 'brytere <= SW rol 1;', 'brytere <= to_bitvector(SW rol 1);'],
    ['not', 'LEDR <= not test;', 'LEDR <= to_stdlogicvector(not test);'],
    ['xor', 'LEDR <= test xor brytere;', 'LEDR <= to_stdlogicvector(test xor brytere);'],
    ['and', 'LEDR(0) <= b and test(3);', 'LEDR(0) <= to_stdulogic(b and test(3));'],
    ['or', "b <= l or '1';", "b <= to_bit(l or '1');"],
    ['+', 'LEDR <= count + 1;', 'LEDR <= std_logic_vector(count + 1);'],
    ['+', 'LEDR <= total + 1;', 'LEDR <= std_logic_vector(total + 1);'],
    ['mod', 'LEDR <= count mod other;', 'LEDR <= std_logic_vector(count mod other);'],
    ['-', 'LEDR <= - level;', 'LEDR <= std_logic_vector(- level);'],
    ['and', 'count <= SW and memory(1);', 'count <= unsigned(SW and memory(1));'],
    ['+', "LEDR <= count + 1 when l = '1' else SW;", "LEDR <= std_logic_vector(count + 1) when l = '1' else SW;"],
    ['&', 'LEDR <= test(4 downto 0) & test(9 downto 5);', 'LEDR <= to_stdlogicvector(test(4 downto 0) & test(9 downto 5));'],
  ])('`%s` in `%s`', (operator, statement, expected) => {
    expect(adviceOn({ statement, operator }).fixedLine).toBe(expected);
  });
});

describe('operands of different types', () => {
  test.each([
    ['and', 'LEDR <= SW and test;', 'LEDR <= SW and to_stdlogicvector(test);'],
    ['and', 'LEDR <= SW and (test ror 1);', 'LEDR <= SW and to_stdlogicvector(test ror 1);'],
    ['and', 'brytere <= SW and test;', 'brytere <= to_bitvector(SW) and test;'],
    ['and', 'LEDR <= SW and b;', 'LEDR <= SW and to_stdulogic(b);'],
    ['xor', 'LEDR <= SW xor count xor test;', 'LEDR <= SW xor std_logic_vector(count) xor to_stdlogicvector(test);'],
    ['ror', 'LEDR <= (SW and test) ror 1;', 'LEDR <= (SW and to_stdlogicvector(test)) ror 1;'],
    // Only a bit_vector has `sra`, so the conversion goes in front of it.
    ['sra', 'brytere <= SW sra 1;', 'brytere <= to_bitvector(SW) sra 1;'],
    // Measured: `std_logic_vector(a & b)` is ambiguous beside an array of vectors (memory_t).
    ['&', 'LEDR <= count(4 downto 0) & count(9 downto 5);', 'LEDR <= std_logic_vector(count(4 downto 0)) & std_logic_vector(count(9 downto 5));'],
  ])('`%s` in `%s`', (operator, statement, expected) => {
    expect(adviceOn({ statement, operator }).fixedLine).toBe(expected);
  });
});

describe('a calculation with vectors', () => {
  test.each([
    // `LEDR <= SW + 1;` is converted by the advice on vectors of bits (vectorCalculationAdvice.test.ts).
    ['+', 'LEDR <= SW + count - 1;', 'LEDR <= std_logic_vector(unsigned(SW) + count - 1);'],
    ['-', 'LEDR <= SW - level;', 'LEDR <= std_logic_vector(signed(SW) - level);'],
    ['+', 'level <= SW + 1;', 'level <= signed(SW) + 1;'],
    ['+', 'LEDR <= test + 1;', 'LEDR <= std_logic_vector(unsigned(to_stdlogicvector(test)) + 1);'],
    ['+', 'brytere <= test + 1;', 'brytere <= to_bitvector(std_logic_vector(unsigned(to_stdlogicvector(test)) + 1));'],
  ])('`%s` in `%s`', (operator, statement, expected) => {
    expect(adviceOn({ statement, operator }).fixedLine).toBe(expected);
  });

  test('the message names the type to calculate with', () => {
    expect(adviceOn({ statement: 'LEDR <= SW - level;', operator: '-' }).headline).toContain('calculate with `signed`');
  });
});

describe('a number of places to shift that is not an integer', () => {
  test('the message says what the shift needs', () => {
    const { headline, fixedLine } = adviceOn({ statement: 'LEDR <= "0000000001" rol SW;', operator: 'rol' });
    expect(headline).toBe('`rol` needs an `integer` as the number of places, but `SW` is a `std_logic_vector` — convert it: `to_integer(unsigned(SW))`.');
    expect(fixedLine).toBe('LEDR <= "0000000001" rol to_integer(unsigned(SW));');
  });

  test.each([
    ['rol', 'LEDR <= "0000000001" rol count;', 'LEDR <= "0000000001" rol to_integer(count);'],
    ['rol', 'LEDR <= "0000000001" rol level;', 'LEDR <= "0000000001" rol to_integer(level);'],
    ['rol', 'LEDR <= "0000000001" rol test;', 'LEDR <= "0000000001" rol to_integer(unsigned(to_stdlogicvector(test)));'],
    ['sll', 'LEDR <= SW sll (SW(3 downto 0));', 'LEDR <= SW sll to_integer(unsigned(SW(3 downto 0)));'],
    ['rol', 'brytere <= "0000000001" rol SW;', 'brytere <= "0000000001" rol to_integer(unsigned(SW));'],
    ['rol', 'LEDR <= SW and ("0000000001" rol SW);', 'LEDR <= SW and ("0000000001" rol to_integer(unsigned(SW)));'],
    ['srl', 'brytere <= test srl resize(count, 4);', 'brytere <= test srl to_integer(resize(count, 4));'],
    // The result needs a conversion too.
    ['sla', 'LEDR <= test sla SW;', 'LEDR <= to_stdlogicvector(test sla to_integer(unsigned(SW)));'],
    ['ror', 'LEDR <= count ror other;', 'LEDR <= std_logic_vector(count ror to_integer(other));'],
  ])('`%s` in `%s`', (operator, statement, expected) => {
    expect(adviceOn({ statement, operator }).fixedLine).toBe(expected);
  });

  test.each([
    ['a single bit', 'rol', 'LEDR <= "0000000001" rol SW(0);'],
    ['a literal with a shift std_logic_vector does not have', 'sla', 'LEDR <= "0000000001" sla SW;'],
  ])('nothing is suggested for %s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator }).headline).toBeUndefined();
  });

  test('a number of places that may not fit in an integer gets no Quick Fix', () => {
    const { headline, fixedLine } = adviceOn({ statement: 'LEDR <= "0000000001" rol wide;', operator: 'rol' });
    expect(headline).toContain('`to_integer(wide)`');
    expect(fixedLine).toBeUndefined();
  });

  test('a literal with another number of bits than the target gets no Quick Fix', () => {
    const { headline, fixedLine } = adviceOn({ statement: 'LEDR <= "0001" rol SW;', operator: 'rol' });
    expect(headline).toContain('`to_integer(unsigned(SW))`');
    expect(fixedLine).toBeUndefined();
  });
});

describe('a conversion from a package the file does not use', () => {
  const statement = 'LEDR <= "0000000001" rol SW;';

  test('one Quick Fix makes both changes', () => {
    const { content, fixed, title } = adviceOn({ statement, operator: 'rol', use: '' });
    expect(title).toBe('Convert it and add `use ieee.numeric_std.all;`');
    expect(fixed).toBe(
      content
        .replace('use ieee.std_logic_1164.all;\n', `use ieee.std_logic_1164.all;\n${NUMERIC_STD}\n`)
        .replace('rol SW;', 'rol to_integer(unsigned(SW));'),
    );
  });

  test('the caret is after the conversion', () => {
    const { fixed, caret } = adviceOn({ statement, operator: 'rol', use: '' });
    expect(fixed?.slice(0, caret).endsWith('rol to_integer(unsigned(SW))')).toBe(true);
  });

  test('no clause is added when the package is used, or is not needed', () => {
    expect(adviceOn({ statement, operator: 'rol' }).title).not.toContain('add');
    expect(adviceOn({ statement: 'LEDR <= test ror 1;', operator: 'ror', use: '' }).title).not.toContain('add');
  });
});

describe('the message without a Quick Fix', () => {
  test.each([
    ['more bits than the target', '*', 'LEDR <= count * other;', '`std_logic_vector(count * other)`'],
    ['fewer bits in the target', 'ror', 'LEDR(3 downto 0) <= test ror 1;', '`to_stdlogicvector(test ror 1)`'],
    ['a result that may have wrapped', '+', 'n <= count + 1;', '`to_integer(count + 1)`'],
    ['a number, which may be negative', '+', 'LEDR <= n + 1;', '`std_logic_vector(to_unsigned(n + 1, 10))`'],
  ])('%s', (...[, operator, statement, conversion]) => {
    const { headline, fixedLine } = adviceOn({ statement, operator });
    expect(headline).toContain(conversion);
    expect(fixedLine).toBeUndefined();
  });

  test.each([
    ['a package whose `unsigned` is another type', 'use ieee.std_logic_arith.all;'],
    ['the bits version of numeric_std', 'use ieee.numeric_bit.all;'],
    ['a use clause without the function', 'use ieee.numeric_std.signed;'],
  ])('%s', (_, use) => {
    // Into an `unsigned`, which the advice on vectors of bits does not cast to, the conversion is the advice.
    expect(adviceOn({ statement: 'count <= SW + 1;', operator: '+', use }).fixedLine).toBeUndefined();
  });
});

describe('no conversion is suggested', () => {
  test.each([
    ['a value that goes on on the next line', 'ror', 'LEDR <= test ror 1'],
    ["the student's own array type as the target", 'ror', 'own <= test ror 1;'],
    ["the student's own array type in the value", 'and', 'LEDR <= own and SW;'],
    ['a shift std_logic_vector does not have', 'sra', 'LEDR <= SW sra 1;'],
    ['a name that is not declared here', 'ror', 'LEDR <= elsewhere ror 1;'],
  ])('%s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator }).headline).toBeUndefined();
  });

  test('an unsigned with a signed: the message names both, only the student knows which to convert', () => {
    const { headline, fixed } = adviceOn({ statement: 'LEDR <= count + level;', operator: '+' });
    expect({ headline, fixed }).toEqual({
      headline: "`count` is an `unsigned` but `level` is a `signed` — `+` needs two values of the same type; convert one of them to the other's type.",
      fixed: undefined,
    });
  });
});

describe('an operator in a condition', () => {
  test('a vector next to a call: the vector becomes the type of the call', () => {
    const { fixedLine } = adviceOn({ statement: "l <= '1' when SW + resize(count, 4) = other else '0';", operator: '+' });
    expect(fixedLine).toBe("l <= '1' when unsigned(SW) + resize(count, 4) = other else '0';");
  });
});

describe('a bit_vector as a number', () => {
  test('compared', () => {
    const { fixedLine } = adviceOn({ statement: "l <= '1' when test = 5 else '0';", operator: '=' });
    expect(fixedLine).toBe(`l <= '1' when test = "0000000101" else '0';`);
  });
});
