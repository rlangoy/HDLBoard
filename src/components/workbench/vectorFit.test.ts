// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A vector of other bits than its target, from GHDL 6.0.0's text to the fixed file
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.6, § 1.9 and § 1.10). The fixed
 * lines were run in GHDL 6.0.0 with --std=08, and the bits they give compared.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, adviseLogDiagnostics } from './diagnosticAdvice';
import { lineEdit } from './diagnosticEdits';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { addToFiles, NO_DIAGNOSTICS, quickFixOf, withFileEdited } from './diagnosticStore';
import { inlineText } from './diagnosticText';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const STD_LOGIC = 'use ieee.std_logic_1164.all;';
const NUMERIC_STD = 'use ieee.numeric_std.all;';
const STD_LOGIC_ARITH = 'use ieee.std_logic_arith.all;';
const DECLARATIONS = [
  'entity decoder is generic (N : integer); port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of decoder is',
  '  signal ABC : bit_vector(2 downto 0);',
  '  signal F : bit_vector(7 downto 0);',
  '  signal one : bit_vector(0 downto 0);',
  '  signal up : std_logic_vector(0 to 5);',
  '  signal wide : bit_vector(39 downto 0);',
  '  signal plain : std_ulogic_vector(2 downto 0);',
  '  signal word31 : std_logic_vector(30 downto 0);',
  '  signal word32 : std_logic_vector(31 downto 0);',
  '  signal word41 : std_logic_vector(40 downto 0);',
  '  signal sized : std_logic_vector(N - 1 downto 0);',
  '  signal count : unsigned(3 downto 0);',
  '  signal total : unsigned(9 downto 0);',
  '  signal temp : signed(3 downto 0);',
  '  signal sum : signed(9 downto 0);',
  '  signal i : integer;',
];

interface Design {
  readonly use?: string;
  readonly declarations?: readonly string[];
  /** After the line under test. */
  readonly after?: readonly string[];
}

/** The design with `statement`, its line, and the file after the Quick Fix of `advice`. */
function designWith(statement: string, { use = NUMERIC_STD, declarations = [], after = [] }: Design) {
  const before = ['library ieee;', STD_LOGIC, use, ...DECLARATIONS, ...declarations, 'begin'];
  const content = [...before, statement, ...after, 'end architecture;'].join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'decoder.vhd', content }] };
  return { content, snapshot, line: before.length + 1 };
}

type Advised = ReturnType<typeof adviseDiagnostics>;

function outcome(content: string, line: number, [{ advice }]: Advised) {
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  const fixed = edit && applyTextEdit(content, edit);
  const added = content.split('\n');
  return { advice, headline: advice?.headline, fixed, fixedLine: fixed?.split('\n').find((text) => !added.includes(text) && !text.startsWith('use ')) };
}

/** The advice on a run that stops with `bound check failure` at `statement`. */
function runAdvice(statement: string, design: Design = {}) {
  const { content, snapshot, line } = designWith(statement, design);
  const error = { fileId: 'f', line, severity: 'error' as const, message: 'bound check failure', details: [] };
  return outcome(content, line, adviseLogDiagnostics([error], snapshot));
}

const VALUE_WARNING = "value constraints don't match target ones [-Wruntime-error]";

/** The advice on GHDL's warning at analysis, with its column at `at`, in an ERROR frame or among the LOG lines. */
function warningAdvice(statement: string, at: string, { message = VALUE_WARNING, advise = adviseDiagnostics, ...design }: Design & { message?: string; advise?: typeof adviseDiagnostics } = {}) {
  const { content, snapshot, line } = designWith(statement, design);
  const parsed = parseDiagnostics(`decoder.vhd:${line}:${statement.lastIndexOf(at) + 1}:warning: ${message}`);
  return outcome(content, line, advise(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot));
}

describe('a run that stops at a vector with too many bits', () => {
  test.each([
    ['std_logic_vector', 'LEDR(3 downto 0) <= SW;', 'LEDR(3 downto 0) <= SW(3 downto 0);'],
    ['std_ulogic_vector', 'plain <= SW;', 'plain <= SW(2 downto 0);'],
    ['bit_vector', 'ABC <= F;', 'ABC <= F(2 downto 0);'],
    ['unsigned', 'count <= total;', 'count <= total(3 downto 0);'],
    ['signed', 'temp <= sum;', 'temp <= sum(3 downto 0);'],
    ['a slice: its own lowest bits', 'plain <= SW(9 downto 4);', 'plain <= SW(6 downto 4);'],
    ['an ascending vector: its rightmost bits', 'plain <= up;', 'plain <= up(3 to 5);'],
    ['one conversion', 'ABC <= to_bitvector(SW);', 'ABC <= to_bitvector(SW(2 downto 0));'],
    ['a conversion of an ascending vector', 'ABC <= to_bitvector(up);', 'ABC <= to_bitvector(up(3 to 5));'],
    ['a conversion to a number', 'count <= unsigned(SW);', 'count <= unsigned(SW(3 downto 0));'],
    ['two conversions', 'ABC <= to_bitvector(std_logic_vector(total));', 'ABC <= to_bitvector(std_logic_vector(total(2 downto 0)));'],
    ["the student's own spelling", 'ABC <= To_BitVector(sw); -- low', 'ABC <= To_BitVector(sw(2 downto 0)); -- low'],
    ["a slice with an attribute for its end", "temp <= sum(sum'high downto 2);", 'temp <= sum(5 downto 2);'],
    ["another vector's range", "ABC <= to_bitvector(SW(F'range));", 'ABC <= to_bitvector(SW(2 downto 0));'],
    ['a calculation', 'count <= total + 1;', 'count <= resize(total + 1, 4);'],
    ['a logical operation', 'plain <= not SW;', 'plain <= std_logic_vector(resize(unsigned(not SW), 3));'],
  ])('%s', (_, statement, expected) => {
    expect(runAdvice(statement).fixedLine).toBe(expected);
  });

  test('the headline says which bits it takes, what is left out, and asks the student to check', () => {
    expect(runAdvice('plain <= SW;').headline).toBe(
      '`plain` has 3 bits but `SW` has 10 bits — both sides of an assignment need the same number of bits. ' +
        'For example, take the lowest 3 bits of `SW`: `plain <= SW(2 downto 0);` — the other 7 bits are left out; check that each bit goes where you want it.',
    );
  });

  test('one bit taken is no plural', () => {
    expect(runAdvice('one <= to_bitvector(SW);').headline).toContain('take the lowest bit of `SW`');
  });

  test('one bit left out is no plural', () => {
    expect(runAdvice('ABC <= F(3 downto 0);').headline).toContain('the other bit is left out');
  });

  test('a component with a port by the same name does not change the bits taken', () => {
    const declarations = ['  component adder is', '    port (SW : in std_logic_vector(4 downto 1));', '  end component;'];
    expect(runAdvice('ABC <= to_bitvector(SW);', { declarations }).fixedLine).toBe('ABC <= to_bitvector(SW(2 downto 0));');
  });
});

describe('a run that stops at a vector with too few bits', () => {
  test.each([
    ['std_logic_vector: read as a whole number', 'LEDR <= SW(9 downto 3);', 'LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10));'],
    ['into a slice', 'LEDR(9 downto 2) <= SW(5 downto 0); -- top', 'LEDR(9 downto 2) <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(5 downto 0))), 8)); -- top'],
    ['an ascending vector', 'LEDR <= up;', 'LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(up)), 10));'],
    ['in parentheses', 'LEDR <= (SW(9 downto 3));', 'LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10));'],
    ['31 bits, which fit in an integer', 'word41 <= word31;', 'word41 <= std_logic_vector(to_unsigned(to_integer(unsigned(word31)), 41));'],
    ['32 bits, which do not', 'word41 <= word32;', 'word41 <= std_logic_vector(resize(unsigned(word32), 41));'],
    ['bit_vector: zeros in front', 'F <= ABC;', 'F <= "00000" & ABC;'],
    ['unsigned', 'total <= count;', 'total <= resize(count, 10);'],
    ['signed', 'sum <= temp;', 'sum <= resize(temp, 10);'],
    ['a converted bit_vector', 'LEDR <= to_stdlogicvector(F);', 'LEDR <= std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10));'],
    ['a converted std_logic_vector', 'wide <= to_bitvector(SW);', 'wide <= to_bitvector(std_logic_vector(resize(unsigned(SW), 40)));'],
    ['a converted unsigned', 'LEDR <= std_logic_vector(count);', 'LEDR <= std_logic_vector(resize(count, 10));'],
    ['a std_logic_vector read as signed', 'sum <= signed(SW(3 downto 0));', 'sum <= resize(signed(SW(3 downto 0)), 10);'],
    ['a call', 'LEDR <= std_logic_vector(to_unsigned(i, 4));', 'LEDR <= std_logic_vector(resize(to_unsigned(i, 4), 10));'],
    ['a calculation', 'total <= count + count;', 'total <= resize(count, 10) + resize(count, 10);'],
  ])('%s', (_, statement, expected) => {
    expect(runAdvice(statement).fixedLine).toBe(expected);
  });

  test.each([
    ['zeros', 'total <= count;', 'convert it from 4 to 10 bits with `resize`: `total <= resize(count, 10);` — the 6 bits on the left become 0;'],
    ['the sign bit', 'sum <= temp;', '— the new bits on the left are copies of the sign bit, so the number stays the same;'],
    ['a carry', 'total <= count + count;', '— each number is made longer first, so that no carry is lost;'],
    ['one zero', 'F <= F(6 downto 0);', 'put 1 zero in front: `F <= "0" & F(6 downto 0);` — the bit on the left becomes 0;'],
  ])('the headline says what the new bits are: %s', (_, statement, expected) => {
    expect(runAdvice(statement).headline).toContain(expected);
  });

  test('a file without numeric_std gets its use clause', () => {
    expect(runAdvice('LEDR <= to_stdlogicvector(F);', { use: '' }).fixed).toContain(NUMERIC_STD);
  });

  test('zeros in front when std_logic_arith is used, whose unsigned clashes with numeric_std', () => {
    expect(runAdvice('LEDR <= SW(9 downto 3);', { use: STD_LOGIC_ARITH }).fixedLine).toBe('LEDR <= "000" & SW(9 downto 3);');
  });
});

describe("GHDL's warning at analysis", () => {
  test('gets the Quick Fix, also when another line has an error', () => {
    expect(warningAdvice('plain <= SW;', 'SW').fixedLine).toBe('plain <= SW(2 downto 0);');
  });

  test('gets it among the LOG lines, when the file compiles', () => {
    expect(warningAdvice('plain <= SW;', 'SW', { advise: adviseLogDiagnostics }).fixedLine).toBe('plain <= SW(2 downto 0);');
  });

  test('has the words of the run that stops there', () => {
    expect(warningAdvice('plain <= SW;', 'SW').headline).toBe(runAdvice('plain <= SW;').headline);
  });

  test.each([
    ['the second of two values', "plain <= up(0 to 2) when SW(0) = '1' else SW;", 'SW', "plain <= up(0 to 2) when SW(0) = '1' else SW(2 downto 0);"],
    ['a selected value', `with SW(0) select plain <= SW when '1', "000" when others;`, 'SW when', `with SW(0) select plain <= SW(2 downto 0) when '1', "000" when others;`],
    ['an if on one line', "process (all) begin if SW(0) = '1' then plain <= SW; end if; end process;", 'SW', "process (all) begin if SW(0) = '1' then plain <= SW(2 downto 0); end if; end process;"],
  ])('%s', (...[, statement, at, expected]) => {
    expect(warningAdvice(statement, at).fixedLine).toBe(expected);
  });

  test('a value on a later line than its target', () => {
    const declarations = ['begin', "  plain <= up(0 to 2) when SW(0) = '1' else"];
    const { content, snapshot, line } = designWith('           SW;', { declarations });
    const own = content.replace('else\nbegin\n', 'else\n');
    const at = `decoder.vhd:${line - 1}:12:warning: ${VALUE_WARNING}`;
    const files = [{ ...snapshot.files[0], content: own }];
    const advised = adviseDiagnostics(locateDiagnostics(parseDiagnostics(at), { files }, files), { files });
    expect(outcome(own, line - 1, advised).fixedLine).toBe('           SW(2 downto 0);');
  });

  test('is not about the slice of another value, which may leave its vector', () => {
    expect(warningAdvice("plain <= SW when SW(0) = '1' else SW(i + 2 downto i);", 'SW when').fixedLine).toContain('plain <= SW(2 downto 0) when');
  });

  test.each(['signed', 'std_logic_vector'])('of a word in a memory of %s gets no `resize` that keeps the sign bit', (word) => {
    const declarations = [`  type ram_t is array (0 to 3) of ${word}(7 downto 0);`, '  signal ram : ram_t;'];
    const value = word === 'signed' ? 'ram(i)' : 'signed(ram(i))';
    const { advice } = warningAdvice(`temp <= ${value};`, value, { declarations });
    expect(advice?.headline).toContain('both sides of an assignment need the same number of bits');
    expect(advice?.fix).toBeUndefined();
  });

  test("an alias in a block is not the architecture's signal", () => {
    const declarations = ['begin', 'b: block', '  alias SW : std_logic_vector(0 to 3) is up(0 to 3);', 'begin', 'end block;'];
    expect(warningAdvice('plain <= SW;', 'SW', { declarations }).fixedLine).toBe('plain <= SW(2 downto 0);');
  });

  test.each([
    ['of the value', '  port (SW : in std_logic_vector(9 downto 0);', '  port (SW : in std_logic_vector(9 downto 7);'],
    ['of the target', '  signal plain : std_ulogic_vector(2 downto 0);', '  signal plain : std_ulogic_vector(9 downto 0);'],
  ])('goes when the declaration %s changes', (_, before, after) => {
    const { content, snapshot, line } = designWith('plain <= SW;', {});
    const parsed = parseDiagnostics(`decoder.vhd:${line}:10:warning: ${VALUE_WARNING}`);
    const stored = addToFiles(NO_DIAGNOSTICS, adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot));
    const edited = content.replace(before.trim(), after.trim());
    expect(edited).not.toBe(content);
    expect(withFileEdited(stored, 'f', lineEdit(content, edited))).toEqual(NO_DIAGNOSTICS);
  });

  test.each([
    [['  subtype byte_t is std_logic_vector(17 downto 10);', '  signal byte : byte_t;'], '17 downto 10', '17 downto 15'],
    [['  signal byte :', '    std_logic_vector(17 downto 10);'], '17 downto 10', '17 downto 15'],
    [['  constant TOP : integer := 7;', '  subtype byte_t is std_logic_vector(TOP downto 0);', '  signal byte : byte_t;'], ':= 7', ':= 2'],
  ])('goes when the range in `%s` changes', (declarations, before, after) => {
    const { content, snapshot, line } = designWith('plain <= byte;', { declarations });
    const parsed = parseDiagnostics(`decoder.vhd:${line}:10:warning: ${VALUE_WARNING}`);
    const stored = addToFiles(NO_DIAGNOSTICS, adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot));
    const at = content.lastIndexOf(before);
    const edited = `${content.slice(0, at)}${after}${content.slice(at + before.length)}`;
    expect(stored.f[0].messages[0].advice?.fix).toBeDefined();
    expect(withFileEdited(stored, 'f', lineEdit(content, edited))).toEqual(NO_DIAGNOSTICS);
  });

  test('the Quick Fix is that of the message shown, also when the run stops after two warnings', () => {
    const { snapshot, line } = designWith("plain <= SW when SW(0) = '1' else word31;", {});
    const warnings = parseDiagnostics([10, 35].map((column) => `decoder.vhd:${line}:${column}:warning: ${VALUE_WARNING}`).join('\n'));
    const error = { fileId: 'f', line, severity: 'error' as const, message: 'bound check failure', details: [] };
    const log = [...locateDiagnostics(warnings, snapshot, snapshot.files), error];
    const [marked] = addToFiles(NO_DIAGNOSTICS, adviseLogDiagnostics(log, snapshot)).f;
    const fix = quickFixOf(marked);
    expect(fix?.kind === 'convertValue' && inlineText(marked).includes(fix.conversion)).toBe(true);
  });

  describe('for a variable, where GHDL points at the target', () => {
    const message = "expression constraints don't match target ones [-Wruntime-error]";
    const declarations = ['  shared variable v, w : std_logic_vector(2 downto 0);'];

    test.each([
      ['v := SW;', 'v', 'v := SW(2 downto 0);'],
      ['set: v := SW;', 'set', 'set: v := SW(2 downto 0);'],
      ['v := SW; w := SW;', 'w', 'v := SW; w := SW(2 downto 0);'],
    ])('`%s`, at `%s`', (statement, at, fixed) => {
      expect(warningAdvice(statement, at, { message, declarations }).fixedLine).toBe(fixed);
    });
  });

  test('of a start value says how many bits it has', () => {
    const message = "default value constraints don't match object type ones [-Wruntime-error]";
    expect(warningAdvice('signal late : std_logic_vector(2 downto 0) := SW;', 'late', { message }).headline).toBe(
      'The start value `SW` has 10 bits, but `late` has 3 bits (2 downto 0) — write exactly 3 bits.',
    );
  });

  test('of a start value is about the declaration GHDL points at', () => {
    const message = "default value constraints don't match object type ones [-Wruntime-error]";
    const two = 'signal a1 : std_logic_vector(9 downto 0) := SW; signal a2 : std_logic_vector(2 downto 0) := SW;';
    const { advice } = warningAdvice(two, 'a2', { message });
    expect(advice?.headline).toContain('but `a2` has 3 bits');
    expect(advice?.span?.start).toBe(two.lastIndexOf('SW'));
  });

  test('a start value outside its range is the one GHDL points at', () => {
    const two = 'signal a1 : integer := 0; signal a2 : integer range 0 to 1 := 2;';
    const { content, snapshot, line } = designWith(two, {});
    const parsed = parseDiagnostics(`decoder.vhd:${line}:${two.lastIndexOf('2') + 1}:error: out of bound expression`);
    const { advice } = outcome(content, line, adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot));
    expect(advice?.headline).toBe('The start value `2` is outside the range of `a2` (0 to 1).');
  });

  test('of the first of two start values underlines the first', () => {
    const message = "default value constraints don't match object type ones [-Wruntime-error]";
    const two = 'signal a1 : std_logic_vector(2 downto 0) := SW; signal a2 : std_logic_vector(9 downto 0) := SW;';
    expect(warningAdvice(two, 'a1', { message }).advice?.span?.start).toBe(two.indexOf('SW'));
  });

  test('gives no fix for another statement on the line', () => {
    expect(warningAdvice('r.a <= SW; plain <= word31;', 'SW;').fixed).toBeUndefined();
  });

  test('of an alias, which has its own range', () => {
    const declarations = ['  alias SW_LOW : std_logic_vector(0 to 5) is SW(5 downto 0);'];
    expect(warningAdvice('plain <= SW_LOW;', 'SW_LOW', { declarations }).fixedLine).toBe('plain <= SW_LOW(3 to 5);');
  });

  test('a value with a delay is shown without the statement', () => {
    expect(warningAdvice('plain <= SW after 5 ns;', 'SW').headline).toContain('`SW(2 downto 0)` —');
  });

  test('an old Quick Fix is not applied when the value got another target', () => {
    const { advice } = warningAdvice('plain <= SW;', 'SW');
    const { content, line } = designWith('other <= SW;', {});
    expect(advice?.fix && quickFixEdit(content, advice.fix, line)).toBeUndefined();
  });

  test('one of several values is shown without the statement', () => {
    expect(warningAdvice("plain <= up(0 to 2) when SW(0) = '1' else SW;", 'SW').headline).toContain('take the lowest 3 bits of `SW`: `SW(2 downto 0)` —');
  });

  test("a report of the student's own, without a column, is no warning of GHDL's", () => {
    const { snapshot, line } = designWith('plain <= SW;', {});
    const report = { fileId: 'f', line, severity: 'warning' as const, message: VALUE_WARNING, details: [] };
    expect(adviseLogDiagnostics([report], snapshot)[0].advice).toBeUndefined();
  });
});

describe('a run that stops at a line with several values', () => {
  test('the one that is certain to have other bits is fixed', () => {
    expect(runAdvice(`ABC <= "000" when SW(0) = '1' else to_bitvector(SW);`).fixedLine).toBe(`ABC <= "000" when SW(0) = '1' else to_bitvector(SW(2 downto 0));`);
  });
});

describe('a value that is too short and has no Quick Fix', () => {
  const NOTE = 'To assign only some bits of';

  test('the headline says that bits of the target can be selected', () => {
    expect(runAdvice('LEDR <= "0001";').headline).toBe(
      '`LEDR` has 10 bits but `"0001"` has 4 bits — both sides of an assignment need the same number of bits. ' +
        'To assign only some bits of `LEDR`, select them, for example `LEDR(3 downto 0)`.',
    );
  });

  test.each([
    ['an ascending target', 'up <= "01";', '`up(4 to 5)`'],
    ['a slice', 'LEDR(9 downto 2) <= "0001";', '`LEDR(5 downto 2)`'],
    ['one bit', 'LEDR <= "1";', '`LEDR(0 downto 0)`'],
  ])('the example has as many bits as the value: %s', (_, statement, example) => {
    expect(runAdvice(statement).headline).toContain(`for example ${example}.`);
  });

  test("GHDL's warning has the words of the run that stops there", () => {
    expect(warningAdvice('LEDR <= "0001";', '"0001"').headline).toBe(runAdvice('LEDR <= "0001";').headline);
  });

  test.each([
    ['a value with too many bits', 'plain <= "0001";'],
    ['a value without bits', 'LEDR <= "";'],
    ['one of several values', `LEDR <= "0001" when SW(0) = '1' else SW;`],
    ['a value with a Quick Fix', 'total <= count;'],
  ])('%s gets no such note', (_, statement) => {
    expect(runAdvice(statement).headline).not.toContain(NOTE);
  });

  test('a value that goes on to the next line gets no such note', () => {
    expect(runAdvice('LEDR <= "0001"', { after: ['  & "01";'] }).headline).not.toContain(NOTE);
  });
});

describe('no Quick Fix', () => {
  test.each([
    ['a value whose number of bits is not known', 'LEDR <= sized;'],
    ['a slice that may have left its vector', 'LEDR <= SW(i downto 0);'],
    ['a converted slice with an end that changes', 'LEDR <= to_stdlogicvector(F(i downto 0));'],
    ['a concatenation, whose type needs its context', 'LEDR(9 downto 2) <= SW(3 downto 0) & SW(9 downto 8);'],
    ['a conversion that is part of a longer value', 'LEDR <= to_stdlogicvector(F) & SW(0);'],
    ['the same number of bits', 'ABC <= to_bitvector(SW(2 downto 0));'],
  ])('for %s', (_, statement) => {
    expect(runAdvice(statement).fixed).toBeUndefined();
  });

  test('for a value that goes on to the next line', () => {
    expect(runAdvice('LEDR <= SW(3 downto 0) &', { after: ['  SW(1 downto 0);'] }).fixed).toBeUndefined();
  });

  test("for a function of the student's own by the name of a conversion", () => {
    const declarations = ['  function to_bitvector(v : std_logic_vector) return bit_vector is begin return "000"; end function;'];
    expect(runAdvice('ABC <= to_bitvector(SW);', { declarations }).fixed).toBeUndefined();
  });
});
