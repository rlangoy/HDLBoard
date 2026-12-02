// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Quick Fixes between an `integer` and a vector, from GHDL's measured text to the fixed
 * line (docs/editor_diagnostics_range_and_type_advice.md § 1.4). Every fixed line here
 * compiles and runs with GHDL 6.0.0.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const DESIGN = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'use ieee.numeric_std.all;',
  'entity MyTest is generic (N : integer); port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of MyTest is',
  '  signal sum : integer range 0 to 8;',
  '  signal n : integer;',
  '  signal total : natural;',
  '  signal below : integer range -4 to 3;',
  '  signal bv : bit_vector(3 downto 0);',
  '  signal wide : std_logic_vector(31 downto 0);',
  '  signal count : unsigned(3 downto 0);',
  '  signal level : signed(3 downto 0);',
  '  signal sized : std_logic_vector(N - 1 downto 0);',
  'begin',
];
const STATEMENT_LINE = DESIGN.length + 1;
const VECTOR = 'array type "STD_ULOGIC_VECTOR"';

/** GHDL's message on `statement`, at the column of `at` in it, and what the advice makes of it. */
function adviceOn(statement: string, message: string, at: string) {
  const content = [...DESIGN, statement, 'end architecture;'].join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'MyTest.vhd', content }] };
  const column = statement.indexOf(at, statement.indexOf('<=') + 2) + 1;
  const parsed = parseDiagnostics(`MyTest.vhd:${STATEMENT_LINE}:${column}:error: ${message}`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  const edit = advice?.fix && quickFixEdit(content, advice.fix, STATEMENT_LINE);
  const fixedLine = edit && applyTextEdit(content, edit).split('\n')[STATEMENT_LINE - 1];
  return { headline: advice?.headline, fixedLine };
}

const plus = (statement: string) => adviceOn(statement, 'no function declarations for operator "+"', '+ ');
const cantMatch = (statement: string, name: string, type: string) =>
  adviceOn(statement, `can't match "${name}" with type ${type}`, name);

describe('a calculation with vectors into an integer', () => {
  test('each vector becomes an integer on its own, so 15 + 15 is 30, not 14', () => {
    const { fixedLine } = plus('    sum <= SW(3 downto 0) + SW(7 downto 4);');
    expect(fixedLine).toBe('    sum <= to_integer(unsigned(SW(3 downto 0))) + to_integer(unsigned(SW(7 downto 4)));');
  });

  test('the message names the vector without the operator, not an unsigned next to it', () => {
    expect(plus('sum <= count + SW;').headline).toMatch(/^`SW` is a `std_logic_vector`, which has no `\+`/);
  });

  test('an unsigned and a signed: the message says no + takes both, and each becomes an integer', () => {
    const { headline, fixedLine } = plus('sum <= count + level;');
    expect(headline).toContain('`count` is an `unsigned` and `level` is a `signed`, and no `+` takes both');
    expect(fixedLine).toBe('sum <= to_integer(count) + to_integer(level);');
  });

  test('the message says the target is an integer', () => {
    const { headline } = plus('    sum <= SW(3 downto 0) + SW(7 downto 4);');
    expect(headline).toContain('`sum` is an `integer`, so make each vector an `integer` first');
  });

  test.each([
    ['sum <= SW + 1;', 'sum <= to_integer(unsigned(SW)) + 1;'],
    ['sum <= bv + SW(3 downto 0);', 'sum <= to_integer(unsigned(to_stdlogicvector(bv))) + to_integer(unsigned(SW(3 downto 0)));'],
    ['sum <= SW + (count + count);', 'sum <= to_integer(unsigned(SW)) + (to_integer(count) + to_integer(count));'],
  ])('%s', (statement, fixed) => {
    expect(plus(statement).fixedLine).toBe(fixed);
  });

  test('a vector whose number of bits is not known may not fit in an integer: no Quick Fix', () => {
    expect(plus('sum <= sized + 1;').fixedLine).toBeUndefined();
  });
});

describe('an integer name assigned to a vector', () => {
  test.each([
    ['LEDR <= sum;', 'sum', 'LEDR <= std_logic_vector(to_unsigned(sum, 10));'],
    ['LEDR <= total;', 'total', 'LEDR <= std_logic_vector(to_unsigned(total, 10));'],
    ['LEDR(3 downto 0) <= sum;', 'sum', 'LEDR(3 downto 0) <= std_logic_vector(to_unsigned(sum, 4));'],
  ])('%s', (statement, name, fixed) => {
    expect(cantMatch(statement, name, VECTOR).fixedLine).toBe(fixed);
  });

  test.each([
    ['a plain integer, whose first value is -2147483648', 'LEDR <= n;', 'n'],
    ['a range below 0', 'LEDR <= below;', 'below'],
  ])('%s keeps the message without a Quick Fix', (_, statement, name) => {
    const { headline, fixedLine } = cantMatch(statement, name, VECTOR);
    expect([headline !== undefined, fixedLine]).toEqual([true, undefined]);
  });
});

describe('a vector name assigned to an integer', () => {
  test.each([
    ['sum <= SW;', 'SW', 'sum <= to_integer(unsigned(SW));'],
    ['sum <= bv;', 'bv', 'sum <= to_integer(unsigned(to_stdlogicvector(bv)));'],
  ])('%s', (statement, name, fixed) => {
    expect(cantMatch(statement, name, 'integer').fixedLine).toBe(fixed);
  });

  test('32 bits may not fit in an integer: no Quick Fix', () => {
    expect(cantMatch('sum <= wide;', 'wide', 'integer').fixedLine).toBeUndefined();
  });
});
