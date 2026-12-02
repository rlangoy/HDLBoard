// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a shorter std_logic_vector into a longer one, through an
 * integer (docs/editor_diagnostics_range_and_type_advice.md § 1.6). Every fixed
 * line here was run in GHDL 6.0.0 with --std=08.
 */

import { describe, expect, test } from 'vitest';
import { adviseLogDiagnostics } from './diagnosticAdvice';
import type { RunSnapshot } from './diagnosticLocation';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const CONTEXT = ['library ieee;', 'use ieee.std_logic_1164.all;', 'use ieee.numeric_std.all;'];
const DESIGN = [
  'entity MyTest is generic (N : integer); port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of MyTest is',
  '  signal wide : std_logic_vector(40 downto 0);',
  '  signal word31 : std_logic_vector(30 downto 0);',
  '  signal word32 : std_logic_vector(31 downto 0);',
  '  signal up : std_logic_vector(0 to 6);',
  '  signal plain : std_ulogic_vector(9 downto 0);',
  '  signal bits : bit_vector(9 downto 0);',
  '  signal sized : std_logic_vector(N - 1 downto 0);',
  '  signal i : integer;',
  'begin',
];

interface Run {
  readonly headline?: string;
  readonly fixed?: string;
}

/** The advice on GHDL's `bound check failure` at `statement`, and the file after its Quick Fix. */
function runAdvice(statement: string, context = CONTEXT): Run {
  const lines = [...context, ...DESIGN, statement, 'end architecture;'];
  const line = lines.length - 1;
  const content = lines.join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'MyTest.vhd', content }] };
  const error = { fileId: 'f', line, severity: 'error' as const, message: 'bound check failure', details: [] };
  const [{ advice }] = adviseLogDiagnostics([error], snapshot);
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  return { headline: advice?.headline, fixed: edit && applyTextEdit(content, edit) };
}

function fixedLine(statement: string): string | undefined {
  return runAdvice(statement).fixed?.split('\n').find((line) => line.includes('<='));
}

describe('a shorter std_logic_vector into a longer one', () => {
  test('LEDR <= SW(9 downto 3) becomes a number written in the 10 bits of LEDR', () => {
    expect(fixedLine('    LEDR <= SW(9 downto 3);')).toBe('    LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10));');
  });

  test('the headline shows the statement and says which bits become 0', () => {
    expect(runAdvice('    LEDR <= SW(9 downto 3);').headline).toBe(
      '`LEDR` has 10 bits but `SW(9 downto 3)` has 7 bits — both sides of an assignment need the same number of bits. ' +
        'Read `SW(9 downto 3)` as a whole number with `to_integer`, and write it in 10 bits with `to_unsigned`: ' +
        '`LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10));` — the 3 bits on the left become 0.',
    );
  });

  test('a file without numeric_std gets its use clause', () => {
    const { fixed } = runAdvice('    LEDR <= SW(9 downto 3);', CONTEXT.slice(0, 2));
    expect(fixed).toContain('use ieee.numeric_std.all;');
  });

  test('a slice target gets its own number of bits', () => {
    expect(fixedLine('    LEDR(9 downto 2) <= SW(5 downto 0);')).toBe('    LEDR(9 downto 2) <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(5 downto 0))), 8));');
  });

  test('a comment after the statement stays', () => {
    expect(fixedLine('    LEDR <= SW(9 downto 3); -- the top switches')).toBe(
      '    LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10)); -- the top switches',
    );
  });

  test('a whole signal with an ascending range is read with its left bit as the highest', () => {
    expect(fixedLine('    LEDR <= up;')).toBe('    LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(up)), 10));');
  });

  test('a std_ulogic_vector target takes the std_logic_vector', () => {
    expect(fixedLine('    plain <= SW(4 downto 0);')).toBe('    plain <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(4 downto 0))), 10));');
  });

  test('31 bits still fit in an integer', () => {
    expect(fixedLine('    wide <= word31;')).toBe('    wide <= std_logic_vector(to_unsigned(to_integer(unsigned(word31)), 41));');
  });
});

describe('no Quick Fix', () => {
  test('for 32 bits, which an integer cannot hold', () => {
    expect(runAdvice('    wide <= word32;').fixed).toBeUndefined();
  });

  test('for a longer value: the low bits stay the example', () => {
    expect(runAdvice('    LEDR(3 downto 0) <= SW;').headline).toContain('For example: `LEDR(3 downto 0) <= SW(3 downto 0);`');
  });

  test('for a longer value, which to_unsigned would cut', () => {
    expect(runAdvice('    LEDR(3 downto 0) <= SW;').fixed).toBeUndefined();
  });

  test('for a value whose number of bits is not known', () => {
    expect(runAdvice('    LEDR <= sized;').fixed).toBeUndefined();
  });

  test('for a slice that may have left its vector', () => {
    expect(runAdvice('    LEDR <= SW(i downto 0);').fixed).toBeUndefined();
  });

  test('for a concatenation, whose type needs its context, so unsigned() cannot be written around it', () => {
    expect(runAdvice('    LEDR(9 downto 2) <= SW(3 downto 0) & SW(9 downto 8);').fixed).toBeUndefined();
  });

  test('for a call, which may fail itself: to_unsigned of a negative i', () => {
    expect(runAdvice('    LEDR <= std_logic_vector(to_unsigned(i, 4));').fixed).toBeUndefined();
  });

  test('for a value in parentheses, which a student does not write here', () => {
    expect(runAdvice('    LEDR <= (SW(9 downto 3));').fixed).toBeUndefined();
  });

  test('for a bit_vector target', () => {
    expect(runAdvice('    bits <= to_bitvector(SW(3 downto 0));').fixed).toBeUndefined();
  });

  test('for a conditional assignment', () => {
    expect(runAdvice("    LEDR <= SW(3 downto 0) when SW(9) = '1' else SW(7 downto 0);").fixed).toBeUndefined();
  });

  test('for an assignment that goes on to the next line', () => {
    expect(runAdvice('    LEDR <= SW(3 downto 0) &').fixed).toBeUndefined();
  });

  test('when std_logic_arith is used, whose unsigned clashes with numeric_std', () => {
    const context = ['library ieee;', 'use ieee.std_logic_1164.all;', 'use ieee.std_logic_arith.all;'];
    expect(runAdvice('    LEDR <= SW(9 downto 3);', context).fixed).toBeUndefined();
  });
});
