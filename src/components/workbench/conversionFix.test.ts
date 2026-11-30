// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The bit/std_logic conversion Quick Fix, from GHDL 6.0.0's measured text to the
 * fixed file: parser, advice and edit together.
 */

import { describe, expect, test } from 'vitest';
import { convertValue } from './conversionFix';
import { adviseDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const HEADER = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'entity hello is port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of hello is',
  '  signal bryter0 : std_logic;',
  '  signal brytere : bit_vector(9 downto 0);',
  '  signal b : bit;',
  '  type switches_t is array (9 downto 0) of std_logic;',
  '  signal own : switches_t;',
  'begin',
];
/** The line of the statement under test. */
const LINE = HEADER.length + 1;

/** The advice on GHDL's `message`, with its column at `at` in `statement` (no tabs before it, or `column` says it). */
function adviceOn(statement: string, message: string, at: string, { column = statement.lastIndexOf(at) + 1, eol = '\n', use = HEADER[1] } = {}) {
  const content = [HEADER[0], use, ...HEADER.slice(2), statement, 'end architecture;'].join(eol);
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'hello.vhdl', content }] };
  const parsed = parseDiagnostics(`hello.vhdl:${LINE}:${column}:error: ${message}`);
  const [advised] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  const fix = advised.advice?.fix;
  const edit = fix && quickFixEdit(content, fix, LINE);
  const fixed = edit && applyTextEdit(content, edit);
  return { message: advised.message, advice: advised.advice, content, fixed, fixedLine: fixed?.split(eol)[LINE - 1] };
}

describe('the conversion Quick Fix', () => {
  test.each([
    ['  LEDR <= brytere;', '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere', '  LEDR <= to_stdlogicvector(brytere);'],
    ['  LEDR <= brytere;', '"brytere" with type array type "STD_LOGIC_VECTOR"', 'brytere', '  LEDR <= to_stdlogicvector(brytere);'],
    ['  brytere  <= sw;', '"sw" with type array type "bit_vector"', 'sw', '  brytere  <= to_bitvector(sw);'],
    ['  brytere  <= (sw);', '"sw" with type array type "bit_vector"', 'sw', '  brytere  <= to_bitvector(sw);'],
    ['  LEDR <= ((brytere));', '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere', '  LEDR <= to_stdlogicvector(brytere);'],
    ['  b <= bryter0;', '"bryter0" with type bit', 'bryter0', '  b <= to_bit(bryter0);'],
    ['  LEDR(0) <= b;', '"b" with type STD_ULOGIC', 'b', '  LEDR(0) <= to_stdulogic(b);'],
    ["  LEDR <= brytere when b = '1' else SW; -- brytere", '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere when', "  LEDR <= to_stdlogicvector(brytere) when b = '1' else SW; -- brytere"],
  ])('%s', (statement, mismatch, at, expected) => {
    const { message, advice, fixedLine } = adviceOn(statement, `can't match ${mismatch}`, at);
    expect(message).toBe(`can't match ${mismatch}`);
    expect(advice?.headline).toContain('convert it');
    expect(fixedLine).toBe(expected);
  });

  test('keeps the tab, the line endings and the rest of the file', () => {
    // Measured: GHDL counts the tab as 8 columns, so `sw` is at column 23.
    const { content, fixed } = adviceOn('\t  brytere  <= sw;', `can't match "sw" with type array type "bit_vector"`, 'sw', { column: 23, eol: '\r\n' });
    expect(fixed).toBe(content.replace('<= sw;', '<= to_bitvector(sw);'));
  });

  test.each([
    ['part of a longer value', '  LEDR <= brytere & SW;', '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere'],
    ['part of a longer value in parentheses', '  LEDR <= (brytere) & (SW);', '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere'],
    ['a port map', '  u1 : entity work.sub port map (a => brytere);', '"brytere" with type array type "STD_ULOGIC_VECTOR"', 'brytere'],
    ['one bit assigned to a vector', '  LEDR <= b;', '"b" with type array type "STD_ULOGIC_VECTOR"', 'b'],
    ["the student's own array type", '  brytere <= own;', '"own" with type array type "bit_vector"', 'own'],
    ['another number of bits', '  brytere(4 downto 0) <= SW;', '"SW" with type array type "bit_vector"', 'SW'],
  ])('is not offered for %s', (_, statement, mismatch, at) => {
    expect(adviceOn(statement, `can't match ${mismatch}`, at).advice?.fix).toBeUndefined();
  });
});

describe('the use clause and the conversion', () => {
  test.each([
    ['use ieee.std_logic_1164.std_logic_vector;', false],
    ['use ieee.std_logic_1164.std_logic_vector, ieee.std_logic_1164.to_bitvector;', true],
    ['use ieee.std_logic_1164.ALL;', true],
    ['-- the entity is in another file', true],
  ])('`%s`: offered %s', (use, offered) => {
    const { advice } = adviceOn('  brytere <= SW;', `can't match "SW" with type array type "bit_vector"`, 'SW', { use });
    expect(advice?.headline).toContain('convert it');
    expect(advice?.fix !== undefined).toBe(offered);
  });
});

describe('convertValue', () => {
  const conversion = { written: 'sw', start: 11, conversion: 'to_bitvector(sw)' };

  test('leaves the caret after the conversion', () => {
    const edit = convertValue('brytere <= sw;', 1, conversion);
    expect(edit?.caret).toBe('brytere <= to_bitvector(sw)'.length);
  });

  test.each(['brytere <= swx;', 'brytere <=  sw;', 'brytere <= to_bitvector(sw);', '-- brytere <= sw;', ''])('does nothing once the line is `%s`', (line) => {
    expect(convertValue(line, 1, conversion)).toBeUndefined();
  });
});
