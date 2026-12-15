// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An operator whose sides have different types, from GHDL 6.0.0's measured text to
 * the fixed line: parser, advice and Quick Fix together. Every fixed line here
 * compiles with GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.8).
 */

import { describe, expect, test } from 'vitest';
import { libraryUseOf } from './assignmentFix';
import { adviseDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixTitle } from './diagnosticText';
import { quickFixEdit } from './quickFixEdit';
import { RANGE_CORPUS } from './rangeAndType.corpus';
import { applyTextEdit } from './textLines';
import { VhdlDeclarations } from './vhdlDeclarations';

const NUMERIC_STD = 'use ieee.numeric_std.all;';
const DECLARATIONS = [
  'entity DE1_SoC is port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;',
  'architecture rtl of DE1_SoC is',
  '  signal antall : integer range 0 to 9 := 0;',
  '  signal v : std_logic_vector(3 downto 0);',
  '  signal bv : bit_vector(3 downto 0);',
  '  signal b, ready : std_logic;',
  'begin',
  '  process (all)',
  '  begin',
];
const END = ['  end process;', 'end architecture;'];
const NO_OPERATOR = (operator: string) => `no function declarations for operator "${operator}"`;
const OVERLOADED = (operator: string) => `operator "${operator}" is overloaded`;

/** A statement of the process, and the operator GHDL's column is on: its first use with a space either side. */
interface Case {
  readonly statement: string;
  readonly operator: string;
  readonly uses?: readonly string[];
  readonly message?: (operator: string) => string;
}

/** The file with the Quick Fix made: `fixedLine` is the statement, which stays right above `END`. */
function fixedFile(content: string, edit: ReturnType<typeof quickFixEdit>) {
  const fixed = edit && applyTextEdit(content, edit);
  return { fixed, fixedLine: fixed?.split('\n').at(-END.length - 1) };
}

/** The advice on `statement` and the file with its Quick Fix made. */
function adviceOn({ statement, operator, uses = [], message = NO_OPERATOR }: Case) {
  const lines = ['library ieee;', 'use ieee.std_logic_1164.all;', ...uses, ...DECLARATIONS, statement];
  const content = [...lines, ...END].join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'DE1_SoC.vhdl', content }] };
  const column = statement.indexOf(` ${operator} `) + 2;
  const parsed = parseDiagnostics(`DE1_SoC.vhdl:${lines.length}:${column}:error: ${message(operator)}`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  const edit = advice?.fix && quickFixEdit(content, advice.fix, lines.length);
  return { advice, ...fixedFile(content, edit) };
}

describe("the student's program: an integer compared with a bit string", () => {
  const statement = '        if antall = "111" then';

  test('the message names both types and shows the comparison as numbers', () => {
    expect(adviceOn({ statement, operator: '=' }).advice?.headline).toBe(
      '`antall` is an `integer` but `"111"` is a bit string — `=` needs two values of the same type, so write `"111"` as an `integer`: `antall = 7`.',
    );
  });

  test('the Quick Fix writes the right side as a number', () => {
    expect(adviceOn({ statement, operator: '=' }).fixedLine).toBe('        if antall = 7 then');
  });

  test('the button shows the new right side', () => {
    const { advice } = adviceOn({ statement, operator: '=' });
    expect(advice?.fix && quickFixTitle(advice.fix)).toBe('Replace with `7`');
  });

  test('the whole comparison is underlined', () => {
    const { advice } = adviceOn({ statement, operator: '=' });
    expect(advice?.span && statement.slice(advice.span.start, advice.span.end)).toBe('antall = "111"');
  });

  test('with numeric_std GHDL calls the operator overloaded, and the fix is the same', () => {
    const { fixedLine } = adviceOn({ statement, operator: '=', uses: [NUMERIC_STD], message: OVERLOADED });
    expect(fixedLine).toBe('        if antall = 7 then');
  });
});

describe('one side written as the other side’s type', () => {
  test.each([
    { name: 'a hex bit string', statement: '        if antall /= x"7" then', operator: '/=', fixedLine: '        if antall /= 7 then' },
    { name: 'a bit string on the left: the left side is converted', statement: '        if "111" = antall then', operator: '=', fixedLine: '        if 7 = antall then' },
    { name: 'a vector and a bit_vector', statement: '        if v = bv then', operator: '=', fixedLine: '        if v = to_stdlogicvector(bv) then' },
    { name: 'a bit in double quotes', statement: '        if b = "1" then', operator: '=', fixedLine: "        if b = '1' then" },
    { name: 'a number for a bit', statement: '        if b = 1 then', operator: '=', fixedLine: "        if b = '1' then" },
    { name: 'a bit for a number', statement: "        if antall = '1' then", operator: '=', fixedLine: '        if antall = 1 then' },
    { name: 'a std_logic as a condition, in parentheses', statement: '        if antall = 3 and b then', operator: 'and', fixedLine: "        if antall = 3 and (b = '1') then" },
    { name: 'a condition in parentheses', statement: "        if (antall = \"111\") and b = '1' then", operator: '=', fixedLine: "        if (antall = 7) and b = '1' then" },
    { name: 'a number for the bits of a vector', statement: '        if v = 5 then', operator: '=', fixedLine: '        if v = "0101" then' },
    { name: 'in a conditional assignment', statement: "        LEDR(0) <= '1' when antall = \"111\" else '0';", operator: '=', fixedLine: "        LEDR(0) <= '1' when antall = 7 else '0';" },
    { name: 'in an elsif', statement: '        elsif antall > "0111" then', operator: '>', fixedLine: '        elsif antall > 7 then' },
    { name: 'in an assert', statement: '        assert antall = "111" report "seven";', operator: '=', fixedLine: '        assert antall = 7 report "seven";' },
    { name: 'a condition in two pairs of parentheses', statement: '        if ((antall = "111")) then', operator: '=', fixedLine: '        if ((antall = 7)) then' },
    { name: 'a comparison with <=', statement: '        if antall <= "111" then', operator: '<=', fixedLine: '        if antall <= 7 then' },
  ])('$name', ({ statement, operator, fixedLine }) => {
    expect(adviceOn({ statement, operator }).fixedLine).toBe(fixedLine);
  });
});

describe('a conversion from numeric_std', () => {
  test.each([
    { name: 'a vector compared with an integer', statement: '        if antall = SW(2 downto 0) then', operator: '=', fixedLine: '        if antall = to_integer(unsigned(SW(2 downto 0))) then' },
    { name: 'an integer compared with a vector, its range fitting', statement: '        if v = antall then', operator: '=', fixedLine: '        if v = std_logic_vector(to_unsigned(antall, 4)) then' },
    { name: 'an integer that does not fit the bits: the vector becomes a number', statement: '        if SW(2 downto 0) = antall then', operator: '=', fixedLine: '        if to_integer(unsigned(SW(2 downto 0))) = antall then' },
    { name: 'a vector in a sum', statement: '        if antall + SW(3 downto 0) = 5 then', operator: '+', fixedLine: '        if antall + to_integer(unsigned(SW(3 downto 0))) = 5 then' },
  ])('$name, and the use clause is added', ({ statement, operator, fixedLine }) => {
    const { fixed, fixedLine: written } = adviceOn({ statement, operator });
    expect({ useClause: fixed?.split('\n')[2], written }).toEqual({ useClause: NUMERIC_STD, written: fixedLine });
  });
});

describe('no Quick Fix, but both types are named', () => {
  test.each([
    ['a bit string with a digit that is no bit', '        if antall = "1X1" then', '='],
    ['a single bit and an integer', '        if b = antall then', '='],
    ['a condition that would still be a vector', '        if v and bv then', 'and'],
    ['a condition in parentheses that would still be a vector', '        if ((v and bv)) then', 'and'],
  ])('%s', (_, statement, operator) => {
    const { advice } = adviceOn({ statement, operator });
    expect({ hasFix: advice?.fix !== undefined, headline: advice?.headline }).toEqual({
      hasFix: false,
      headline: expect.stringMatching(/needs two values of the same type; convert one of them to the other's type\.$/),
    });
  });
});

describe('a vector compared with a single bit: one bit of it is meant', () => {
  test('the message names the vector and shows one bit of it', () => {
    expect(adviceOn({ statement: '        if v = b then', operator: '=' }).advice?.headline).toBe(
      '`v` is a vector, but `b` is a single bit — compare one bit of `v`, for example `v(0) = b`.',
    );
  });

  test.each([
    { name: 'a character literal', statement: "        if v = '1' then", operator: '=', example: "`v(0) = '1'`." },
    { name: 'the bit on the left', statement: '        if b /= v then', operator: '/=', example: '`b /= v(0)`.' },
    { name: 'a slice, by its own bits', statement: "        if SW(3 downto 2) = '1' then", operator: '=', example: "`SW(2) = '1'`." },
  ])('$name', ({ statement, operator, example }) => {
    expect(adviceOn({ statement, operator }).advice?.headline).toContain(`for example ${example}`);
  });

  test('a calculated vector gets one bit of each vector in it', () => {
    expect(adviceOn({ statement: "        if (not v) = '1' then", operator: '=' }).advice?.headline).toContain("for example `(not v(0)) = '1'`.");
  });

  test.each([
    { name: 'a std_logic_vector', statement: "        if v = '2' then" },
    { name: 'a bit_vector', statement: "        if bv = 'X' then" },
  ])('a character literal that is no bit of $name gets no example', ({ statement }) => {
    expect(adviceOn({ statement, operator: '=' }).advice?.headline).not.toContain('compare one bit');
  });

  test('the example does not compare a bit with itself', () => {
    expect(adviceOn({ statement: '        if (not v) = v(0) then', operator: '=' }).advice?.headline).toContain('for example `(not v(1)) = v(0)`.');
  });

  test('a comparison in a value with more around it is not written as a statement of its own', () => {
    expect(adviceOn({ statement: "        b <= not b = '1';", operator: '=' }).advice?.headline ?? '').not.toContain("when b = '1'");
  });

  test('a comparison assigned to a single bit: the comparison is what is wrong', () => {
    expect(adviceOn({ statement: "        b <= v = '1';", operator: '=' }).advice?.headline).toContain("for example `v(0) = '1'`.");
  });

  test('has no Quick Fix: which bit, only the student knows', () => {
    expect(adviceOn({ statement: '        if v = b then', operator: '=' }).advice?.fix).toBeUndefined();
  });
});

describe('no advice of this kind', () => {
  test.each([
    ['a shift: its sides differ by design', '        if (v sll b) = v then', 'sll'],
    ['an operation that is fine: GHDL means another operator', '        if antall + 1 = b then', '+'],
  ])('%s', (_, statement, operator) => {
    expect(adviceOn({ statement, operator }).advice?.fix).toBeUndefined();
  });
});

describe('the use clause of a conversion', () => {
  const lines = ['library ieee;', 'entity e is end entity;', 'architecture rtl of e is', 'begin', '  x'];
  const place = { lines, line: lines.length, declarations: new VhdlDeclarations(lines) };

  test('one package the file does not use is added', () => {
    expect(libraryUseOf('to_integer(unsigned(sw))', place)).toEqual({ pkg: { library: 'ieee', name: 'numeric_std' } });
  });

  test('a conversion that needs two packages the file does not use is not offered: a Quick Fix adds one', () => {
    expect(libraryUseOf('to_integer(unsigned(to_stdlogicvector(bv)))', place)).toBeUndefined();
  });
});

describe('the Quick Fix', () => {
  test('makes no change when the side is no longer written there', () => {
    const statement = '        if antall = "111" then';
    const { advice } = adviceOn({ statement, operator: '=' });
    const changed = ['library ieee;', 'use ieee.std_logic_1164.all;', ...DECLARATIONS, '        if antall = "110" then', ...END].join('\n');
    expect(advice?.fix && quickFixEdit(changed, advice.fix, DECLARATIONS.length + 3)).toBeUndefined();
  });
});

describe("GHDL's whole output with numeric_std, as measured", () => {
  const corpusCase = RANGE_CORPUS.find(({ id }) => id === 'integer_equals_bit_string');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: corpusCase?.fileName ?? '', content: corpusCase?.source ?? '' }] };
  const advised = adviseDiagnostics(locateDiagnostics(parseDiagnostics(corpusCase?.output ?? ''), snapshot, snapshot.files), snapshot);

  test('"possible interpretations are:" only goes on from the advised message: it is quiet', () => {
    const interpretations = advised.find(({ message }) => message === 'possible interpretations are:');
    expect(interpretations?.quiet).toBe(true);
  });
});
