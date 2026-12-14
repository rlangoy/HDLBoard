// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An argument of another type than its parameter or port, from GHDL 6.0.0's text to the
 * fixed file (docs/editor_diagnostics_range_and_type_advice.md § 1.12). The messages and
 * their columns are GHDL's, and the fixed lines were run with --std=08.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { isMuted } from './diagnosticStore';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const USES = ['library ieee;', 'use ieee.std_logic_1164.all;', 'use ieee.numeric_std.all;'];
const FILE = [
  ...USES,
  'entity sub is',
  '  port (a : in std_logic_vector(2 downto 0); y : out std_logic_vector(2 downto 0); en : in std_logic);',
  'end entity;',
  ...USES,
  'entity top is end entity;',
  'architecture rtl of top is',
  '  function f (a : std_logic_vector(2 downto 0)) return std_logic_vector is begin return a; end function;',
  '  function wide (a : std_logic_vector(9 downto 0)) return std_logic_vector is begin return a; end function;',
  '  function number (n : integer) return integer is begin return n; end function;',
  '  function one (b : std_logic) return std_logic is begin return b; end function;',
  '  function yes (b : boolean) return std_logic is begin return one(b); end function;',
  '  function bits (b : bit_vector(2 downto 0)) return bit_vector is begin return b; end function;',
  '  function num (a : unsigned(2 downto 0)) return unsigned is begin return a; end function;',
  '  procedure p (a : in std_logic_vector(2 downto 0); signal q : out std_logic_vector(2 downto 0)) is begin q <= a; end procedure;',
  '  signal sel : std_logic; signal bt : bit; signal ok : boolean;',
  '  signal l3 : std_logic_vector(2 downto 0);',
  '  signal u10 : unsigned(9 downto 0);',
  '  signal u3 : unsigned(2 downto 0);',
  '  signal s3 : signed(2 downto 0);',
  '  signal b3 : bit_vector(2 downto 0);',
  '  signal i : integer;',
  '  constant C3 : unsigned(2 downto 0) := "101";',
  'begin',
];

/** The interface GHDL names for a parameter or port of the design. */
type Formal = `constant interface "${string}"` | `signal interface "${string}"` | `port "${string}"`;

/** GHDL's lines on an argument that does not fit, when its parameter is declared in `declaredIn`. */
function ghdlErrors(place: string, formal: Formal, declaredIn: string): string {
  const header = `top.vhd:${FILE.length + 1}:8:error: cannot match function "f" with actuals`;
  return [
    ...(formal.startsWith('constant') ? [header] : []),
    `${place}:error: can't associate "x" with ${formal}`,
    `${place}:error: (type of "x" is integer)`,
    `${declaredIn}:2:13:error: (type of ${formal} is a subtype of STD_ULOGIC_VECTOR)`,
  ].join('\n');
}

const NO_OTHER_FILE = '';

/** The advice on GHDL's errors about the argument at `at` in `statement`, and the statement after the Quick Fix. */
function adviceOn(statement: string, [at, formal]: readonly [string, Formal], otherFile = NO_OTHER_FILE) {
  const content = [...FILE, statement, 'end architecture;'].join('\n');
  const before = statement.slice(0, statement.lastIndexOf(at)).split('\n');
  const line = FILE.length + before.length;
  const place = `top.vhd:${line}:${before[before.length - 1].length + 1}`;
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'top.vhd', content }, { id: 'o', name: 'other.vhd', content: otherFile }] };
  const output = ghdlErrors(place, formal, otherFile === NO_OTHER_FILE ? 'top.vhd' : 'other.vhd');
  const advised = adviseDiagnostics(locateDiagnostics(parseDiagnostics(output), snapshot, snapshot.files), snapshot);
  const shown = advised.filter((diagnostic) => !isMuted(diagnostic));
  const advice = advised.find(({ message }) => message.startsWith("can't associate"))?.advice;
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  const fixed = edit && applyTextEdit(content, edit).split('\n').slice(FILE.length, -1).join('\n');
  return { advice, headline: advice?.headline, fixed, shown, content, line };
}

const A: Formal = 'constant interface "a"';
const B: Formal = 'constant interface "b"';

describe('an argument of another type than its parameter', () => {
  test('the message says both types, the conversion, and what it has not fixed', () => {
    expect(adviceOn('l3 <= f(u10);', ['u10', A]).headline).toBe(
      '`u10` is an `unsigned`, but parameter `a` of `f` is a `std_logic_vector` — convert it: `std_logic_vector(u10)`. It has 10 bits, but `a` has 3.',
    );
  });

  test.each<[string, [string, Formal], string]>([
    ['l3 <= f(u10);', ['u10', A], 'l3 <= f(std_logic_vector(u10));'],
    ['l3 <= f(a => s3);', ['s3', A], 'l3 <= f(a => std_logic_vector(s3));'],
    ['l3 <= f(b3);', ['b3', A], 'l3 <= f(to_stdlogicvector(b3));'],
    ['l3 <= f(u3 + 1);', ['u3', A], 'l3 <= f(std_logic_vector(u3 + 1));'],
    ['l3 <= f(\n  u3\n);', ['u3', A], 'l3 <= f(\n  std_logic_vector(u3)\n);'],
    ['u3 <= num(l3);', ['l3', A], 'u3 <= num(unsigned(l3));'],
    ['b3 <= bits(l3);', ['l3', B], 'b3 <= bits(to_bitvector(l3));'],
    ['i <= number(l3);', ['l3', 'constant interface "n"'], 'i <= number(to_integer(unsigned(l3)));'],
    ['sel <= one(bt);', ['bt', B], 'sel <= one(to_stdulogic(bt));'],
    ['sel <= yes(sel);', ['sel', B], "sel <= yes(sel = '1');"],
    ['sel <= yes(sel and l3(0));', ['sel and', B], "sel <= yes((sel and l3(0)) = '1');"],
    ['p(u3, l3);', ['u3', A], 'p(std_logic_vector(u3), l3);'],
    ['u1 : entity work.sub port map (a => u3);', ['u3', 'port "a"'], 'u1 : entity work.sub port map (a => std_logic_vector(u3));'],
    ['u1 : entity work.sub port map (u3);', ['u3', 'port "a"'], 'u1 : entity work.sub port map (std_logic_vector(u3));'],
    ['u1 : entity work.sub port map (en => bt);', ['bt', 'port "en"'], 'u1 : entity work.sub port map (en => to_stdulogic(bt));'],
  ])('`%s` gets a Quick Fix', (statement, argument, fixed) => {
    expect(adviceOn(statement, argument).fixed).toBe(fixed);
  });

  test('a shorter number is made longer in the same step', () => {
    expect(adviceOn('x <= wide(u3);', ['u3', A]).fixed).toBe('x <= wide(std_logic_vector(resize(u3, 10)));');
  });

  test.each([
    ['in a process', 'process (all) begin\n  l3 <= f(u10);\nend process;'],
    ['one of two values', "l3 <= f(u10) when sel = '1' else l3;"],
  ])('%s, which the next run may not read, the bits are fitted at once', (_, statement) => {
    const { headline, fixed } = adviceOn(statement, ['u10', A]);
    expect(fixed).toContain('f(std_logic_vector(u10(2 downto 0)))');
    expect(headline).toContain('the other 7 bits are left out');
  });

  test('a sum that may wrap before it is made a number gets no Quick Fix, as when it is assigned', () => {
    const { advice } = adviceOn('i <= number(u3 + u3);', ['u3 +', 'constant interface "n"']);
    expect(advice?.headline).toContain('convert it');
    expect(advice?.fix).toBeUndefined();
  });

  test('a slice outside its vector gets no Quick Fix: cutting it would hide that', () => {
    const { advice } = adviceOn('process (all) begin\n  l3 <= f(u10(12 downto 3));\nend process;', ['u10(', A]);
    expect(advice?.headline).toContain('convert it');
    expect(advice?.fix).toBeUndefined();
  });
});

describe('a single bit and a vector', () => {
  test.each<[string, [string, Formal], string]>([
    ['l3 <= f(sel);', ['sel', A], '`"00" & sel`'],
    ['b3 <= bits(sel);', ['sel', B], '`"00" & to_bit(sel)`'],
    ['sel <= one(l3);', ['l3', B], 'pick one bit of it, for example `l3(0)`'],
    ['sel <= one(b3);', ['b3', B], 'for example `to_stdulogic(b3(0))`'],
    ["l3 <= f('1');", ["'1'", A], 'write every bit: `"001"`'],
    ['sel <= one("1");', ['"1"', B], "`'1'`"],
    ['sel <= one(1);', ['1)', B], "`'1'`, not `1`"],
    ['l3 <= f(5);', ['5', A], 'write its bits, `"101"`'],
    ['sel <= one(ok);', ['ok', B], "first give a `std_logic` signal the value `'1' when ok else '0'`"],
    ["sel <= yes('1');", ["'1'", B], "Parameter `b` of `yes` is a `boolean`, so write `true`, not `'1'`."],
    ['sel <= yes(0);', ['0)', B], 'write `false`, not `0`'],
    ['i <= number("101");', ['"101"', 'constant interface "n"'], 'write `5`, not `"101"`'],
  ])('`%s` is explained, and the student chooses', (statement, argument, expected) => {
    const { advice, headline } = adviceOn(statement, argument);
    expect(headline).toContain(expected);
    expect(advice?.fix).toBeUndefined();
  });
});

test.each(['sel', "'1'", '0'])('a parameter with a reversed range has no bits: `%s` gets no example', (argument) => {
  const other = 'package tools is\n  function h (a : std_logic_vector(0 downto 2)) return std_logic_vector;\nend package;';
  const { advice, headline } = adviceOn(`l3 <= h(${argument});`, [argument, A], other);
  expect(headline).toContain('parameter `a` of `h`');
  expect(headline).not.toContain('"');
  expect(advice?.fix).toBeUndefined();
});

describe('an output', () => {
  test("is converted on the port's side", () => {
    const { headline, fixed } = adviceOn('u1 : entity work.sub port map (y => u3);', ['u3', 'port "y"']);
    expect(fixed).toBe('u1 : entity work.sub port map (unsigned(y) => u3);');
    expect(headline).toContain("`y` is an output, so convert it on the port's side: `unsigned(y) => u3`");
  });

  test.each<[string, string, [string, Formal]]>([
    ['a constant cannot be driven', 'u1 : entity work.sub port map (y => C3);', ['C3', 'port "y"']],
    ['a calculation neither', 'u1 : entity work.sub port map (y => u3 + 1);', ['u3', 'port "y"']],
    ['with other bits it would not run', 'u1 : entity work.sub port map (y => u10);', ['u10', 'port "y"']],
    ['a `signal` parameter takes no conversion', 'p(l3, u3);', ['u3', 'signal interface "q"']],
  ])('%s: no Quick Fix', (_, statement, argument) => {
    const { advice } = adviceOn(statement, argument);
    expect(advice?.headline).toBeDefined();
    expect(advice?.fix).toBeUndefined();
  });

  test('its Quick Fix is gone when it is connected to something else', () => {
    const { advice, content, line } = adviceOn('u1 : entity work.sub port map (y => u3);', ['u3', 'port "y"']);
    expect(advice?.fix && quickFixEdit(content.replace('y => u3', 'y => l3'), advice.fix, line)).toBeUndefined();
  });
});

describe('one mistake is one message', () => {
  test("GHDL's `cannot match function` is only in the tooltip", () => {
    expect(adviceOn('l3 <= f(u3);', ['u3', A]).shown).toHaveLength(1);
  });

  test("so is the parameter's type, on a line of another file", () => {
    const other = 'package tools is\n  function h (a : std_logic_vector(2 downto 0)) return std_logic_vector;\nend package;';
    const { shown, fixed } = adviceOn('l3 <= h(u3);', ['u3', A], other);
    expect(shown).toHaveLength(1);
    expect(fixed).toBe('l3 <= h(std_logic_vector(u3));');
  });

  test('without advice nothing is hidden', () => {
    expect(adviceOn('l3 <= unknown(u3);', ['u3', A]).shown).toHaveLength(2);
  });

  test.each([
    ['a calculation', 'l3 <= f(l3 + 1);', '+', 'l3 <= f(std_logic_vector(unsigned(l3) + 1));'],
    ['a comparison', 'sel <= yes(l3 = 1);', '=', 'sel <= yes(l3 = "001");'],
  ])('%s without a type is explained by its operator, as the parameter needs it', (...[, statement, operator, fixed]) => {
    const content = [...FILE, statement, 'end architecture;'].join('\n');
    const line = FILE.length + 1;
    const output = [
      `top.vhd:${line}:${statement.indexOf(` ${operator} `) + 2}:error: no function declarations for operator "${operator}"`,
      `top.vhd:${line}:8:error: cannot match function "f" with actuals`,
      `top.vhd:${line}:9:error: can't associate operator "${operator}" with constant interface "a"`,
      'top.vhd:12:15:error: (type of constant interface "a" is a subtype of STD_ULOGIC_VECTOR)',
    ];
    const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'top.vhd', content }] };
    const shown = adviseDiagnostics(locateDiagnostics(parseDiagnostics(output.join('\n')), snapshot, snapshot.files), snapshot).filter((d) => !isMuted(d));
    expect(shown).toHaveLength(1);
    const fix = shown[0].advice?.fix;
    const edit = fix && quickFixEdit(content, fix, line);
    expect(edit && applyTextEdit(content, edit)).toContain(fixed);
  });
});
