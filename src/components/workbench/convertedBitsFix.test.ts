// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The number of bits of a converted vector, the step after `to_bitvector` or
 * `to_stdlogicvector` (docs/editor_diagnostics_range_and_type_advice.md § 1.9).
 * Every fixed line here was run in GHDL 6.0.0 with --std=08.
 */

import { describe, expect, test } from 'vitest';
import { adviseLogDiagnostics } from './diagnosticAdvice';
import type { RunSnapshot } from './diagnosticLocation';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const DESIGN = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'entity decoder is port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of decoder is',
  '  signal ABC : bit_vector(2 downto 0);',
  '  signal F : bit_vector(7 downto 0);',
  '  signal one : bit_vector(0 downto 0);',
  '  signal up : std_logic_vector(0 to 5);',
  '  signal wide : bit_vector(39 downto 0);',
];

/** The advice on GHDL's `bound check failure` at `statement`, and that line after its Quick Fix. */
function runAdvice(statement: string, declarations: readonly string[] = []) {
  const lines = [...DESIGN, ...declarations, 'begin', statement, 'end architecture;'];
  const line = lines.length - 1;
  const content = lines.join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'decoder.vhd', content }] };
  const error = { fileId: 'f', line, severity: 'error' as const, message: 'bound check failure', details: [] };
  const [{ advice }] = adviseLogDiagnostics([error], snapshot);
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  const fixed = edit && applyTextEdit(content, edit);
  return { headline: advice?.headline, fixed, fixedLine: fixed?.split('\n').find((text) => text.includes('<=')) };
}

describe('a converted vector of other bits than its target', () => {
  test.each([
    ['too many bits: the lowest ones', 'ABC <= to_bitvector(SW);', 'ABC <= to_bitvector(SW(2 downto 0));'],
    ['too many bits in a slice: its own lowest ones', 'ABC <= to_bitvector(SW(9 downto 4));', 'ABC <= to_bitvector(SW(6 downto 4));'],
    ['too few bits: made as long as the target', 'LEDR <= to_stdlogicvector(F);', 'LEDR <= std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10));'],
    ['too few bits in a slice', 'ABC <= to_bitvector(SW(1 downto 0));', 'ABC <= to_bitvector(std_logic_vector(resize(unsigned(SW(1 downto 0)), 3)));'],
    ['a slice as the target', 'LEDR(3 downto 0) <= to_stdlogicvector(F);', 'LEDR(3 downto 0) <= to_stdlogicvector(F(3 downto 0));'],
    ['parentheses around the value', 'LEDR <= (to_stdlogicvector(F));', 'LEDR <= std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10));'],
    ["the student's own spelling", 'ABC <= To_BitVector(sw); -- low', 'ABC <= To_BitVector(sw(2 downto 0)); -- low'],
    ['more bits than an integer has', 'wide <= to_bitvector(SW);', 'wide <= to_bitvector(std_logic_vector(resize(unsigned(SW), 40)));'],
    ['an ascending vector with too many bits', 'ABC <= to_bitvector(up);', 'ABC <= to_bitvector(std_logic_vector(resize(unsigned(up), 3)));'],
  ])('%s', (_, statement, expected) => {
    expect(runAdvice(statement).fixedLine).toBe(expected);
  });

  test('the headline says which bits it takes, and asks the student to check', () => {
    expect(runAdvice('ABC <= to_bitvector(SW);').headline).toBe(
      '`ABC` has 3 bits but `to_bitvector(SW)` has 10 bits — both sides of an assignment need the same number of bits. ' +
        'For example, take the lowest 3 bits of `SW`: `ABC <= to_bitvector(SW(2 downto 0));` — check that each bit goes where you want it.',
    );
  });

  test('the headline says from and to how many bits it converts, and which become 0', () => {
    expect(runAdvice('LEDR <= to_stdlogicvector(F);').headline).toContain(
      'For example, convert it from 8 to 10 bits with `resize`: `LEDR <= std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10));` — the 2 bits on the left become 0; check that each bit goes where you want it.',
    );
  });

  test('the use clause resize needs is added', () => {
    expect(runAdvice('LEDR <= to_stdlogicvector(F);').fixed).toContain('use ieee.numeric_std.all;');
  });

  test('a component with a port by the same name does not change the bits taken', () => {
    const component = ['  component adder is', '    port (SW : in std_logic_vector(4 downto 1));', '  end component;'];
    expect(runAdvice('ABC <= to_bitvector(SW);', component).fixedLine).toBe('ABC <= to_bitvector(SW(2 downto 0));');
  });

  test('one bit taken is no plural', () => {
    expect(runAdvice('one <= to_bitvector(SW);').headline).toContain('take the lowest bit of `SW`');
  });

  test('one bit added is no plural', () => {
    expect(runAdvice('ABC <= to_bitvector(SW(1 downto 0));').headline).toContain('the bit on the left becomes 0');
  });
});

describe('no Quick Fix', () => {
  test.each([
    ['a condition, whose other value may have failed', `ABC <= to_bitvector(SW) when SW(0) = '1' else "000";`],
    ['a slice with an end that changes', 'LEDR <= to_stdlogicvector(F(i downto 0));'],
    ['a conversion that is part of a longer value', 'LEDR <= to_stdlogicvector(F) & SW(0);'],
    ['the same number of bits', 'ABC <= to_bitvector(SW(2 downto 0));'],
  ])('for %s', (_, statement) => {
    expect(runAdvice(statement).fixedLine).toBeUndefined();
  });

  test("for a function of the student's own by that name", () => {
    const own = ['  function to_bitvector(v : std_logic_vector) return bit_vector is begin return "000"; end function;'];
    expect(runAdvice('ABC <= to_bitvector(SW);', own).fixedLine).toBeUndefined();
  });
});
