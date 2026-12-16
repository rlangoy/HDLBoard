// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Quick Fixes that calculate in the target's bits, from GHDL's measured text to the
 * fixed line (docs/editor_diagnostics_range_and_type_advice.md § 1.5). Every fixed line
 * here compiles and runs with GHDL 6.0.0.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, adviseLogDiagnostics } from './diagnosticAdvice';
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
  '  signal count : unsigned(3 downto 0);',
  '  signal level : signed(3 downto 0);',
  '  signal total : unsigned(9 downto 0);',
  '  signal sized : std_logic_vector(N - 1 downto 0);',
  '  signal n : integer;',
  '  signal step : natural;',
  'begin',
];
const STATEMENT_LINE = DESIGN.length + 1;
const VECTOR = 'array type "STD_ULOGIC_VECTOR"';

function snapshotWith(statement: string): { content: string; snapshot: RunSnapshot } {
  const content = [...DESIGN, statement, 'end architecture;'].join('\n');
  return { content, snapshot: { files: [{ id: 'f', name: 'MyTest.vhd', content }] } };
}

/** GHDL's message on `statement`, at the column of `at` in its value, and what the advice makes of it. */
function adviceOn(statement: string, message: string, at: string) {
  const { content, snapshot } = snapshotWith(statement);
  const column = statement.indexOf(at, statement.indexOf('<=') + 2) + 1;
  const parsed = parseDiagnostics(`MyTest.vhd:${STATEMENT_LINE}:${column}:error: ${message}`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  const edit = advice?.fix && quickFixEdit(content, advice.fix, STATEMENT_LINE);
  const fixedLine = edit && applyTextEdit(content, edit).split('\n')[STATEMENT_LINE - 1];
  return { headline: advice?.headline, fixedLine };
}

/** GHDL names the operator at its caret; `operator` is the first one after `<=`. */
const noOperator = (statement: string, operator: string) =>
  adviceOn(statement, `no function declarations for operator "${operator}"`, operator);
const cantMatch = (statement: string, name: string) => adviceOn(statement, `can't match "${name}" with type ${VECTOR}`, name);

describe('a calculation with vectors into a longer vector', () => {
  test('each number gets the 10 bits of LEDR before they are added, so 15 + 15 is 30, not 14', () => {
    const { fixedLine } = noOperator('    LEDR <= SW(3 downto 0) + SW(7 downto 4);', '+');
    expect(fixedLine).toBe('    LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10));');
  });

  test('the message says the calculation is done in the bits of the target', () => {
    const { headline } = noOperator('LEDR <= SW(3 downto 0) + SW(7 downto 4);', '+');
    expect(headline).toContain('calculate with `unsigned` in the 10 bits of `LEDR`: `std_logic_vector(resize(');
  });

  test.each([
    ['-', 'LEDR <= SW(3 downto 0) - SW(7 downto 4);', 'LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) - resize(unsigned(SW(7 downto 4)), 10));'],
    ['*', 'LEDR <= count * 3;', 'LEDR <= std_logic_vector(resize(count * 3, 10));'],
    ['-', 'LEDR <= SW(3 downto 0) - 1;', 'LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) - 1);'],
    ['*', 'LEDR <= SW(3 downto 0) * SW(7 downto 4);', 'LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)) * unsigned(SW(7 downto 4)), 10));'],
    ['/', 'LEDR <= SW(7 downto 4) / SW(3 downto 0);', 'LEDR <= std_logic_vector(resize(unsigned(SW(7 downto 4)), 10) / resize(unsigned(SW(3 downto 0)), 10));'],
    ['mod', 'LEDR <= SW(7 downto 4) mod SW(3 downto 0);', 'LEDR <= std_logic_vector(resize(unsigned(SW(7 downto 4)), 10) mod resize(unsigned(SW(3 downto 0)), 10));'],
    ['rem', 'LEDR <= SW(7 downto 4) rem 3;', 'LEDR <= std_logic_vector(resize(unsigned(SW(7 downto 4)), 10) rem 3);'],
    ['*', 'LEDR <= SW(3 downto 0) * SW(7 downto 4) + 1;', 'LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)) * unsigned(SW(7 downto 4)), 10) + 1);'],
    ['+', 'LEDR <= SW(3 downto 0) + SW(7 downto 4) + SW(9 downto 8);', 'LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10) + resize(unsigned(SW(9 downto 8)), 10));'],
  ])('%s: %s', (operator, statement, fixed) => {
    expect(noOperator(statement, operator).fixedLine).toBe(fixed);
  });

  test('a sum inside a calculation that already has 10 bits is widened too, the 10-bit operand stays', () => {
    const { fixedLine } = noOperator('LEDR <= SW(3 downto 0) + SW(7 downto 4) + SW;', '+');
    expect(fixedLine).toBe('LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10) + unsigned(SW));');
  });

  test('into an unsigned, nothing is converted back', () => {
    const { fixedLine } = noOperator('total <= SW(3 downto 0) + SW(7 downto 4);', '+');
    expect(fixedLine).toBe('total <= resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10);');
  });

  test('with a signed number, the vector is read as a signed one and both are sign-extended', () => {
    const { fixedLine } = noOperator('LEDR <= SW(3 downto 0) + level;', '+');
    expect(fixedLine).toBe('LEDR <= std_logic_vector(resize(signed(SW(3 downto 0)), 10) + resize(level, 10));');
  });

  test('a target whose number of bits is set by a generic gets the calculation as before, unwidened (§ 3)', () => {
    const { fixedLine } = noOperator('sized <= SW(3 downto 0) + SW(7 downto 4);', '+');
    expect(fixedLine).toBe('sized <= std_logic_vector(unsigned(SW(3 downto 0)) + unsigned(SW(7 downto 4)));');
  });

  test('a number that cannot be below 0 is added as it is', () => {
    const { fixedLine } = noOperator('LEDR <= SW(3 downto 0) + step;', '+');
    expect(fixedLine).toBe('LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + step);');
  });

  // With as many bits nothing is widened: each vector is made an `unsigned` as written (§ 1.15).
  test('a target with as many bits as the calculation gets each vector converted, not widened', () => {
    const { headline } = noOperator('LEDR(3 downto 0) <= SW(3 downto 0) + SW(7 downto 4);', '+');
    expect(headline).toContain('`std_logic_vector(unsigned(SW(3 downto 0)) + unsigned(SW(7 downto 4)))`');
  });
});

describe('an unsigned or signed calculation into a longer std_logic_vector', () => {
  test.each([
    ['+', 'LEDR <= count + count;', 'LEDR <= std_logic_vector(resize(count, 10) + resize(count, 10));'],
    ['-', 'LEDR <= -level;', 'LEDR <= std_logic_vector(-resize(level, 10));'],
    ['abs', 'LEDR <= abs level;', 'LEDR <= std_logic_vector(abs resize(level, 10));'],
  ])('%s: %s', (operator, statement, fixed) => {
    expect(noOperator(statement, operator).fixedLine).toBe(fixed);
  });

  test('the message says the value is resized to the bits of the target', () => {
    expect(noOperator('LEDR <= count + count;', '+').headline).toBe(
      '`count + count` is an `unsigned`, but `LEDR` is a `std_logic_vector` — convert it, with `resize` to its 10 bits: `std_logic_vector(resize(count, 10) + resize(count, 10))`.',
    );
  });
});

describe('a shorter number assigned by name', () => {
  test.each([
    ['LEDR <= count;', 'count', 'LEDR <= std_logic_vector(resize(count, 10));'],
    ['LEDR <= level;', 'level', 'LEDR <= std_logic_vector(resize(level, 10));'],
  ])('%s', (statement, name, fixed) => {
    expect(cantMatch(statement, name).fixedLine).toBe(fixed);
  });

  test('the message shows the same conversion as the Quick Fix', () => {
    expect(cantMatch('LEDR <= count;', 'count').headline).toContain('with `resize` to its 10 bits: `std_logic_vector(resize(count, 10))`');
  });
});

describe('calculations that cannot be widened keep the message without a Quick Fix', () => {
  test.each([
    ['a product with a number the vector cannot hold, which numeric_std cuts', 'LEDR <= count * 16;', '*'],
    ['a sum inside a product, whose carry would be lost', 'LEDR <= (SW(3 downto 0) + SW(7 downto 4)) * count;', '+'],
    ['a value with more bits than the target', 'LEDR(3 downto 0) <= SW(4 downto 0) + 1;', '+'],
    ['a natural, whose values the target does not hold', 'LEDR(3 downto 0) <= SW(3 downto 0) mod (step - SW(9 downto 8));', 'mod'],
    ['the same in a sum that already has the target’s bits', 'LEDR(3 downto 0) <= SW(3 downto 0) mod (step - SW(3 downto 0) + (SW(1 downto 0) + SW(1 downto 0)));', 'mod'],
    ['a number that does not fit in the target, which would wrap before the mod', 'LEDR(3 downto 0) <= SW(3 downto 0) mod (16 - SW(9 downto 8));', 'mod'],
    ['an integer that may be below 0, which stops the run next to an unsigned', 'LEDR <= SW(3 downto 0) + n;', '+'],
    ['the same with as many bits as the target', 'LEDR <= SW + n;', '+'],
    ['an unsigned name and a number that may be below 0', 'LEDR <= count - n;', '-'],
    ['a number that may not fit in a vector whose bits a generic sets', 'sized <= sized * 2;', '*'],
  ])('%s', (_, statement, operator) => {
    const { headline, fixedLine } = noOperator(statement, operator);
    expect([headline !== undefined, fixedLine]).toEqual([true, undefined]);
  });
});

describe('what the message adds when there is no Quick Fix', () => {
  test('a number that may be below 0 is named', () => {
    expect(noOperator('LEDR <= SW(3 downto 0) + n;', '+').headline).toMatch(
      /`n` may be below 0, and an `unsigned` calculates only with a `natural` — make `n` one\.$/,
    );
  });

  test('a number that numeric_std would cut is named', () => {
    expect(noOperator('LEDR <= count * 16;', '*').headline).toMatch(/numeric_std first cuts `16` to the 4 bits of `count`, and it may not fit\.$/);
  });

  test('a value that keeps another number of bits says so', () => {
    expect(noOperator('LEDR <= (SW(3 downto 0) + SW(7 downto 4)) * count;', '+').headline).toMatch(/It has 8 bits, but `LEDR` has 10\.$/);
  });
});

describe('a bound check failure when the run assigns a shorter calculation', () => {
  function runAdvice(statement: string): string | undefined {
    const { snapshot } = snapshotWith(statement);
    const error = { fileId: 'f', line: STATEMENT_LINE, severity: 'error' as const, message: 'bound check failure', details: [] };
    return adviseLogDiagnostics([error], snapshot)[0].advice?.headline;
  }

  test('the example widens each number, not the sum', () => {
    expect(runAdvice('total <= count + count;')).toContain(': `total <= resize(count, 10) + resize(count, 10);`');
  });

  test('no example with a number that numeric_std cuts', () => {
    expect(runAdvice('total <= count * 16;')).not.toContain('For example');
  });

  test('no example with a number that numeric_std cuts inside a call', () => {
    expect(runAdvice('total <= unsigned(count * 16);')).not.toContain('For example');
  });

  test('no example when a call adds inside, for its sum wraps before the resize', () => {
    expect(runAdvice('total <= unsigned(count + count);')).not.toContain('For example');
  });

  test('no example when the carry inside cannot be kept', () => {
    expect(runAdvice('total <= (count + count) * count;')).not.toContain('For example');
  });
});
