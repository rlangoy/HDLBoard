// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An argument with other bits than its parameter or port, from GHDL 6.0.0's text to the
 * fixed file (docs/editor_diagnostics_range_and_type_advice.md § 1.11). The fixed lines
 * were run in GHDL 6.0.0 with --std=08.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, adviseLogDiagnostics, type Advice } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { addToFiles, countSeverities, NO_DIAGNOSTICS } from './diagnosticStore';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const ARGUMENT = "actual constraints don't match formal ones";
const USES = ['library ieee;', 'use ieee.std_logic_1164.all;', 'use ieee.numeric_std.all;'];
const FUNCTION_F = '  function f (a : std_logic_vector(2 downto 0)) return std_logic_vector is begin return a; end function;';
const FILE = [
  ...USES,
  'entity sub is',
  '  port (a : in std_logic_vector(2 downto 0); y : out std_logic_vector(2 downto 0));',
  'end entity;',
  ...USES,
  'entity top is end entity;',
  'architecture rtl of top is',
  FUNCTION_F,
  '  function g (a : unsigned(2 downto 0); b : std_logic_vector(3 downto 0)) return unsigned is begin return a; end function;',
  '  function bits (a : bit_vector(9 downto 0)) return bit_vector is begin return a; end function;',
  '  function any (a : std_logic_vector) return std_logic_vector is begin return a; end function;',
  '  procedure p (a : in std_logic_vector(2 downto 0); signal q : out std_logic_vector(2 downto 0)) is begin q <= a; end procedure;',
  '  procedure v (variable a : in std_logic_vector(2 downto 0)) is begin end procedure;',
  '  procedure s (signal a : in std_logic_vector(2 downto 0)) is begin end procedure;',
  '  signal l10 : std_logic_vector(9 downto 0);',
  '  signal l3 : std_logic_vector(2 downto 0);',
  '  signal l2 : std_logic_vector(1 downto 0);',
  '  signal u10 : unsigned(9 downto 0);',
  '  signal u3 : unsigned(2 downto 0);',
  '  signal b3 : bit_vector(2 downto 0);',
  '  signal i : integer;',
  'begin',
];

interface Design {
  readonly message?: string;
  readonly file?: readonly string[];
  readonly otherFile?: string;
}

/** The advice on GHDL's error at `at` in `statement`, which may be on more lines, and the statement after the Quick Fix. */
function errorAt(statement: string, at: string, { message = ARGUMENT, file = FILE, otherFile }: Design = {}) {
  const content = [...file, statement, 'end architecture;'].join('\n');
  const before = statement.slice(0, statement.lastIndexOf(at)).split('\n');
  const line = file.length + before.length;
  const others = otherFile === undefined ? [] : [{ id: 'o', name: 'other.vhd', content: otherFile }];
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'top.vhd', content }, ...others] };
  const parsed = parseDiagnostics(`top.vhd:${line}:${before[before.length - 1].length + 1}:error: ${message}`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  return { advice, headline: advice?.headline, content, line, fixed: statementAfterFix(advice, { content, line, before: file.length }) };
}

interface FixPlace {
  readonly content: string;
  readonly line: number;
  /** How many lines there are before the statement. */
  readonly before: number;
}

function statementAfterFix(advice: Advice | undefined, { content, line, before }: FixPlace) {
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  return edit && applyTextEdit(content, edit).split('\n').slice(before, -1).join('\n');
}

/** The advice on a run that stops with `bound check failure` at `statement`. */
function runAdvice(statement: string) {
  const content = [...FILE, statement, 'end architecture;'].join('\n');
  const line = FILE.length + 1;
  const error = { fileId: 'f', line, severity: 'error' as const, message: 'bound check failure', details: [] };
  const [{ advice }] = adviseLogDiagnostics([error], { files: [{ id: 'f', name: 'top.vhd', content }] });
  return { advice, headline: advice?.headline, fixed: statementAfterFix(advice, { content, line, before: FILE.length }) };
}

describe('an argument with other bits than its parameter', () => {
  test.each([
    ['l3 <= f(l10);', 'l10', 'l3 <= f(l10(2 downto 0));'],
    ['l3 <= f(l2);', 'l2', 'l3 <= f(std_logic_vector(to_unsigned(to_integer(unsigned(l2)), 3)));'],
    ['l3 <= f(a => l10);', 'l10', 'l3 <= f(a => l10(2 downto 0));'],
    ['u3 <= g(u3, l10);', 'l10', 'u3 <= g(u3, l10(3 downto 0));'],
    ['x <= bits(b3);', 'b3', 'x <= bits("0000000" & b3);'],
    ["l3 <= l3 when f(l10) = \"000\" else l3;", 'l10', "l3 <= l3 when f(l10(2 downto 0)) = \"000\" else l3;"],
    ['l3 <= any(f(l10));', 'l10', 'l3 <= any(f(l10(2 downto 0)));'],
    ['p(l10, l3);', 'l10', 'p(l10(2 downto 0), l3);'],
    ['p(l3, l10);', 'l10', 'p(l3, l10(2 downto 0));'],
    ['l3 <= f(\n  l10\n);', 'l10', 'l3 <= f(\n  l10(2 downto 0)\n);'],
    ['u1 : entity work.sub port map (a => l10, y => l3);', 'l10', 'u1 : entity work.sub port map (a => l10(2 downto 0), y => l3);'],
    ['u1 : entity work.sub port map (l3, l10);', 'l10', 'u1 : entity work.sub port map (l3, l10(2 downto 0));'],
  ])('`%s`, at `%s`', (statement, at, fixed) => {
    expect(errorAt(statement, at).fixed).toBe(fixed);
  });

  test('the headline says what both have, and what happens to the bits', () => {
    expect(errorAt('l3 <= f(l10);', 'l10').headline).toBe(
      '`l10` has 10 bits but parameter `a` of `f` has 3 bits — both need the same number of bits. ' +
        'For example, take the lowest 3 bits of `l10`: `l10(2 downto 0)` — the other 7 bits are left out; check that each bit goes where you want it.',
    );
  });

  test("points at the parameter's declaration", () => {
    expect(errorAt('l3 <= f(l10);', 'l10').advice).toMatchObject({
      relatedLine: FILE.indexOf(FUNCTION_F) + 1,
      relatedNote: 'a is declared here: std_logic_vector(2 downto 0)',
    });
  });

  test.each([
    ['an output that is too short', 'p(l3, l2);', 'l2'],
    ['a `signal` parameter, which takes no expression', 's(l2);', 'l2'],
    ['a `variable` parameter, which takes none either', 'v(l2);', 'l2'],
    ['a literal', 'l3 <= f("1010");', '"1010"'],
  ])('%s gets no Quick Fix, and is still explained', (_, statement, at) => {
    const { advice } = errorAt(statement, at);
    expect(advice?.headline).toContain('both need the same number of bits.');
    expect(advice?.fix).toBeUndefined();
  });

  test('a literal, about which GHDL has two errors, is explained once', () => {
    const content = [...FILE, 'l3 <= f("1010");', 'end architecture;'].join('\n');
    const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'top.vhd', content }] };
    const messages = ['string length does not match that of anonymous integer subtype defined at top.vhd:12:36', ARGUMENT];
    const parsed = parseDiagnostics(messages.map((message) => `top.vhd:${FILE.length + 1}:9:error: ${message}`).join('\n'));
    const { f } = addToFiles(NO_DIAGNOSTICS, adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot));
    expect(countSeverities(f)).toEqual({ errors: 1, warnings: 0 });
  });
});

describe('where the function is declared', () => {
  const inPackage = (bits: number) => `package tools is\n  function h (a : std_logic_vector(${bits} downto 0)) return std_logic_vector;\nend package;`;

  test('in a package in another file', () => {
    expect(errorAt('l3 <= h(l10);', 'l10', { otherFile: inPackage(2) }).fixed).toBe('l3 <= h(l10(2 downto 0));');
  });

  test("the file's own function goes before another file's", () => {
    expect(errorAt('l3 <= f(l10);', 'l10', { otherFile: inPackage(4).replace('h (', 'f (') }).fixed).toBe('l3 <= f(l10(2 downto 0));');
  });

  test('an entity instance has the ports of the entity, and not of a component by its name', () => {
    const component = ['  component far is', '    port (a : in std_logic_vector(1 downto 0));', '  end component;'];
    const file = [...FILE.slice(0, -1), ...component, 'begin'];
    const otherFile = 'entity far is\n  port (a : in std_logic_vector(3 downto 0));\nend entity;';
    expect(errorAt('u1 : entity work.far port map (a => l10);', 'l10', { file, otherFile }).fixed).toBe('u1 : entity work.far port map (a => l10(3 downto 0));');
    expect(errorAt('u1 : far port map (a => l10);', 'l10', { file, otherFile }).fixed).toBe('u1 : far port map (a => l10(1 downto 0));');
  });

  test('a port that cannot be read: nothing is claimed about the ones after it', () => {
    const otherFile = 'entity far is\n  port (/* in */ a : in std_logic_vector(9 downto 0); b : in std_logic_vector(2 downto 0));\nend entity;';
    expect(errorAt('u1 : entity work.far port map (l2, l3);', 'l2', { otherFile }).headline).toBeUndefined();
  });

  test("a package's function, named with its package, is not the file's own", () => {
    expect(errorAt('l3 <= work.tools.f(l10);', 'l10', { otherFile: inPackage(4).replace('h (', 'f (') }).headline).toBeUndefined();
  });

  test('a parameter whose name starts with `signal`', () => {
    const file = [...FILE.slice(0, -1), FUNCTION_F.replace('f (a', 'k (signal_in').replace('return a;', 'return signal_in;'), 'begin'];
    const { headline, fixed } = errorAt('l3 <= k(signal_in => l2);', 'l2', { file });
    expect(headline).toContain('parameter `signal_in` of `k` has 3 bits');
    expect(fixed).toContain('signal_in => std_logic_vector(to_unsigned(');
  });

  test('two functions by one name with other bits: nothing is claimed', () => {
    const file = [...FILE.slice(0, -1), FUNCTION_F.replace('2 downto 0', '4 downto 0'), 'begin'];
    expect(errorAt('l3 <= f(l10);', 'l10', { file }).headline).toBeUndefined();
  });
});

describe('an argument with a conversion or an operator', () => {
  test.each([
    ['l3 <= f(std_logic_vector(u10));', 'l3 <= f(std_logic_vector(u10(2 downto 0)));'],
    ['l3 <= f(l10 and l10);', 'l3 <= f(std_logic_vector(resize(unsigned(l10 and l10), 3)));'],
    ['u3 <= g(u10 + 1, "0000");', 'u3 <= g(resize(u10 + 1, 3), "0000");'],
  ])('`%s` stops the run, which is about the argument and not the target', (statement, fixed) => {
    expect(runAdvice(statement).fixed).toBe(fixed);
  });

  test('a call in a block comment is not the one that failed', () => {
    const { fixed } = runAdvice('l3 <= std_logic_vector(u10); /* l3 <= f(std_logic_vector(u10)); */');
    expect(fixed).toBe('l3 <= std_logic_vector(u10(2 downto 0)); /* l3 <= f(std_logic_vector(u10)); */');
  });

  test('a slice in it that may leave its vector is named too, without a Quick Fix', () => {
    const { advice, headline } = runAdvice('l3 <= f(l10(i + 3 downto i));');
    expect(headline).toContain('must also stay inside `l10`');
    expect(advice?.fix).toBeUndefined();
  });

  test('a `+` of their own may give other bits than the library one, so the target is explained', () => {
    const plus = '  function "+" (x, y : unsigned) return unsigned is begin return resize(x, 10); end function;';
    const content = [...FILE.slice(0, -1), plus, 'begin', 'l3 <= l10 when f(u3 + u3) = l3 else l3;', 'end architecture;'].join('\n');
    const error = { fileId: 'f', line: FILE.length + 2, severity: 'error' as const, message: 'bound check failure', details: [] };
    const [{ advice }] = adviseLogDiagnostics([error], { files: [{ id: 'f', name: 'top.vhd', content }] });
    expect(advice?.headline).not.toContain('u3 + u3');
  });

  test('of a port stops the design as it is put together', () => {
    const statement = 'u1 : entity work.sub port map (a => std_logic_vector(u10), y => l3);';
    const { fixed } = errorAt(statement, '(u10)', { message: 'mismatching vector length; got 10, expect 3' });
    expect(fixed).toBe('u1 : entity work.sub port map (a => std_logic_vector(u10(2 downto 0)), y => l3);');
  });
});

describe('the `use` clause a Quick Fix adds', () => {
  test('goes above the entity, also when an instance starts a line with `entity`', () => {
    const file = FILE.filter((line, i) => i < USES.length + 3 || !line.includes('numeric_std'));
    const top = file.indexOf('entity top is end entity;');
    const { content, advice, line } = errorAt('u1 :\n  entity work.sub\n  port map (a => l2);', 'l2', { file });
    const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
    const fixed = edit ? applyTextEdit(content, edit).split('\n') : [];
    expect(fixed.indexOf('use ieee.numeric_std.all;', USES.length)).toBe(top);
    expect(fixed.at(-2)).toContain('to_unsigned(to_integer(unsigned(l2)), 3)');
  });
});

describe('an old Quick Fix', () => {
  test('is gone when the constant in the type of the parameter changes', () => {
    const counted = FUNCTION_F.replace('2 downto 0', 'N - 1 downto 0');
    const file = FILE.flatMap((line) => (line === FUNCTION_F ? ['  constant N : integer := 3;', counted] : [line]));
    const { advice } = errorAt('l3 <= f(l10);', 'l10', { file });
    expect(advice?.declarationLines).toContain(file.indexOf('  constant N : integer := 3;') + 1);
  });

  test('is gone when the type of the parameter, on a line of its own, changes', () => {
    const file = FILE.flatMap((line) => (line === FUNCTION_F ? FUNCTION_F.split(/(?<=a :)/) : [line]));
    const typeLine = FILE.indexOf(FUNCTION_F) + 2;
    expect(errorAt('l3 <= f(l10);', 'l10', { file }).advice?.declarationLines).toContain(typeLine);
  });

  test('is not made when the argument goes on on the next line', () => {
    const { advice, content, line } = errorAt('l3 <= f(l10\n);', 'l10');
    expect(advice?.fix && quickFixEdit(content, advice.fix, line)).toBeDefined();
    expect(advice?.fix && quickFixEdit(content.replace('f(l10\n)', 'f(l10\n(2 downto 0))'), advice.fix, line)).toBeUndefined();
  });

  test.each([
    ['the function is another one, on the line before', 'l3 <= f(\n  l10);', ['<= f(', '<= any(']],
    ['the argument is for another parameter', 'l3 <= f(a => l10);', ['a =>', 'b =>']],
    ['the argument is another one', 'l3 <= f(l10);', ['f(l10', 'f(l2']],
  ])('is not made when %s', (_, statement, [written, now]) => {
    const { advice, content, line } = errorAt(statement, 'l10');
    expect(advice?.fix).toBeDefined();
    expect(advice?.fix && quickFixEdit(content.replace(written, now), advice.fix, line)).toBeUndefined();
  });
});
