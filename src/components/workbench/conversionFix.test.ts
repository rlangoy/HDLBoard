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
  '  subtype tiny is integer range 2 downto 0;',
  '  type flags_t is array (9 downto 0) of bit;',
  '  signal flags : flags_t;',
  '  signal n : integer range 1 to 5;',
  '  type mem_t is array (0 to 3) of std_logic_vector(10 downto 1);',
  '  signal mem : mem_t;',
  '  type ram_t is array (natural range <>) of bit_vector;',
  '  signal ram : ram_t(0 to 3)(7 downto 4);',
  '  signal empty : bit_vector(0 downto 1);',
  '  signal low : bit_vector(2 downto 0);',
  '  signal count : unsigned(3 downto 0);',
  '  signal temp : signed(3 downto 0);',
  '  signal sum : signed(9 downto 0);',
  "  signal circular : std_logic_vector(circle'range);",
  "  signal circle : std_logic_vector(circular'range);",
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
    ['a slice in the wrong direction', '  brytere <= SW(0 to 9);', 'slice with type array type "bit_vector"', '('],
    ['a slice outside its vector', '  brytere <= SW(12 downto 3);', 'slice with type array type "bit_vector"', '('],
    ['a subtype as the slice, which looks like an index', '  b <= SW(tiny);', 'slice with type bit', '('],
  ])('is not offered for %s', (_, statement, mismatch, at) => {
    expect(adviceOn(statement, `can't match ${mismatch}`, at).advice?.fix).toBeUndefined();
  });
});

describe('a conversion to another number of bits', () => {
  const advised = () => adviceOn('  brytere(4 downto 0) <= SW;', `can't match "SW" with type array type "bit_vector"`, 'SW');

  test('is offered: the next run is about the bits', () => {
    expect(advised().fixedLine).toBe('  brytere(4 downto 0) <= to_bitvector(SW);');
  });

  test('says so in the headline', () => {
    expect(advised().advice?.headline).toContain('It has 10 bits, but `brytere(4 downto 0)` has 5.');
  });
});

describe('a slice or one element', () => {
  test.each([
    ['  brytere(2 downto 0) <= SW(2 downto 0);', 'slice with type array type "bit_vector"', '  brytere(2 downto 0) <= to_bitvector(SW(2 downto 0));'],
    ["  brytere <= SW(brytere'range);", 'slice with type array type "bit_vector"', "  brytere <= to_bitvector(SW(brytere'range));"],
    ['  brytere(0) <= SW(0);', 'indexed name with type bit', '  brytere(0) <= to_bit(SW(0));'],
    ['  LEDR(0) <= (brytere(0));', 'indexed name with type STD_ULOGIC', '  LEDR(0) <= to_stdulogic(brytere(0));'],
  ])('%s', (statement, mismatch, expected) => {
    expect(adviceOn(statement, `can't match ${mismatch}`, '(').fixedLine).toBe(expected);
  });

  test('is underlined whole', () => {
    const { advice } = adviceOn('  b <= SW(0);', `can't match indexed name with type bit`, '(');
    expect(advice?.span).toEqual({ start: 7, end: 12 });
  });
});

describe('a conversion function that does not fit', () => {
  const NO_FUNCTION = (fn: string) => `cannot match function "${fn}" with actuals`;

  test.each([
    ['for one bit, of a vector', '  brytere <= to_bit(SW);', NO_FUNCTION('To_bit'), '(', '  brytere <= to_bitvector(SW);'],
    ['for a vector, of one bit', '  b <= to_bitvector(bryter0);', NO_FUNCTION('To_bitvector'), '(', '  b <= to_bit(bryter0);'],
    ['the other way', '  LEDR <= to_bitvector(brytere);', NO_FUNCTION('To_bitvector'), '(', '  LEDR <= to_stdlogicvector(brytere);'],
    ['of the same type', '  brytere <= to_stdlogicvector(SW);', `can't match function call with type array type "bit_vector"`, 'to_', '  brytere <= to_bitvector(SW);'],
    ['a cast', '  brytere <= bit_vector(SW);', 'conversion allowed only between closely related types', '(', '  brytere <= to_bitvector(SW);'],
  ])('%s', (_, statement, message, at, expected) => {
    expect(adviceOn(statement, message, at).fixedLine).toBe(expected);
  });

  test.each([
    ['a cast to another type than the target', '  LEDR <= bit_vector(SW);', 'conversion allowed only between closely related types'],
    ["a cast for a target of the student's own type", '  flags <= bit_vector(SW);', 'conversion allowed only between closely related types'],
    ['a subtype as the slice', '  b <= to_bitvector(SW(tiny));', 'cannot match function "To_bit" with actuals'],
  ])('%s gets no fix', (_, statement, message) => {
    expect(adviceOn(statement, message, '(').fixed).toBeUndefined();
  });

  test('a cast that is part of a longer value is not compared with the target', () => {
    const { advice } = adviceOn('  LEDR <= "00" & std_logic_vector(brytere(7 downto 0));', 'conversion allowed only between closely related types', '(brytere');
    expect(advice?.headline).toBe('A `bit_vector` cannot be cast to `std_logic_vector` — convert it: `to_stdlogicvector(brytere(7 downto 0))`.');
  });

  test('a target without bits gets no number of them', () => {
    const { advice } = adviceOn("  SW(empty'range) <= '1';", `can't match character literal '1' with type array type "STD_ULOGIC_VECTOR"`, "'1'");
    expect(advice?.headline).toContain('write all of its bits');
  });

  test('two declarations that name the range of each other end the search', () => {
    expect(adviceOn('  b <= to_bitvector(circular(0));', 'cannot match function "To_bitvector" with actuals', '(circular').fixed).toBeDefined();
  });

  test('names the function, the value and the one to use', () => {
    expect(adviceOn('  brytere <= to_bit(SW);', NO_FUNCTION('To_bit'), '(').advice?.headline).toBe(
      '`to_bit` does not make a `bit_vector` of `SW`, which is a `std_logic_vector` — use `to_bitvector(SW)`.',
    );
  });
});

describe('examples of one bit have its conversion', () => {
  test.each([
    ['a bit of a vector', '  brytere <= bryter0;', '"bryter0" with type array type "bit_vector"', 'bryter0', '`brytere(0) <= to_bit(bryter0);`'],
    ['a bit of a slice', '  brytere(2 downto 1) <= bryter0;', '"bryter0" with type array type "bit_vector"', 'bryter0', '`brytere(1) <= to_bit(bryter0);`'],
    ['a vector into one bit', '  b <= SW;', '"SW" with type bit', 'SW', '`to_bit(SW(0))`'],
    ["a vector of the student's own, of bits", '  b <= flags;', '"flags" with type bit', 'flags', 'for example `flags(0)`'],
    ['a slice with one end that changes', '  b <= SW(i downto 4);', 'slice with type bit', '(', '`to_bit(SW(4))`'],
    ['a slice whose low end changes', '  b <= SW(9 downto n);', 'slice with type bit', '(', '`to_bit(SW(n))`'],
    ['a word of a memory', '  b <= mem(0);', 'indexed name with type bit', '(', '`to_bit(mem(0)(1))`'],
    ['a word whose range is not read', '  b <= ram(0);', 'indexed name with type bit', '(', "`ram(0)(ram(0)'low)`"],
    ['one element of an aggregate', '  brytere <= (others => bryter0);', '"bryter0" with type bit', 'bryter0', 'a `bit` is needed here — convert it: `to_bit(bryter0)`'],
  ])('%s', (_, statement, mismatch, at, expected) => {
    expect(adviceOn(statement, `can't match ${mismatch}`, at).advice?.headline).toContain(expected);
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

describe('type and bits at once', () => {
  const TYPE = `can't match "SW" with type array type "bit_vector"`;
  const inProcess = '  process (all) begin low <= SW; end process;';

  test('in a process, where the next run may not get to the line', () => {
    expect(adviceOn(inProcess, TYPE, 'SW').fixedLine).toBe('  process (all) begin low <= to_bitvector(SW(2 downto 0)); end process;');
  });

  test('the headline says why it takes fewer bits', () => {
    expect(adviceOn(inProcess, TYPE, 'SW').advice?.headline).toBe(
      '`SW` is a `std_logic_vector`, but `low` is a `bit_vector` — convert it: `to_bitvector(SW(2 downto 0))`. ' +
        '`SW` has 10 bits, but `low` has 3, so the other 7 bits are left out — check that each bit goes where you want it.',
    );
  });

  test('for one of several values', () => {
    expect(adviceOn("  low <= low when b = '1' else SW;", TYPE, 'SW').fixedLine).toBe("  low <= low when b = '1' else to_bitvector(SW(2 downto 0));");
  });

  test('not for a single value with a delay', () => {
    expect(adviceOn('  low <= SW after 5 ns;', TYPE, 'SW').fixedLine).toBe('  low <= to_bitvector(SW) after 5 ns;');
  });
});

describe('between unsigned and signed', () => {
  const NUMERIC = 'use ieee.std_logic_1164.all; use ieee.numeric_std.all;';
  const toSigned = (statement: string) => adviceOn(statement, `can't match "count" with type array type "UNRESOLVED_SIGNED"`, 'count', { use: NUMERIC });

  test('the same bits, with a warning that the number may change', () => {
    expect(toSigned('  temp <= count;').advice?.headline).toContain('`signed(count)`. The same bits may then be another number:');
  });

  test('the Quick Fix converts it', () => {
    expect(toSigned('  temp <= count;').fixedLine).toBe('  temp <= signed(count);');
  });

  test('into more bits every number fits, so there is no warning', () => {
    expect(toSigned('  sum <= count;').advice?.headline).toBe(
      '`count` is an `unsigned`, but `sum` is a `signed` — convert it, with `resize` to its 10 bits: `signed(resize(count, 10))`.',
    );
  });
});

describe('convertValue', () => {
  const conversion = { target: 'brytere', written: 'sw', start: 11, conversion: 'to_bitvector(sw)' };

  test('leaves the caret after the conversion', () => {
    const edit = convertValue('brytere <= sw;', 1, conversion);
    expect(edit?.caret).toBe('brytere <= to_bitvector(sw)'.length);
  });

  test.each(['brytere <= swx;', 'brytere <=  sw;', 'brytere <= to_bitvector(sw);', '-- brytere <= sw;', ''])('does nothing once the line is `%s`', (line) => {
    expect(convertValue(line, 1, conversion)).toBeUndefined();
  });
});
