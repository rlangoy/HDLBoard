// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A calculation with vectors of bits: each vector made an `unsigned` with numeric_std
 * and the result cast to the target's type, as the advice and the Quick Fix, from
 * GHDL's measured text to the fixed file. Every Quick Fix here compiles and runs with
 * GHDL 6.0.0 and compiles with Quartus Prime Lite 25.1std, which has no
 * numeric_std_unsigned (docs/editor_diagnostics_range_and_type_advice.md § 1.14, § 1.15).
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, type Advice } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixTitle } from './diagnosticText';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const NUMERIC_STD = 'use ieee.numeric_std.all;';
const SUGGESTS_CONVERSION = 'calculate with `unsigned` from `numeric_std`';

/** The teacher's first design: std_logic_1164 alone, the carry kept in a fifth bit. */
const CARRY_KEPT = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  '--use ieee.numeric_std.all;',
  '--use ieee.numeric_std_unsigned.all;',
  '',
  'entity DE1_SoC is',
  '    port (',
  '',
  '        SW       : in  std_ulogic_vector(9 downto 0);',
  '        LEDR     : out std_ulogic_vector(9 downto 0)',
  '    );',
  'end entity;',
  '',
  'architecture rtl of DE1_SoC is',
  '    signal A, B  : std_ulogic_vector(3 downto 0);',
  '    signal SUM   : std_ulogic_vector(4 downto 0);',
  'begin',
  '    A <= SW(3 downto 0);',
  '    B <= SW(7 downto 4);',
  '',
  "    SUM <= ('0' & A)  +  ('0' & B);",
  '',
  '    LEDR(4 downto 0) <= SUM;',
  'end architecture;',
  '',
].join('\n');

/** The teacher's second design: numeric_std used, the sum in four bits. */
const WITH_NUMERIC_STD = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'use ieee.numeric_std.all;',
  '--use ieee.numeric_std.all;',
  '--use ieee.numeric_std_unsigned.all;',
  '',
  'entity DE1_SoC is',
  '    port (',
  '',
  '        SW       : in  std_ulogic_vector(9 downto 0);',
  '        LEDR     : out std_ulogic_vector(9 downto 0)',
  '    );',
  'end entity;',
  '',
  'architecture rtl of DE1_SoC is',
  '    signal A, B ,SUM  : std_ulogic_vector(3 downto 0);',
  '    ',
  'begin',
  '    A <= SW(3 downto 0);',
  '    B <= SW(7 downto 4);',
  '',
  '    SUM <= A  + B ;',
  '',
  '    LEDR(3 downto 0) <= SUM;',
  'end architecture;',
  '',
].join('\n');

/** The advice on GHDL's message for `operator` at `column` of `line`, as GHDL 6.0.0 printed it. */
function adviceIn(content: string, { line, column, operator }: { line: number; column: number; operator: string }): Advice | undefined {
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'DE1_SoC.vhdl', content }] };
  const parsed = parseDiagnostics(`DE1_SoC.vhdl:${line}:${column}:error: no function declarations for operator "${operator}"`);
  return adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot)[0]?.advice;
}

function fixedFile(content: string, advice: Advice | undefined, line: number): string | undefined {
  const edit = advice?.fix && quickFixEdit(content, advice.fix, line);
  return edit && applyTextEdit(content, edit);
}

describe("the teacher's two designs", () => {
  const carry = { line: 21, column: 23, operator: '+' };
  const numericStd = { line: 22, column: 15, operator: '+' };
  const fixedCarry = () => fixedFile(CARRY_KEPT, adviceIn(CARRY_KEPT, carry), carry.line)?.split('\n');
  const fixedNumericStd = () => fixedFile(WITH_NUMERIC_STD, adviceIn(WITH_NUMERIC_STD, numericStd), numericStd.line)?.split('\n');

  test('the concatenations are calculated with unsigned, and the result cast back to std_ulogic_vector', () => {
    expect(adviceIn(CARRY_KEPT, carry)?.headline).toBe(
      "`A` and `B` are of type `std_ulogic_vector`, which has no `+` — calculate with `unsigned` from `numeric_std`: `std_ulogic_vector(('0' & unsigned(A))  +  ('0' & unsigned(B)))`.",
    );
  });

  test('the Quick Fix writes the conversion', () => {
    expect(fixedCarry()?.[21]).toBe("    SUM <= std_ulogic_vector(('0' & unsigned(A))  +  ('0' & unsigned(B)));");
  });

  test('the Quick Fix adds numeric_std under the last clause in use, not under the comments', () => {
    expect(fixedCarry()?.[2]).toBe(NUMERIC_STD);
  });

  test('without numeric_std, the Quick Fix says it adds the clause', () => {
    const fix = adviceIn(CARRY_KEPT, carry)?.fix;
    expect(fix && quickFixTitle(fix)).toBe(`Convert it and add \`${NUMERIC_STD}\``);
  });

  test('beside numeric_std, the message shows the conversion with it', () => {
    expect(adviceIn(WITH_NUMERIC_STD, numericStd)?.headline).toBe(
      "`A` and `B` are of type `std_ulogic_vector`, which has no `+` — calculate with `unsigned` from `numeric_std`: `std_ulogic_vector(unsigned(A)  + unsigned(B))`.",
    );
  });

  test('beside numeric_std, the Quick Fix writes the conversion', () => {
    expect(fixedNumericStd()?.[21]).toBe('    SUM <= std_ulogic_vector(unsigned(A)  + unsigned(B)) ;');
  });

  test('beside numeric_std, no clause is added', () => {
    expect(fixedNumericStd()?.length).toBe(WITH_NUMERIC_STD.split('\n').length);
  });

  test('the whole calculation is underlined', () => {
    const span = adviceIn(CARRY_KEPT, carry)?.span;
    expect(span && CARRY_KEPT.split('\n')[carry.line - 1].slice(span.start, span.end)).toBe("('0' & A)  +  ('0' & B)");
  });
});

const DESIGN = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'entity e is',
  '  port (SW : in std_ulogic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0));',
  'end entity;',
  'architecture rtl of e is',
  '  signal A, B : std_ulogic_vector(3 downto 0);',
  '  signal C : std_logic_vector(3 downto 0);',
  '  signal S5 : std_ulogic_vector(4 downto 0);',
  '  signal U : unsigned(3 downto 0);',
  '  signal N : integer;',
  '  signal L, M : std_logic;',
  '  signal D : std_logic_vector(7 downto 0);',
  'begin',
];
const STATEMENT_LINE = DESIGN.length + 1;

interface Case {
  readonly statement: string;
  readonly operator: string;
  /** Clauses after `use ieee.std_logic_1164.all;`. */
  readonly uses?: readonly string[];
  /** Declarations after the signals. */
  readonly declared?: readonly string[];
}

/** The design with `statement` in it, GHDL's caret at the first ` operator ` (or ` operator(`). */
function adviceOn({ statement, operator, uses = ['use ieee.numeric_std.all;'], declared = [] }: Case): Advice | undefined {
  const lines = [...DESIGN.slice(0, 2), ...uses, ...DESIGN.slice(2, -1), ...declared, 'begin', statement, 'end architecture;'];
  const line = STATEMENT_LINE + uses.length + declared.length;
  const at = [` ${operator} `, ` ${operator}(`].map((written) => statement.indexOf(written)).find((index) => index >= 0);
  if (at === undefined) throw new Error(`no ${operator} in ${statement}`);
  const column = at + 2;
  return adviceIn(lines.join('\n'), { line, column, operator });
}

const CONVERSION_FIXES: ReadonlySet<string | undefined> = new Set(['convertValue', 'convertOperand']);
const suggestsConversion = (advice: Advice | undefined) => advice?.headline?.includes(SUGGESTS_CONVERSION) === true && CONVERSION_FIXES.has(advice.fix?.kind);

describe('the conversion is the advice and the Quick Fix', () => {
  test.each([
    ['-', 'LEDR(3 downto 0) <= A - B;'],
    ['*', 'LEDR(7 downto 0) <= A * B;'],
    ['/', 'LEDR(3 downto 0) <= A / B;'],
    ['mod', 'LEDR(3 downto 0) <= S5 mod A;'],
    ['rem', 'LEDR(3 downto 0) <= A rem B;'],
    ['+', 'LEDR(3 downto 0) <= A + 1;'],
    ['+', 'LEDR(3 downto 0) <= 3 + A;'],
    ['*', 'LEDR(7 downto 0) <= A * 3;'],
    ['/', 'LEDR(3 downto 0) <= 9 / A;'],
    ['+', 'LEDR(3 downto 0) <= A + L;'],
    ['-', "LEDR(3 downto 0) <= A - '1';"],
    ['+', 'LEDR(3 downto 0) <= A + "0001";'],
    ['+', 'LEDR(3 downto 0) <= C + SW(3 downto 0);'],
    ['+', 'LEDR(3 downto 0) <= A + B + 1;'],
    ['+', "LEDR(3 downto 0) <= A + L when L = '1' else C;"],
    ['+', 'process (all) variable v : std_logic_vector(3 downto 0); begin v := A + 1; end process;'],
  ])('`%s` in `%s`', (operator, statement) => {
    expect(suggestsConversion(adviceOn({ statement, operator }))).toBe(true);
  });

  test.each([
    ['+', 'process (all) begin if A + 1 = B then LEDR(0) <= L; end if; end process;'],
    ['+', 'process (all) begin if A + B > 5 then LEDR(0) <= L; end if; end process;'],
    ['+', "LEDR(0) <= '1' when A + B = \"0000\" else '0';"],
    ['+', 'process (all) begin if A + B + 1 /= C then LEDR(0) <= L; end if; end process;'],
    ['+', "process (all) begin if (A + 1 = B) and L = '1' then LEDR(0) <= L; end if; end process;"],
  ])('compared in a condition: `%s` in `%s`', (operator, statement) => {
    expect(suggestsConversion(adviceOn({ statement, operator }))).toBe(true);
  });

  test('beside numeric_bit_unsigned, whose operators are for bit_vector', () => {
    expect(suggestsConversion(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', uses: ['use ieee.numeric_bit_unsigned.all;'] }))).toBe(true);
  });
});

describe('what the message says', () => {
  test('one vector', () => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + 1;', operator: '+', uses: [] })?.headline).toContain('`A` is of type `std_ulogic_vector`');
  });

  test('vectors of two types', () => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= C + A;', operator: '+' })?.headline).toContain('`C` and `A` are vectors of bits');
  });

  test('a std_logic_vector target gets a std_logic_vector cast', () => {
    expect(adviceOn({ statement: 'C <= A + B;', operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(A) + unsigned(B))`');
  });

  test('in a condition, the comparison is converted, the vector compared with too', () => {
    const statement = 'process (all) begin if A + 1 = B then LEDR(0) <= L; end if; end process;';
    expect(adviceOn({ statement, operator: '+' })?.headline).toContain('`unsigned(A) + 1 = unsigned(B)`');
  });

  test('the conversion with numeric_std alone keeps the concatenations', () => {
    expect(adviceOn({ statement: "LEDR(4 downto 0) <= ('0' & A) + ('0' & B);", operator: '+' })?.headline).toContain(
      "`std_logic_vector(('0' & unsigned(A)) + ('0' & unsigned(B)))`",
    );
  });
});

describe('another number of bits than the target', () => {
  test('a sum into a longer vector keeps the conversion that widens it', () => {
    expect(adviceOn({ statement: 'LEDR <= A + B;', operator: '+' })?.headline).toContain('resize(unsigned(A), 10)');
  });

  test('a sum inside that would lose its carry keeps the conversion that widens it', () => {
    expect(adviceOn({ statement: 'LEDR <= SW(3 downto 0) + SW(7 downto 4) + SW;', operator: '+' })?.headline).toContain(
      'resize(unsigned(SW(3 downto 0)), 10)',
    );
  });

  const unconvertible = { statement: "LEDR <= ('0' & A) + ('0' & B);", operator: '+' };

  test('a result with other bits than the target says so', () => {
    expect(adviceOn(unconvertible)?.headline).toContain('The result has 5 bits, but `LEDR` has 10.');
  });

  test('a result with other bits than the target gets no Quick Fix: the run would stop on the bits', () => {
    expect(adviceOn(unconvertible)?.fix).toBeUndefined();
  });
});

describe('the conversion is not the advice', () => {
  test.each([
    ['an unsigned beside the vector', '+', 'LEDR(3 downto 0) <= A + U;'],
    ['an unsigned target', '+', 'U <= A + B;'],
    ['an integer target', '+', 'N <= A + B;'],
    ['an integer that may be below 0', '+', 'LEDR(3 downto 0) <= A + N;'],
    ['a single bit, which only + and - take', '*', 'LEDR(3 downto 0) <= A * L;'],
    ['a comparison with a single bit', '+', 'process (all) begin if A + 1 = L then LEDR(0) <= L; end if; end process;'],
    ['a calculation inside a cast', '+', 'LEDR(3 downto 0) <= std_logic_vector(A + B);'],
  ])('%s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test.each([
    ['use ieee.std_logic_arith.all;'],
    ['use ieee.std_logic_unsigned.all;'],
    ['use ieee.std_logic_signed.all;'],
    ['use ieee.numeric_std_unsigned.all;'],
    ['use IEEE.Numeric_Std_Unsigned.ALL;'],
  ])('beside `%s`', (use) => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', uses: [use] })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test("the student's own `+`", () => {
    const declared = ['  function "+" (l, r : std_ulogic_vector) return integer;'];
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', declared })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });
});

describe('review round 1', () => {
  test.each([
    ['a single bit in a later `/`', '+', 'C <= (A + B) / L;'],
    ['an unsigned in a later `+`', '+', 'C <= A + B + U;'],
    ['a number cut to the bits of the vector beside it', '*', 'D <= A * 16;'],
    ['a sum with a number that does not fit in four bits', '+', 'C <= A + 16;'],
    ['a character that is no std_logic', '+', "C <= A + '2';"],
    ['a string that is no bits', '+', 'C <= A + "abcX";'],
  ])('no conversion: %s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test.each([
    ['a wider product inside a remainder', '*', 'C <= (A * B) mod B;'],
    ['a number in parentheses', '+', 'C <= A + (1);'],
    ['the largest number that fits', '+', 'C <= A + 15;'],
    ['a hexadecimal bit string', '+', 'C <= A + x"F";'],
  ])('the conversion: %s', (_, operator, statement) => {
    expect(suggestsConversion(adviceOn({ statement, operator }))).toBe(true);
  });

  test('a clause for one part of numeric_std shows no conversion with it', () => {
    expect(adviceOn({ statement: 'C <= A + B;', operator: '+', uses: ['use ieee.numeric_std.signed;'] })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a concatenation of single bits is named as a whole', () => {
    expect(adviceOn({ statement: 'C <= (L & M & L & M) + 1;', operator: '+' })?.headline).toMatch(/^`L & M & L & M` is a vector of bits,/);
  });

  test("a concatenation of single bits is qualified, for `unsigned(L & M)` would be ambiguous", () => {
    expect(adviceOn({ statement: 'C <= (L & M & L & M) + 1;', operator: '+' })?.headline).toContain("`std_logic_vector(unsigned'(L & M & L & M) + 1)`");
  });
});

describe('review round 2', () => {
  const MINUS_OF_THEIR_OWN = '  function "-" (x, y : std_logic_vector) return std_logic_vector is begin return x; end function;';

  test('a long chain is read once, not again for each operator above it', () => {
    const statement = `C <= ${Array.from({ length: 24 }, () => 'C').join(' + ')};`;
    const started = performance.now();
    adviceOn({ statement, operator: '+' });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test('an operator of the student\'s own later in the calculation: no conversion', () => {
    expect(adviceOn({ statement: 'C <= (C + C) - C;', operator: '+', declared: [MINUS_OF_THEIR_OWN] })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test.each([
    ['a lower-case letter, which std_ulogic has not', 'C <= C + "000x";'],
    ['a character inside a concatenation that is no std_logic', "C <= C + ('2' & C(2 downto 0));"],
    ['an empty vector, whose sum is empty', 'C <= C + "";'],
  ])('no conversion: %s', (_, statement) => {
    expect(adviceOn({ statement, operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test.each([
    ['numeric_bit, whose `unsigned` is visible too', ['use ieee.numeric_std.all;', 'use ieee.numeric_bit.all;'], []],
    ['a signal of the student\'s own named `unsigned`', ['use ieee.numeric_std.all;'], ['  signal unsigned : integer;']],
  ])('no conversion with %s', (_, uses, declared) => {
    expect(adviceOn({ statement: 'C <= C + C;', operator: '+', uses, declared })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });
});

describe('review round 3', () => {
  test.each([
    ['a division by a written 0', '/', 'C <= C / 0;'],
    ['a remainder of a written zero vector', 'mod', 'C <= C mod "0000";'],
    ['a division by a hexadecimal 0', '/', 'C <= C / x"0";'],
  ])('no conversion: %s, which stops the run', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test.each([
    ['single bits before a slice', "C <= ('0' & '0' & C(1 downto 0)) + C;"],
  ])('the conversion: %s', (_, statement) => {
    expect(suggestsConversion(adviceOn({ statement, operator: '+' }))).toBe(true);
  });

  test('an element of an array of vectors is not named by the array\'s type', () => {
    const declared = ['  type ram is array (0 to 3) of std_logic_vector(3 downto 0);', '  signal mem : ram;'];
    expect(adviceOn({ statement: 'C <= mem(0) + mem(1);', operator: '+', declared })?.headline).toMatch(/^`mem\(0\)` and `mem\(1\)` are vectors of bits,/);
  });

  test('a conversion when std_logic_1164 is used only for std_ulogic_vector, the cast it needs', () => {
    const lines = [
      'library ieee;',
      'use ieee.std_logic_1164.std_ulogic_vector;',
      'use ieee.std_logic_1164.std_ulogic;',
      'use ieee.numeric_std.all;',
      'entity e is end entity;',
      'architecture rtl of e is',
      '  signal A, B : std_ulogic_vector(3 downto 0);',
      'begin',
      '  A <= A + B;',
      'end architecture;',
    ];
    // The cast is `std_ulogic_vector(…)`, which the clause makes visible.
    expect(adviceIn(lines.join('\n'), { line: 9, column: 8, operator: '+' })?.fix).toMatchObject({ conversion: 'std_ulogic_vector(unsigned(A) + unsigned(B))' });
  });
});

describe('review round 4', () => {
  test('a single bit in a `/` around a concatenation: no conversion', () => {
    expect(adviceOn({ statement: "S5 <= ('0' & (A + B)) / L;", operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a calculation around a concatenation of a sum: the conversion', () => {
    expect(suggestsConversion(adviceOn({ statement: "S5 <= ('0' & (A + B)) + 1;", operator: '+' }))).toBe(true);
  });
});

describe('review round 5', () => {
  test.each([
    ['a number longer than the vector, left of `mod`', 'mod', 'C <= 100 mod C;'],
    ['a number longer than the vector, right of `/`', '/', 'C <= C / 100;'],
    ['a number longer than the vector, right of `rem`', 'rem', 'C <= C rem 17;'],
    ['single switches after bits as written', '+', "C <= ('0' & '0' & SW(1) & SW(0)) + 1;"],
  ])('the conversion: %s', (_, operator, statement) => {
    expect(suggestsConversion(adviceOn({ statement, operator }))).toBe(true);
  });

  test.each([
    ['left of `rem`, which stops the run', 'rem', 'C <= 100 rem C;'],
    ['left of `/`, which cuts the quotient', '/', 'C <= 100 / C;'],
  ])('no conversion: a number longer than the vector %s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a concatenation of single switches is named as a whole', () => {
    expect(adviceOn({ statement: "C <= ('0' & '0' & SW(1) & SW(0)) + 1;", operator: '+' })?.headline).toMatch(/^`'0' & '0' & SW\(1\) & SW\(0\)` is a vector of bits,/);
  });

  test('a calculation in a concatenation says its bits when they are not the target\'s', () => {
    expect(adviceOn({ statement: "LEDR <= '0' & (A + B);", operator: '+' })?.headline).toContain('The result has 5 bits, but `LEDR` has 10.');
  });

  test('a single vector is named by its type', () => {
    expect(adviceOn({ statement: 'C <= C mod 100;', operator: 'mod' })?.headline).toMatch(/^`C` is of type `std_logic_vector`,/);
  });
});

describe('review round 6', () => {
  test('an operator written right before a parenthesis keeps a space before the conversion', () => {
    expect(adviceOn({ statement: 'C <= C mod(C);', operator: 'mod' })?.headline).toContain('`std_logic_vector(unsigned(C) mod unsigned(C))`');
  });

  test('a division by a concatenation of zeros: no conversion', () => {
    expect(adviceOn({ statement: 'C <= C / ("00" & "00");', operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });
});

describe('review round 7', () => {
  test('a division by zeros in parentheses inside a concatenation: no conversion', () => {
    expect(adviceOn({ statement: `C <= C / ("00" & ('0' & '0'));`, operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a number larger than a natural: no conversion', () => {
    expect(adviceOn({ statement: 'C <= C + 4294967295;', operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a slice is named by its declared type in the widening advice too', () => {
    expect(adviceOn({ statement: 'S5 <= A(3 downto 0) + B;', operator: '+' })?.headline).toMatch(/^`A\(3 downto 0\)` is a `std_ulogic_vector`/);
  });
});

describe('review round 8', () => {
  test('a reversed slice with no bits is converted with the rest', () => {
    const statement = 'C <= C + (C(0 downto 1) & C(3 downto 2));';
    expect(adviceOn({ statement, operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(C) + (unsigned(C(0 downto 1)) & unsigned(C(3 downto 2))))`');
  });
});

describe('review round 9', () => {
  test('a logical operation that names no vector gets no conversion: `unsigned(L and "0010")` would be ambiguous', () => {
    expect(adviceOn({ statement: 'C <= (L and "0010") + 1;', operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });
});

describe('review round 11', () => {
  test.each([
    ['single bits', "LEDR <= (A + B + D) & '0' & '0';"],
    ['a bit string', 'LEDR <= (A + B + D) & "00";'],
  ])('a narrower sum inside a concatenation with %s holds the Quick Fix back', (_, statement) => {
    expect(adviceOn({ statement, operator: '+' })?.fix).toBeUndefined();
  });

  test('a sum the student pads keeps the Quick Fix', () => {
    expect(suggestsConversion(adviceOn({ statement: "S5 <= '0' & (A + B);", operator: '+' }))).toBe(true);
  });
});

describe('review round 12', () => {
  test('the cast is around the calculation, not around the concatenation, which would be ambiguous', () => {
    expect(adviceOn({ statement: 'D <= (C + C) & C;', operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(C) + unsigned(C)) & C`');
  });

  test('a concatenation around a calculation keeps the Quick Fix', () => {
    expect(suggestsConversion(adviceOn({ statement: 'D <= (C + C) & C;', operator: '+' }))).toBe(true);
  });
});

describe('review round 13', () => {
  test('a shift by a constant: the conversion', () => {
    const declared = ['  constant SHIFT : natural := 1;'];
    expect(suggestsConversion(adviceOn({ statement: 'C <= C + (C srl SHIFT);', operator: '+', declared }))).toBe(true);
  });

  test('a division by weak zeros, which numeric_std reads as 0: no conversion', () => {
    expect(adviceOn({ statement: 'C <= C / "000L";', operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });
});

describe('review round 14', () => {
  test('a calculated shift count: the conversion', () => {
    const declared = ['  constant SHIFT : natural := 2;'];
    expect(suggestsConversion(adviceOn({ statement: 'C <= C + (C srl (SHIFT - 1));', operator: '+', declared }))).toBe(true);
  });
});

describe('§ 1.15: code that Quartus Prime Lite compiles', () => {
  test('a single bit beside the vector is written as a vector, for numeric_std has no `unsigned + std_logic` there', () => {
    expect(adviceOn({ statement: 'C <= A + L;', operator: '+' })?.headline).toContain("`std_logic_vector(unsigned(A) + ('0' & L))`");
  });

  test('a written 1 beside the vector is written as the number', () => {
    expect(adviceOn({ statement: "C <= A - '1';", operator: '-' })?.headline).toContain('`std_logic_vector(unsigned(A) - 1)`');
  });

  test('a sum the student pads is cast inside the concatenation', () => {
    expect(adviceOn({ statement: "S5 <= '0' & (A + B);", operator: '+' })?.headline).toContain("`'0' & std_ulogic_vector(unsigned(A) + unsigned(B))`");
  });

  test.each([
    ['only its type', 'use ieee.numeric_std.unsigned;'],
    ['only signed', 'use ieee.numeric_std.signed;'],
  ])('numeric_std used for %s: no conversion, whose operators would not be visible', (_, use) => {
    expect(adviceOn({ statement: 'C <= A + B;', operator: '+', uses: [use] })?.headline ?? '').not.toContain(SUGGESTS_CONVERSION);
  });

  test('a subtype of std_ulogic_vector gets a std_ulogic_vector cast', () => {
    const declared = ['  subtype word_t is std_ulogic_vector(3 downto 0);', '  signal W : word_t;'];
    expect(adviceOn({ statement: 'W <= A + B;', operator: '+', declared })?.headline).toContain('`std_ulogic_vector(unsigned(A) + unsigned(B))`');
  });

  test('an element of an array of std_ulogic_vector gets a std_ulogic_vector cast', () => {
    const declared = ['  type ram is array (0 to 3) of std_ulogic_vector(3 downto 0);', '  signal mem : ram;'];
    expect(adviceOn({ statement: 'mem(0) <= A + B;', operator: '+', declared })?.headline).toContain('`std_ulogic_vector(unsigned(A) + unsigned(B))`');
  });

  test('the older advice, which widens, casts to std_ulogic_vector too', () => {
    expect(adviceOn({ statement: 'S5 <= A + B;', operator: '+' })?.headline).toContain('`std_ulogic_vector(resize(unsigned(A), 5) + resize(unsigned(B), 5))`');
  });
});

describe('§ 1.15: the use clause', () => {
  test("a qualified concatenation of single bits adds numeric_std too, though `unsigned'(…)` is no call", () => {
    expect(adviceOn({ statement: 'C <= (L & M & L & M) + 1;', operator: '+', uses: [] })?.fix).toMatchObject({ pkg: { name: 'numeric_std' } });
  });
});

describe('§ 1.15: a comparison', () => {
  const COMPARED = "process (all) begin if (A + 1 = B + C) and L = '1' then LEDR(0) <= L; end if; end process;";

  test('every vector of the comparison is converted', () => {
    expect(adviceOn({ statement: COMPARED, operator: '+' })?.headline).toContain('`unsigned(A) + 1 = unsigned(B) + unsigned(C)`');
  });

  test('the Quick Fix rewrites only the comparison', () => {
    const lines = [...DESIGN.slice(0, 2), 'use ieee.numeric_std.all;', ...DESIGN.slice(2, -1), 'begin', COMPARED, 'end architecture;'];
    const content = lines.join('\n');
    const line = STATEMENT_LINE + 1;
    const advice = adviceIn(content, { line, column: COMPARED.indexOf(' + ') + 2, operator: '+' });
    expect(fixedFile(content, advice, line)?.split('\n')[line - 1]).toBe(
      "process (all) begin if (unsigned(A) + 1 = unsigned(B) + unsigned(C)) and L = '1' then LEDR(0) <= L; end if; end process;",
    );
  });

  test('a bit string it is compared with stays as written', () => {
    expect(adviceOn({ statement: "LEDR(0) <= '1' when A + B = \"0000\" else '0';", operator: '+' })?.headline).toContain('`unsigned(A) + unsigned(B) = "0000"`');
  });
});

describe('review round 1 of § 1.15', () => {
  test('a single bit into a longer target gets no Quick Fix from the conversion that widens it, which keeps `+ L`', () => {
    expect(adviceOn({ statement: 'S5 <= A + L;', operator: '+' })?.fix).toBeUndefined();
  });

  test('a calculation inside a concatenation of single bits gets no Quick Fix that would qualify around it', () => {
    expect(adviceOn({ statement: "C <= ('0' & ((L & M & L) + L)) + 1;", operator: '+' })?.fix).toBeUndefined();
  });

  test('a calculated bit keeps its parentheses, for `&` binds before `xor`', () => {
    expect(adviceOn({ statement: 'C <= A + (L xor M);', operator: '+' })?.headline).toContain("`std_logic_vector(unsigned(A) + ('0' & (L xor M)))`");
  });

  test('numeric_std used for its type only gets no Quick Fix at all', () => {
    expect(adviceOn({ statement: 'C <= A + B;', operator: '+', uses: ['use ieee.numeric_std.unsigned;'] })?.fix).toBeUndefined();
  });

  test('a vector of the other type beside the calculation in a concatenation is cast too', () => {
    expect(adviceOn({ statement: 'D <= (A + B) & B;', operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(A) + unsigned(B)) & std_logic_vector(B)`');
  });

  test('a one-bit vector and a bit get no Quick Fix: `(\'0\' & L)` has two bits', () => {
    expect(adviceOn({ statement: 'C(0 downto 0) <= A(0 downto 0) + L;', operator: '+' })?.fix).toBeUndefined();
  });

  test('an element of an array of a subtype of std_ulogic_vector gets a std_ulogic_vector cast', () => {
    const declared = ['  subtype word_t is std_ulogic_vector(3 downto 0);', '  type ram is array (0 to 3) of word_t;', '  signal W : ram;'];
    expect(adviceOn({ statement: 'W(0) <= A + B;', operator: '+', declared })?.headline).toContain('`std_ulogic_vector(unsigned(A) + unsigned(B))`');
  });

  test('a keyword right before the comparison keeps a space', () => {
    const statement = 'process (all) begin if(A)+1=B then LEDR(0) <= L; end if; end process;';
    const lines = [...DESIGN.slice(0, 2), 'use ieee.numeric_std.all;', ...DESIGN.slice(2, -1), 'begin', statement, 'end architecture;'];
    const content = lines.join('\n');
    const line = STATEMENT_LINE + 1;
    const advice = adviceIn(content, { line, column: statement.indexOf(')+1') + 2, operator: '+' });
    expect(fixedFile(content, advice, line)?.split('\n')[line - 1]).toBe('process (all) begin if unsigned(A)+1=unsigned(B) then LEDR(0) <= L; end if; end process;');
  });
});

describe('review round 2 of § 1.15', () => {
  const SINGLE_BIT = '`L` is a single bit, and `numeric_std` in Quartus Prime Lite has no `+`';

  /** The line after the Quick Fix, GHDL's caret at `column` (1-based) of `statement`. */
  function fixedLineAt(statement: string, column: number): string | undefined {
    const lines = [...DESIGN.slice(0, 2), 'use ieee.numeric_std.all;', ...DESIGN.slice(2, -1), 'begin', statement, 'end architecture;'];
    const content = lines.join('\n');
    const line = STATEMENT_LINE + 1;
    return fixedFile(content, adviceIn(content, { line, column, operator: '+' }), line)?.split('\n')[line - 1];
  }

  test('a bit beside a 1-bit vector in a comparison gets no Quick Fix: `(\'0\' & L)` would change its result', () => {
    const advice = adviceOn({ statement: 'process (all) begin if A(0 downto 0) + L = 0 then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect(advice?.fix).toBeUndefined();
  });

  test('a bit beside an unsigned target is explained, with no Quick Fix that keeps `+ L`', () => {
    const advice = adviceOn({ statement: 'U <= A + L;', operator: '+' });
    expect(advice?.headline).toContain(SINGLE_BIT);
    expect(advice?.headline).toContain("as `('0' & L)`, and each vector of bits as an `unsigned`, as `unsigned(A)`");
    expect(advice?.fix).toBeUndefined();
  });

  test('a bit beside an unsigned inside a longer calculation is explained too', () => {
    const advice = adviceOn({ statement: 'C <= A + L + U;', operator: '+' });
    expect(advice?.headline).toContain(SINGLE_BIT);
    expect(advice?.fix).toBeUndefined();
  });

  test('a logical operation of a vector and a bit gets no Quick Fix, and is explained', () => {
    for (const statement of ['C <= A + (B and L);', 'C <= A + (L and B);']) {
      const advice = adviceOn({ statement, operator: '+' });
      expect(advice?.fix).toBeUndefined();
      expect(advice?.headline).toContain("`(B'range => L)`");
    }
  });

  test('every vector of the other type in the concatenation is cast, a cast to it renamed', () => {
    expect(adviceOn({ statement: 'D <= (A + B) & (not B);', operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(A) + unsigned(B)) & std_logic_vector(not B)`');
    expect(adviceOn({ statement: 'D <= (A + B) & std_ulogic_vector(U);', operator: '+' })?.headline).toContain('`std_logic_vector(unsigned(A) + unsigned(B)) & std_logic_vector(U)`');
  });

  test('a word right after the rewritten comparison keeps a space', () => {
    const then = "process (all) begin if B=A+('1')then LEDR(0) <= L; end if; end process;";
    expect(fixedLineAt(then, then.indexOf("+('1')") + 1)).toBe('process (all) begin if unsigned(B)=unsigned(A)+1 then LEDR(0) <= L; end if; end process;');
    const and = "process (all) begin if B=A+'1'and L='1' then LEDR(0) <= L; end if; end process;";
    expect(fixedLineAt(and, and.indexOf("+'1'") + 1)).toBe("process (all) begin if unsigned(B)=unsigned(A)+1 and L='1' then LEDR(0) <= L; end if; end process;");
  });

  test('numeric_std used only in part says so, and gives no conversion that would not compile', () => {
    const advice = adviceOn({ statement: 'S5 <= A + B;', operator: '+', uses: ['use ieee.numeric_std.unsigned;'] });
    expect(advice?.headline).toBe('`numeric_std` is used only in part here, so its `+` is not visible — use `use ieee.numeric_std.all;` instead.');
    expect(advice?.fix).toBeUndefined();
  });

  test('numeric_std used only in part leaves the advice on other operators as it was', () => {
    const adviceWith = (use: string) => {
      const lines = [...DESIGN.slice(0, 2), use, ...DESIGN.slice(2, -1), 'begin', '  L <= not A;', 'end architecture;'];
      const content = lines.join('\n');
      const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'DE1_SoC.vhdl', content }] };
      const parsed = parseDiagnostics(`DE1_SoC.vhdl:${STATEMENT_LINE + 1}:8:error: can't match operator "not" with type std_logic`);
      return adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot)[0]?.advice;
    };
    expect(adviceWith('use ieee.numeric_std.signed;')?.headline).toBe(adviceWith('use ieee.numeric_std.all;')?.headline);
  });
});

describe('review round 3 of § 1.15', () => {
  test('a logical operation inside another, or with an unsigned, gets no Quick Fix that keeps a bit beside a vector', () => {
    for (const statement of ['C <= A + (not (B and L));', 'C <= A + (U and L);']) {
      expect(adviceOn({ statement, operator: '+' })?.fix).toBeUndefined();
    }
  });

  test('a number or bits the calculation does not take as written get no Quick Fix from the older conversion', () => {
    for (const [statement, operator] of [['C <= A + 16;', '+'], ['C <= A / 0;', '/'], ['C <= A + "000x";', '+']] as const) {
      const advice = adviceOn({ statement, operator });
      expect(advice?.headline).toBeDefined();
      expect(advice?.fix).toBeUndefined();
    }
  });

  test('a number that fits the widened calculation keeps the Quick Fix', () => {
    expect(adviceOn({ statement: 'S5 <= A + 16;', operator: '+' })?.fix).toBeDefined();
  });

  test('a std_ulogic_vector and a std_logic_vector in a logical operation are explained, with no Quick Fix', () => {
    const concatenated = adviceOn({ statement: 'D <= (A + B) & (B and C);', operator: '+' });
    expect(concatenated?.fix).toBeUndefined();
    expect(concatenated?.headline).toContain('which are two types in Quartus Prime Lite');
    expect(adviceOn({ statement: 'S5 <= A + (B and C);', operator: '+' })?.fix).toBeUndefined();
  });

  test('a bit beside a vector in a function argument is explained, with no Quick Fix', () => {
    const declared = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];
    const advice = adviceOn({ statement: 'U <= f(A + L);', operator: '+', declared });
    expect(advice?.fix).toBeUndefined();
    expect(advice?.headline).toContain('`L` is a single bit');
  });

  test('a bit beside a 1-bit vector is advised as one bit', () => {
    const advice = adviceOn({ statement: 'process (all) begin if A(0 downto 0) + L = 0 then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect(advice?.headline).toContain("as `unsigned'(0 => L)`, and each vector of bits as an `unsigned`, as `unsigned(A(0 downto 0))`");
  });

  test('a bit in another condition than the one at the caret is not the advice', () => {
    const advice = adviceOn({ statement: "LEDR(0) <= '1' when A + 1 = N and U + L = U else '0';", operator: '+' });
    expect(advice?.headline ?? '').not.toContain('single bit');
  });

  test('an architecture with no use clause of its own is not said to use numeric_std in part', () => {
    const lines = ['architecture rtl of e is', '  signal A, B, C : std_ulogic_vector(3 downto 0);', 'begin', '  C <= A + B;', 'end architecture;'];
    expect(adviceIn(lines.join('\n'), { line: 4, column: 10, operator: '+' })?.headline ?? '').not.toContain('used only in part');
  });
});

describe('review round 4 of § 1.15', () => {
  const fUnsigned = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];

  test('a calculation inside an `and` with a bit gets no Quick Fix', () => {
    for (const statement of ['C <= (A + B) and L;', 'C <= (A + B) and (B and L);']) {
      expect(adviceOn({ statement, operator: '+' })?.fix).toBeUndefined();
    }
  });

  test('two vector types through `not` or a cast get no Quick Fix', () => {
    for (const statement of ['S5 <= A + ((not B) and C);', 'S5 <= A + (B and std_logic_vector(U));']) {
      expect(adviceOn({ statement, operator: '+' })?.fix).toBeUndefined();
    }
  });

  test("a parameter of type std_ulogic_vector gets the std_ulogic_vector cast", () => {
    const declared = ['  function g(x : std_ulogic_vector) return std_logic_vector is begin return std_logic_vector(x); end function;'];
    const fix = adviceOn({ statement: 'C <= g(A + B);', operator: '+', declared })?.fix;
    expect(fix).toMatchObject({ conversion: expect.stringMatching(/^std_ulogic_vector\(/) });
  });

  test('numeric_std used only in part is said in an argument too', () => {
    const advice = adviceOn({ statement: 'U <= f(A + 1);', operator: '+', uses: ['use ieee.numeric_std.unsigned;'], declared: fUnsigned });
    expect(advice?.headline).toContain('used only in part');
    expect(advice?.fix).toBeUndefined();
  });

  test('a number the calculation does not take is explained, in an assignment and in an argument', () => {
    const cases = [
      ['C <= A + 16;', '+', '`16` needs more than the 4 bits of the result'],
      ['C <= A / 0;', '/', 'a division by 0 stops the simulation'],
      ['C <= A + "000x";', '+', 'neither `0` nor `1`'],
      ['U <= f(A + 16);', '+', '`16` needs more than the 4 bits'],
      ['U <= f(A / 0);', '/', 'a division by 0'],
    ] as const;
    for (const [statement, operator, says] of cases) {
      const advice = adviceOn({ statement, operator, declared: fUnsigned });
      expect(advice?.headline).toContain(says);
      expect(advice?.fix).toBeUndefined();
    }
  });

  test('a character that is no std_logic value is not advised as a bit', () => {
    expect(adviceOn({ statement: "C <= A + '2';", operator: '+' })?.headline ?? '').not.toContain("('0' & '2')");
  });
});

describe('review round 5 of § 1.15', () => {
  const fUnsigned = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];

  test('a number after a calculation in an argument is checked against the calculation\'s bits', () => {
    const advice = adviceOn({ statement: 'U <= f(A + B + 16);', operator: '+', declared: fUnsigned });
    expect(advice?.headline).toContain('`16` needs more than the 4 bits');
    expect(advice?.fix).toBeUndefined();
  });

  test('a bit string beside a vector takes its type in the type check', () => {
    expect(adviceOn({ statement: 'S5 <= A + (B and (C xor "1111"));', operator: '+' })?.fix).toBeUndefined();
  });

  test('a concatenation of bits under `not` beside the calculation gets no cast', () => {
    expect(adviceOn({ statement: 'D <= (A + B) & (not (L & M & L & M));', operator: '+' })?.fix).toBeUndefined();
  });

  test('a character that is no std_logic value is explained, with no Quick Fix', () => {
    const advice = adviceOn({ statement: "C <= A + '2';", operator: '+' });
    expect(advice?.headline).toContain("`'2'` is no value of a bit");
    expect(advice?.fix).toBeUndefined();
  });

  test('a number into an integer keeps the conversion to integer', () => {
    expect(adviceOn({ statement: 'N <= A + 16;', operator: '+' })?.fix).toMatchObject({ conversion: expect.stringContaining('to_integer(unsigned(A)) + 16') });
  });

  test('a bit string in another comparison than the one at the caret is not checked', () => {
    const advice = adviceOn({ statement: "LEDR(0) <= '1' when A + 1 = N and B = \"ZZZZ\" else '0';", operator: '+' });
    expect(advice?.headline ?? '').not.toContain('ZZZZ');
  });

  test('a bit after a 1-bit calculation is advised as one bit', () => {
    const advice = adviceOn({ statement: 'process (all) begin if A(0 downto 0) + B(0 downto 0) + L = 0 then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect(advice?.headline).toContain("as `unsigned'(0 => L)`, and each vector of bits as an `unsigned`, as `unsigned(A(0 downto 0))`");
  });

  test('a number may be longer as the divisor of `mod`', () => {
    expect(adviceOn({ statement: 'U <= A mod 16;', operator: 'mod' })?.headline ?? '').not.toContain('needs more than');
  });
});

describe('review round 6 of § 1.15', () => {
  const fUnsigned = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];

  test('a number after a calculation with an unsigned in an argument is checked', () => {
    const advice = adviceOn({ statement: 'U <= f(A + U + 16);', operator: '+', declared: fUnsigned });
    expect(advice?.headline).toContain('`16` needs more than the 4 bits');
    expect(advice?.fix).toBeUndefined();
  });

  test('a concatenation takes the type of its vector in the type check', () => {
    expect(adviceOn({ statement: "U <= C + (B xor ('0' & C(2 downto 0)));", operator: '+' })?.fix).toBeUndefined();
  });

  test('a number compared with an integer, or calculated with a number, keeps its Quick Fix', () => {
    const compared = adviceOn({ statement: 'process (all) begin if A + 16 = N then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect(compared?.fix).toBeDefined();
    expect(adviceOn({ statement: 'C <= A + (16 / 2);', operator: '+' })?.fix).toBeDefined();
  });

  test('bits that are no number inside a side are explained, with no Quick Fix', () => {
    for (const statement of ["C <= A + (B(3 downto 1) & '2');", 'C <= A + "000X";', "C <= A + 'x';"]) {
      const advice = adviceOn({ statement, operator: '+' });
      expect(advice?.fix).toBeUndefined();
      expect(advice?.headline).toMatch(/no value of a bit|neither `0` nor `1`/);
    }
  });
});

describe('review round 7 of § 1.15', () => {
  test('a quoted vector with an underscore is explained, with no Quick Fix', () => {
    const advice = adviceOn({ statement: 'D <= D + "0000_0001";', operator: '+' });
    expect(advice?.headline).toContain('`B"0000_0001"`');
    expect(advice?.fix).toBeUndefined();
  });

  test('a bit string is checked in its notation', () => {
    for (const statement of ['C <= A + B"000X";', 'C <= C + B"01XZ";']) expect(adviceOn({ statement, operator: '+' })?.headline).toContain('neither `0` nor `1`');
    expect(adviceOn({ statement: 'D <= D + B"0000_0001";', operator: '+' })?.fix).toBeDefined();
    expect(adviceOn({ statement: 'C <= A + x"F";', operator: '+' })?.fix).toBeDefined();
  });

  test('a shift keeps the type of its vector in the type check', () => {
    expect(adviceOn({ statement: 'D <= (A + B) & (B xor (C sll 1));', operator: '+' })?.fix).toBeUndefined();
  });

  test('a number after a product in an argument is checked against the bits of the product', () => {
    const declared = ['  signal W : unsigned(7 downto 0);', '  function f(x : unsigned) return unsigned is begin return x; end function;'];
    const cut = adviceOn({ statement: 'W <= f(A * U + 256);', operator: '*', declared });
    expect(cut?.headline).toContain('`256` needs more than the 8 bits');
    expect(cut?.fix).toBeUndefined();
    expect(adviceOn({ statement: 'W <= f(A * U + 255);', operator: '*', declared })?.fix).toBeDefined();
  });
});

describe('review round 8 of § 1.15', () => {
  const declared = ['  signal W : unsigned(7 downto 0);', '  function f(x : unsigned) return unsigned is begin return x; end function;'];

  test('a quoted vector with an underscore on the other side of a comparison is explained', () => {
    const advice = adviceOn({ statement: 'process (all) begin if D + 1 = "0000_0001" then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect([advice?.headline?.includes('`B"0000_0001"`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a number in a sum inside a concatenation is checked against the sum\'s bits, not the target\'s', () => {
    const advice = adviceOn({ statement: 'W <= (A + 16) & U;', operator: '+', declared });
    expect([advice?.headline?.includes('`16` needs more than the 4 bits'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a number fitting the bits of the vector beside it keeps the Quick Fix in a narrower target', () => {
    expect(adviceOn({ statement: 'C <= (D + 16) mod "1010";', operator: '+' })?.fix).toBeDefined();
  });

  test.each(['U <= f(A + (U sll 1) + 16);', 'U <= f(A + (not U) + 16);'])('a shifted or inverted unsigned keeps its bits: `%s`', (statement) => {
    expect(adviceOn({ statement, operator: '+', declared })?.headline).toContain('`16` needs more than the 4 bits');
  });
});

describe('review round 9 of § 1.15', () => {
  const declared = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];

  test('the other side of a negated comparison is checked', () => {
    const advice = adviceOn({ statement: 'process (all) begin if not (D + 1 = "0000_0001") then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect([advice?.headline?.includes('`B"0000_0001"`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a negated comparison with an integer keeps its Quick Fix', () => {
    expect(adviceOn({ statement: 'process (all) begin if not (A + 16 = N) then LEDR(0) <= L; end if; end process;', operator: '+' })?.fix).toBeDefined();
  });

  test('a number in a sum inside a product is checked against the sum\'s bits', () => {
    expect(adviceOn({ statement: 'D <= (A + 16) * 2;', operator: '+' })?.headline).toContain('`16` needs more than the 4 bits');
  });

  test.each([
    ['S5 <= A + (\'0\' & U) + 32;', '`32` needs more than the 5 bits'],
    ['U <= f(A + (U & U) + 256);', '`256` needs more than the 8 bits'],
  ])('a concatenation with an unsigned has its sides\' bits: `%s`', (statement, headline) => {
    expect(adviceOn({ statement, operator: '+', declared })?.headline).toContain(headline);
  });

  test('a bit that is no number in a concatenation is explained, with no Quick Fix', () => {
    const advice = adviceOn({ statement: "C <= A + (B(3 downto 1) & 'X');", operator: '+' });
    expect([advice?.headline?.includes('neither `0` nor `1`'), advice?.fix]).toEqual([true, undefined]);
  });
});

describe('review round 10 of § 1.15', () => {
  test('beside rising_edge, a comparison with an integer keeps its Quick Fix', () => {
    expect(adviceOn({ statement: 'process (all) begin if rising_edge(L) and A + 16 = N then LEDR(0) <= L; end if; end process;', operator: '+' })?.fix).toBeDefined();
  });

  test('beside rising_edge, the other side of the comparison is checked', () => {
    const advice = adviceOn({ statement: 'process (all) begin if rising_edge(L) and D + 1 = "0000_0001" then LEDR(0) <= L; end if; end process;', operator: '+' });
    expect([advice?.headline?.includes('`B"0000_0001"`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a comparison with a written number keeps the width check', () => {
    expect(adviceOn({ statement: 'process (all) begin if not (A + U + 16 = 0) then LEDR(0) <= L; end if; end process;', operator: '+' })?.headline).toContain('`16` needs more than the 4 bits');
  });

  test('a concatenation of bits beside the calculation is explained, with no Quick Fix', () => {
    const advice = adviceOn({ statement: 'C <= (A(1 downto 0) + 1) & (not (L & M));', operator: '+' });
    expect([advice?.headline?.includes('`bits <= not (L & M);`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a bit that is no number in an argument is explained as such', () => {
    const declared = ['  function f(x : unsigned) return unsigned is begin return x; end function;'];
    expect(adviceOn({ statement: "U <= f(A + 'X');", operator: '+', declared })?.headline).toContain('neither `0` nor `1`');
  });
});

describe('review round 11 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test('a comparison with a written number keeps the conversion to integers', () => {
    expect(adviceOn({ statement: ifStatement('A + 16 > 20'), operator: '+' })?.fix).toBeDefined();
  });

  test('an unsigned in a calculation compared with an integer keeps the width check', () => {
    expect(adviceOn({ statement: ifStatement('A + U + 16 = N'), operator: '+' })?.headline).toContain('`16` needs more than the 4 bits');
  });

  test('a named natural has no bits of its own', () => {
    expect(adviceOn({ statement: 'C <= A + K + 16;', operator: '+', declared: ['  constant K : natural := 1;'] })?.headline).toContain('`16` needs more than the 4 bits');
  });

  test('a calculation compared with bits of no one type is explained, with no Quick Fix', () => {
    const advice = adviceOn({ statement: ifStatement('A(1 downto 0) + 1 = not (L & M)'), operator: '+' });
    expect([advice?.headline?.includes('`bits <= not (L & M);`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a number left of a division is said to make the quotient too long', () => {
    expect(adviceOn({ statement: 'C <= 16 / A;', operator: '/' })?.headline).toContain('so the quotient may too');
  });

  test('a bit beside a 1-bit sum is written as one bit', () => {
    const declared = ['  signal A1 : std_ulogic_vector(0 downto 0);', '  signal U1 : unsigned(0 downto 0);'];
    expect(adviceOn({ statement: ifStatement('A1 + U1 + L = 0'), operator: '+', declared })?.headline).toContain("as `unsigned'(0 => L)`, and each vector of bits as an `unsigned`, as `unsigned(A1)`");
  });
});

describe('review round 12 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test('a calculation compared with an unsigned keeps the conversion to integers', () => {
    expect(adviceOn({ statement: ifStatement('A + 16 > U'), operator: '+' })?.fix).toBeDefined();
  });

  test('bits of no one type are found beside a named addend too', () => {
    const advice = adviceOn({ statement: ifStatement('A(1 downto 0) + STEP = not (L & M)'), operator: '+', declared: ['  constant STEP : natural := 1;'] });
    expect([advice?.headline?.includes('`bits <= not (L & M);`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('inverted bits of no one type as an operand are explained', () => {
    expect(adviceOn({ statement: 'C <= A + (not (L & M));', operator: '+' })?.headline).toContain('`bits <= not (L & M);`');
  });

  test('two bits beside a 1-bit vector are each written as one bit', () => {
    const declared = ['  signal T : std_logic_vector(0 downto 0);'];
    expect(adviceOn({ statement: ifStatement('T + L + M = 0'), operator: '+', declared })?.headline).toContain("as `unsigned'(0 => M)`, and each vector of bits as an `unsigned`, as `unsigned(T)`");
  });

  test('a number left of rem is said to stop the run', () => {
    expect(adviceOn({ statement: 'C <= 16 rem A;', operator: 'rem' })?.headline).toContain('stops the run');
  });
});

describe('review round 13 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test('padded sums keep their Quick Fix', () => {
    const declared = ['  signal SUM : unsigned(4 downto 0);'];
    expect(adviceOn({ statement: "SUM <= ('0' & A) + ('0' & B) + 1;", operator: '+', declared })?.fix).toBeDefined();
  });

  test.each([
    ['A + 16 > N + 1', '+'],
    ['16 rem A = N + 1', 'rem'],
  ])('a calculation compared with an integer calculation keeps the conversion to integers: `%s`', (condition, operator) => {
    expect(adviceOn({ statement: ifStatement(condition), operator })?.headline ?? '').not.toMatch(/needs more than|stops the run/);
  });

  test('inverted bits of no one type in an argument are explained', () => {
    const declared = ['  function f(x : std_ulogic_vector) return std_logic is begin return x(0); end function;'];
    expect(adviceOn({ statement: 'L <= f(A + (not (L & M)));', operator: '+', declared })?.headline).toContain('`bits <= not (L & M);`');
  });

  test('bits of no one type in another condition are not this one\'s', () => {
    expect(adviceOn({ statement: ifStatement('A + 1 = N and B + (not (L & M)) = 0'), operator: '+' })?.fix).toBeDefined();
  });
});

describe('review round 14 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test("a padded unsigned compared with a sum keeps the Quick Fix", () => {
    expect(adviceOn({ statement: ifStatement("S5 + 1 = ('0' & U)"), operator: '+' })?.fix).toBeDefined();
  });

  test('an inverted padded unsigned is not said to have no type', () => {
    expect(adviceOn({ statement: "U <= A + (not ('0' & U(2 downto 0)));", operator: '+' })?.headline ?? '').not.toContain('no type of their own');
  });

  test.each(['-1', '(-1)'])('a comparison with %s keeps the Quick Fix', (number) => {
    expect(adviceOn({ statement: ifStatement(`A - 16 = ${number}`), operator: '-' })?.fix).toBeDefined();
  });

  test('a number cut on the other side of an integer comparison is said so', () => {
    expect(adviceOn({ statement: ifStatement('A + 1 = U + 16'), operator: '+' })?.headline).toContain('`16`');
  });

  test('a calculation concatenated with bits of no one type in an argument is given a signal of its own', () => {
    const declared = ['  function f(x : std_ulogic_vector) return std_logic is begin return x(0); end function;'];
    const advice = adviceOn({ statement: 'L <= f((A(1 downto 0) + 1) & (not (L & M)));', operator: '+', declared });
    expect([advice?.headline?.includes('`sum <= A(1 downto 0) + 1;`'), advice?.fix]).toEqual([true, undefined]);
  });
});

describe('review round 15 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test('a calculation concatenated with bits in parentheses in an argument is given a signal of its own', () => {
    const declared = ['  function f(x : std_ulogic_vector) return std_logic is begin return x(0); end function;'];
    const advice = adviceOn({ statement: 'L <= f((A(1 downto 0) + 1) & (L & M));', operator: '+', declared });
    expect([advice?.headline?.includes('`sum <='), advice?.fix]).toEqual([true, undefined]);
  });

  test.each(['-N', 'abs N', '-(N + 1)'])('a comparison with %s keeps the Quick Fix', (other) => {
    expect(adviceOn({ statement: ifStatement(`A - 16 = ${other}`), operator: '-' })?.fix).toBeDefined();
  });

  test('shifted bits of no one type are explained', () => {
    const advice = adviceOn({ statement: ifStatement('A(1 downto 0) + 1 = (L & M) sll 1'), operator: '+' });
    expect([advice?.headline?.includes('`bits <='), advice?.fix]).toEqual([true, undefined]);
  });
});

describe('review round 16 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = ['  function f(x : std_ulogic_vector) return std_logic is begin return x(0); end function;'];

  test.each([
    ['joined with a vector', 'L <= f((A(1 downto 0) + 1) & B(1 downto 0));'],
    ['in another pair of parentheses', 'L <= f(((A(1 downto 0) + 1) & (L & M)));'],
  ])('a calculation in an argument %s gets no Quick Fix', (_, statement) => {
    expect(adviceOn({ statement, operator: '+', declared })?.fix).toBeUndefined();
  });

  test('a comparison with -N - 1 keeps the Quick Fix', () => {
    expect(adviceOn({ statement: ifStatement('A - 16 = -N - 1'), operator: '-' })?.fix).toBeDefined();
  });

  test('inverted shifted bits of no one type are explained', () => {
    const advice = adviceOn({ statement: ifStatement('A(1 downto 0) + 1 = not ((L & M) sll 1)'), operator: '+' });
    expect([advice?.headline?.includes('`bits <='), advice?.fix]).toEqual([true, undefined]);
  });
});

describe('review round 17 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;

  test('a sum joined with bits for an unsigned parameter keeps its Quick Fix', () => {
    const declared = ['  function f(x : unsigned) return std_logic is begin return x(0); end function;'];
    expect(adviceOn({ statement: "L <= f('0' & (A + 1));", operator: '+', declared })?.fix).toBeDefined();
  });

  test.each([
    ['assigned', 'D <= (not (A + 1)) & C;', []],
    ['an argument', 'L <= f((not (A + 1)) & C);', ['  function f(x : std_logic_vector) return std_logic is begin return x(0); end function;']],
  ])('an inverted sum among bits, %s, gets no Quick Fix that makes it an integer', (_, statement, declared) => {
    const advice = adviceOn({ statement, operator: '+', declared });
    expect([advice?.headline?.includes('`sum <= A + 1;`'), advice?.fix]).toEqual([true, undefined]);
  });

  test('a comparison of an unsigned sum with joined bits keeps its Quick Fix', () => {
    expect(adviceOn({ statement: ifStatement('A + U = "00" & L & M'), operator: '+' })?.fix).toBeDefined();
  });

  test('shifted bits of no one type as an operand are explained', () => {
    const declared = ['  signal T : std_logic_vector(1 downto 0);'];
    expect(adviceOn({ statement: 'T <= T + ((L & M) sll 1);', operator: '+', declared })?.headline).toContain('`bits <=');
  });
});

describe('review round 18 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = ['  signal T : std_logic_vector(1 downto 0);'];

  test.each([
    ['T & (not (L & M))', 'compares only with a number or an `unsigned`'],
    ['T & ((L & M) sll 1)', '`bits <= (L & M) sll 1;`'],
  ])('a sum compared with %s gets no Quick Fix that compares an integer with bits', (bits, advised) => {
    const advice = adviceOn({ statement: ifStatement(`A + 1 = ${bits}`), operator: '+', declared });
    expect([advice?.headline?.includes(advised), advice?.fix]).toEqual([true, undefined]);
  });

  test.each(['(L & M) sll 1', 'not (L & M)'])('bits beside an unsigned in the calculation keep the Quick Fix: %s', (bits) => {
    expect(adviceOn({ statement: ifStatement(`A + U + (${bits}) = 0`), operator: '+' })?.fix).toBeDefined();
  });

  test('a sum with an unsigned and a to_integer operand, shifted, keeps the Quick Fix', () => {
    expect(adviceOn({ statement: ifStatement('(A + U + to_integer(unsigned(B))) srl 1 = 5'), operator: '+' })?.fix).toBeDefined();
  });
});

describe('review round 19 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const step = ['  constant STEP : natural := 1;'];

  test.each([
    ['not B', 'compares only with a number or an `unsigned`'],
    ['"0001"', 'compares only with a number or an `unsigned`'],
  ])('a sum with a named number compared with %s gets no Quick Fix that compares an integer with bits', (other, advised) => {
    const advice = adviceOn({ statement: ifStatement(`A + STEP = ${other}`), operator: '+', declared: step });
    expect([advice?.headline?.includes(advised), advice?.fix]).toEqual([true, undefined]);
  });

  test('a boolean call in another condition leaves the Quick Fix', () => {
    const declared = ['  function is_zero(x : std_ulogic_vector) return boolean is begin return x = "0000"; end function;'];
    expect(adviceOn({ statement: ifStatement('is_zero(B) and A + 16 = N'), operator: '+', declared })?.fix).toBeDefined();
  });

  test('bits of no one type before an unsigned later in the sum are explained', () => {
    expect(adviceOn({ statement: ifStatement('A + (not (L & M)) + U = 0'), operator: '+' })?.headline).toContain('`bits <= not (L & M);`');
  });
});

describe('review round 20 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = ['  constant STEP : natural := 1;', '  function is_zero(x : std_ulogic_vector) return boolean is begin return x = "0000"; end function;'];
  const headlineOf = (condition: string) => adviceOn({ statement: ifStatement(condition), operator: '+', declared })?.headline ?? '';

  test.each(["A + 1 = '1'", 'A + 1 = SW(0)', 'A + 1 = not "0000"', 'A + STEP = "0001" sll 1', 'A + STEP = x"FFFFFFFF"'])('no conversion of the other side is written out: %s', (condition) => {
    expect(headlineOf(condition)).not.toMatch(/to_integer\(unsigned\(|write it as/);
  });

  test('a negated boolean call in another condition leaves the Quick Fix', () => {
    expect(adviceOn({ statement: ifStatement('not is_zero(B) and A + 16 = N'), operator: '+', declared })?.fix).toBeDefined();
  });

  test.each(['<', '>', '/='])('the explanation names %s', (relation) => {
    expect(headlineOf(`A + STEP ${relation} B`)).toContain(`which \`${relation}\` compares only`);
  });
});

describe('review round 21 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    "  function double(x : std_ulogic_vector) return std_ulogic_vector is begin return x(2 downto 0) & '0'; end function;",
    '  function limit(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)) * 2; end function;',
  ];

  test('a comparison with a function returning a vector gets no Quick Fix', () => {
    expect(adviceOn({ statement: ifStatement('A + 1 = double(B)'), operator: '+', declared })?.fix).toBeUndefined();
  });
});

describe('review round 22 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const functions = [
    '  subtype word_t is std_ulogic_vector(3 downto 0);',
    "  function twice(x : word_t) return word_t is begin return x(2 downto 0) & '0'; end function;",
    '  function limit(x : std_ulogic_vector; scale : natural) return natural is begin return to_integer(unsigned(x)) * scale; end function;',
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
  ];
  const fixOf = (condition: string) => adviceOn({ statement: ifStatement(condition), operator: '+', declared: functions })?.fix;

  test('a function returning a subtype of a vector of bits gets no Quick Fix', () => {
    expect(fixOf('A + 1 = twice(B)')).toBeUndefined();
  });
});

describe('review round 23 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const functions = [
    "  function twice(x : std_ulogic_vector) return std_ulogic_vector is begin return x(2 downto 0) & '0'; end function;",
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
  ];

  test('a declaration in a comment is not read for the return type', () => {
    const declared = ['  -- function twice(x : std_ulogic_vector) return unsigned is', ...functions];
    expect(adviceOn({ statement: ifStatement('A + 1 = twice(B)'), operator: '+', declared })?.fix).toBeUndefined();
  });
});

describe('review round 24 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal W : unsigned(4 downto 0);',
    '  signal NN : natural;',
    "  function twice(x : std_ulogic_vector) return std_ulogic_vector is begin return x(2 downto 0) & '0'; end function;",
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
    "  function parity(x : std_ulogic_vector) return std_logic is begin return x(0); end function;",
    '  function f(x : std_ulogic_vector) return std_logic is begin return x(0); end function;',
  ];
  const adviceFor = (statement: string, operator = '+') => adviceOn({ statement, operator, declared });

  test.each([
    ["W <= ('0' & A) + L;", "`unsigned('0' & A)`"],
    ['U <= (L & A(2 downto 0)) + M;', '`unsigned(L & A(2 downto 0))`'],
    ['U <= A + L + B;', '`unsigned(A)`'],
    ['L <= f(A + M + B);', '`unsigned(A)`'],
    ['U <= A + (not L) + M;', '`unsigned(A)`'],
    ['C <= (A + L) xor B;', '`unsigned(A)`'],
  ])('the bit advice for `%s` says to write each vector of bits as an unsigned, as %s, and to convert the result', (statement, converted) => {
    expect(adviceFor(statement)?.headline).toContain(`as ${converted}; convert the result to the type it goes to`);
  });

  test('a comparison with a function returning a bit gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = parity(B)'))?.fix).toBeUndefined();
  });
});

describe('review round 25 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal W : unsigned(4 downto 0);',
    "  function parity(x : std_ulogic_vector) return std_logic is begin return x(0); end function;",
    '  subtype one_t is std_ulogic_vector(0 downto 0);',
    '  function low(x : std_ulogic_vector) return one_t is begin return x(0 downto 0); end function;',
    '  subtype nibble is unsigned(3 downto 0);',
    '  function num(x : std_ulogic_vector) return nibble is begin return unsigned(x); end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a wider target has its vectors of bits resized before the sum', () => {
    expect(adviceFor('W <= A + B + L;')?.headline).toContain('each vector as an `unsigned` of 5 bits, as `resize(unsigned(A), 5)`');
  });

  test("a number too large for a function's 4-bit result gets no Quick Fix", () => {
    expect(adviceFor(ifStatement('A + 1 = num(B) + 16'))?.fix).toBeUndefined();
  });
});

describe('review round 26 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal W : unsigned(4 downto 0);',
    '  signal D : unsigned(7 downto 0);',
    '  subtype wide_t is unsigned(4 downto 0);',
    '  function g(x : wide_t) return std_logic is begin return x(0); end function;',
    "  function parity(x : std_ulogic_vector) return std_logic is begin return x(0); end function;",
    '  function limit(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)); end function;',
    '  subtype flag_t is std_logic;',
    '  function flag(x : std_ulogic_vector) return flag_t is begin return x(0); end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a product beside a bit is not resized', () => {
    expect(adviceFor('D <= A * B + L;')?.headline).toContain('as `unsigned(A)`;');
  });

  test('a sum in a concatenation is not resized', () => {
    expect(adviceFor('W <= (A + L) & M;')?.headline).toContain('as `unsigned(A)`;');
  });

  test("a sum for a wider parameter is resized to the parameter's bits", () => {
    expect(adviceFor('L <= g(A + B + M);')?.headline).toContain('as `resize(unsigned(A), 5)`');
  });

  test.each(['U + (not parity(B))', 'U + (L xor parity(B))'])('a calculated bit of a function, `A + 1 = %s`, gets no Quick Fix', (right) => {
    expect(adviceFor(ifStatement(`A + 1 = ${right}`))?.fix).toBeUndefined();
  });

  test("a number too large beside a function's natural gets no Quick Fix", () => {
    expect(adviceFor(ifStatement('A + 1 = U + limit(B) + 16'))?.fix).toBeUndefined();
  });

  test.each(['flag(B)', 'U + flag(B)'])('a function returning a subtype of std_logic, `A + 1 = %s`, gets no Quick Fix', (right) => {
    expect(adviceFor(ifStatement(`A + 1 = ${right}`))?.fix).toBeUndefined();
  });
});

describe('review round 27 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal N : natural;',
    '  function lim(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)); end function;',
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test.each(['V <= A + B + (not L);', "V <= A + (not B) + '1';"])('the vectors of `%s` are resized for the wider target', (statement) => {
    expect(adviceFor(statement)?.headline).toContain('resize(unsigned(');
  });

  test('a bit converted with std_logic gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = U + std_logic(B(0))'))?.fix).toBeUndefined();
  });

  test("a number too large beside a product of a function's natural gets no Quick Fix", () => {
    expect(adviceFor(ifStatement('A + 1 = U + lim(B) * 2 + 16'))?.fix).toBeUndefined();
  });
});

describe('review round 28 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal W : std_ulogic_vector(4 downto 0);',
    '  signal V : unsigned(4 downto 0);',
    '  signal N : natural;',
    '  subtype word_t is std_ulogic_vector(3 downto 0);',
    '  subtype count_t is natural range 0 to 31;',
    '  function zero_word return std_ulogic_vector is begin return "0000"; end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a wider logic-vector target gets the resize advice', () => {
    expect(adviceFor('W <= A + B + (not L);')?.headline).toContain('resize(unsigned(A), 5)');
  });

  test('a product of numbers in a sum does not stop the resize advice', () => {
    expect(adviceFor('V <= A + 2 * N + L;')?.headline).toContain('resize(unsigned(A), 5)');
  });

  test('a comparison with an unsigned sum of a bit keeps the Quick Fix', () => {
    expect(adviceFor(ifStatement("A + 16 = V + ('0' & L)"))?.fix).toBeDefined();
  });

  test('a conversion to a subtype of a vector of bits gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = word_t(U)'))?.fix).toBeUndefined();
  });

  test('a number too large beside abs of a number gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = U + abs (N - 1) + 16'))?.fix).toBeUndefined();
  });

  test('a function without parameters that returns bits gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = zero_word'))?.fix).toBeUndefined();
  });
});

describe('review round 29 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal S5 : std_ulogic_vector(4 downto 0);',
    '  signal C4 : std_logic_vector(3 downto 0);',
    '  signal N : integer;',
    '  subtype flag_t is std_logic;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a narrower target keeps the conversion advice that the bits differ', () => {
    expect(adviceFor('C4 <= S5 + L;')?.headline).toContain('has 4');
  });

  test('an integer calculation beside a bit is not taken for a vector', () => {
    expect(adviceFor('N <= 2 * N + L;')?.headline ?? '').not.toContain('vector of bits and a bit');
  });

  test.each(['N <= A + L;', 'N <= A + L + 16;'])('`%s` is advised to calculate with numbers', (statement) => {
    expect(adviceFor(statement)?.headline).toContain("write each bit as a number, as `to_integer(unsigned'(0 => L))`, and each vector as one, as `to_integer(unsigned(A))`");
  });

  test('a conversion to a subtype of std_logic gets no Quick Fix', () => {
    expect(adviceFor(ifStatement('A + 1 = U + flag_t(L)'))?.fix).toBeUndefined();
  });

  test("a written '1' is advised as the number 1", () => {
    expect(adviceFor("S5 <= A + '1';")?.headline).toContain('write it as the number `1`');
  });
});

describe('review round 30 of § 1.15', () => {
  const declared = [
    '  signal S5 : std_ulogic_vector(4 downto 0);',
    '  signal D : std_ulogic_vector(7 downto 0);',
    '  signal C4 : std_logic_vector(3 downto 0);',
    '  signal N : integer;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test.each(['S5 <= A + D + L;', 'S5 <= D + A + L;'])('`%s`, a vector wider than the target, is not resized', (statement) => {
    expect(adviceFor(statement)?.headline ?? '').not.toContain('resize(');
  });

  test('a concatenation of bits for an integer is qualified as unsigned', () => {
    expect(adviceFor('N <= (SW(1) & SW(0)) + SW(2);')?.headline).toContain("`to_integer(unsigned'(SW(1) & SW(0)))`");
  });

  test("`S5 <= A + L + '1'` advises `A` resized and `'1'` as the number 1", () => {
    const headline = adviceFor("S5 <= A + L + '1';")?.headline ?? '';
    expect([headline.includes('`resize(unsigned(A), 5)`'), headline.includes("Write `'1'` as the number `1`.")]).toEqual([true, true]);
  });

  test.each([["N <= A + L + '1';", "as `to_integer(unsigned'(0 => L))`"]])("`%s` advises the bit %s and `'1'` as the number 1", (statement, advised) => {
    const headline = adviceFor(statement)?.headline ?? '';
    expect([headline.includes(advised), headline.includes("Write `'1'` as the number `1`.")]).toEqual([true, true]);
  });

  test('a calculated bit is not taken for a vector', () => {
    expect(adviceFor('C4 <= (not L) + 1;')?.headline ?? '').not.toContain('vector of bits and a bit');
  });

  test('a sum in a concatenation for an integer is not calculated with numbers', () => {
    expect(adviceFor('N <= (A + L) & M;')?.headline ?? '').not.toContain('calculate with numbers');
  });
});

describe('review round 31 of § 1.15', () => {
  const declared = [
    '  signal S5 : std_ulogic_vector(4 downto 0);',
    '  signal C5 : std_ulogic_vector(4 downto 0);',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal N : integer;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a vector as wide as the target leaves the narrower one resized', () => {
    expect(adviceFor('S5 <= A + L + C5;')?.headline).toContain('resize(unsigned(A), 5)');
  });

  test('the integer advice is on every bit of the calculation', () => {
    expect(adviceFor('N <= A + L + M;')?.headline).toContain('write each bit as a number');
  });

  test('a concatenation of two kinds of vectors for an integer has each converted', () => {
    expect(adviceFor('N <= (A & C) + L;')?.headline).toContain('`to_integer(unsigned(A) & unsigned(C))`');
  });
});

describe('review round 32 of § 1.15', () => {
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal W5 : std_ulogic_vector(4 downto 0);',
    '  signal U8 : unsigned(7 downto 0);',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal N : integer;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('no vector of bits narrower than the target: the advice names `resize` alone', () => {
    expect(adviceFor('V <= U + L + W5;')?.headline).toContain('of 5 bits, with `resize`');
  });

  test('a concatenation of two kinds of vectors has each converted', () => {
    expect(adviceFor('U8 <= (A & C) + L;')?.headline).toContain('`unsigned(A) & unsigned(C)`');
  });

  test('a conversion after `not` keeps a space', () => {
    expect(adviceFor('N <= (not(A) & C) + L;')?.headline).toContain('`to_integer(not unsigned(A) & unsigned(C))`');
  });

  test('a concatenation of two kinds of vectors under `not` has each converted', () => {
    expect(adviceFor('N <= (not (A & C)) + L;')?.headline).toContain('`to_integer(not (unsigned(A) & unsigned(C)))`');
  });
});

describe('review round 33 of § 1.15', () => {
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal D12 : std_ulogic_vector(11 downto 0);',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test.each(['V <= (A xor C) + L;', 'V <= ((A + 1) and B) + L;', 'V <= (not (A + L)) + M;'])('`%s`, an operand calculated in itself, is the student\'s to widen', (statement) => {
    expect(adviceFor(statement)?.headline).toContain('each vector as an `unsigned` of 5 bits');
  });

  test.each(['D12 <= (A + 1) & not (B & C);', 'D12 <= (A + 1) & ((B & C) and "11110000");'])('`%s`, a concatenation under `not` or `and` beside the calculation, gets no Quick Fix', (statement) => {
    expect(adviceFor(statement)?.fix).toBeUndefined();
  });
});

describe('review round 34 of § 1.15', () => {
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal N : integer;',
    '  signal D12 : std_ulogic_vector(11 downto 0);',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a logical operation of two kinds of vectors for an integer has each converted', () => {
    expect(adviceFor('N <= (A xor C) + L;')?.headline).toContain('`to_integer(unsigned(A) xor unsigned(C))`');
  });
});

describe('review round 36 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal N : natural;',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal D : std_logic_vector(7 downto 0);',
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
    '  function count(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)); end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a sum with a bit compared with a number is calculated with numbers', () => {
    expect(adviceFor(ifStatement('A + L + 16 = 20'))?.headline).toContain('calculate with numbers');
  });
});

describe('review round 37 of § 1.15', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal C : std_logic_vector(3 downto 0);',
    '  signal D : std_logic_vector(7 downto 0);',
    '  signal R12 : std_logic_vector(11 downto 0);',
    '  function val(x : std_ulogic_vector) return unsigned is begin return unsigned(x); end function;',
    '  function count(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)); end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('a sum with a bit compared with an unsigned, a number cut, is calculated with numbers', () => {
    expect(adviceFor(ifStatement('A + L + 16 = V'))?.headline).toContain('calculate with numbers');
  });
});

describe('review round 38 of § 1.15', () => {
  const declared = [
    '  signal V : unsigned(4 downto 0);',
    '  signal X : std_ulogic_vector(1 downto 0);',
    '  signal Y : std_logic_vector(1 downto 0);',
    '  signal D : std_logic_vector(7 downto 0);',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test('the wider-sum fallback is on each bit', () => {
    expect(adviceFor('V <= (A xor B) + L + M;')?.headline).toContain('write each bit in the calculation as a vector');
  });

  test("the wider-sum fallback notes a written '1'", () => {
    expect(adviceFor("V <= (A xor B) + L + '1';")?.headline).toContain("Write `'1'` as the number `1`.");
  });

  test('a shift of a vector of bits beside the calculation gets no Quick Fix', () => {
    expect(adviceFor('D <= (A + 1) & ((X & Y) srl 1);')?.fix).toBeUndefined();
  });
});

describe('§ 1.15: a call that the advice cannot type', () => {
  const ifStatement = (condition: string) => `process (all) begin if ${condition} then LEDR(0) <= L; end if; end process;`;
  const declared = [
    '  signal N : natural;',
    '  function limit(x : std_ulogic_vector) return natural is begin return to_integer(unsigned(x)); end function;',
    "  function twice(x : std_ulogic_vector) return std_ulogic_vector is begin return x(2 downto 0) & '0'; end function;",
    '  function ready(x : std_ulogic_vector) return boolean is begin return x(0) = \'1\'; end function;',
  ];
  const adviceFor = (statement: string) => adviceOn({ statement, operator: '+', declared });

  test.each([ifStatement('A + 16 < limit(B)'), 'U <= twice(B) + L;', ifStatement('A + 1 = std_logic_vector(N)'), ifStatement('A + 1 = U + std_logic(B(0))')])('`%s` gets no advice that guesses what the call gives', (statement) => {
    expect(adviceFor(statement)?.headline).toBeUndefined();
  });

  test('a call in another condition leaves the advice', () => {
    expect(adviceFor(ifStatement('ready(B) and A + 1 = C'))?.fix).toBeDefined();
  });
});

describe('review round 40 of § 1.15', () => {
  test.each([
    ['C <= A + "00__01";', '"00__01"'],
    ['C <= A + "_0001";', '"_0001"'],
    ['C <= A + "0001_";', '"0001_"'],
  ])('`%s`, an underscore no bit string may have, is advised to be left out, not given a B', (statement, written) => {
    expect(adviceOn({ statement, operator: '+' })?.headline).toContain(`\`${written}\` has an \`_\` where no bit string may have one`);
  });
});
