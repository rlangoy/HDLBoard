// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A calculation with vectors of bits: `use ieee.numeric_std_unsigned.all;` as the
 * advice and the Quick Fix, from GHDL's measured text to the fixed file. Every
 * Quick Fix here compiles and runs with GHDL 6.0.0 (docs/editor_diagnostics_range_and_type_advice.md § 1.14).
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, type Advice } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { quickFixTitle } from './diagnosticText';
import { quickFixEdit } from './quickFixEdit';
import { applyTextEdit } from './textLines';

const PACKAGE = 'use ieee.numeric_std_unsigned.all;';
const SUGGESTS_PACKAGE = `add \`${PACKAGE}\``;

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

  test('the concatenations are calculated with the package', () => {
    expect(adviceIn(CARRY_KEPT, carry)?.headline).toBe(
      "`A` and `B` are of type `std_ulogic_vector`, so `+` needs a package — add `use ieee.numeric_std_unsigned.all;` at the top of the file, and `+` calculates with their bits as unsigned numbers.",
    );
  });

  test('the Quick Fix puts the clause under the last one in use, not under the comments', () => {
    expect(fixedFile(CARRY_KEPT, adviceIn(CARRY_KEPT, carry), carry.line)?.split('\n')[2]).toBe(PACKAGE);
  });

  test('beside numeric_std, the message says why it is not enough and how to write it with numeric_std alone', () => {
    expect(adviceIn(WITH_NUMERIC_STD, numericStd)?.headline).toBe(
      "`A` and `B` are of type `std_ulogic_vector`, so `+` needs a package — add `use ieee.numeric_std_unsigned.all;` at the top of the file, and `+` calculates with their bits as unsigned numbers. `numeric_std` calculates only with `unsigned` and `signed`: to use only it, convert instead, `std_logic_vector(unsigned(A)  + unsigned(B))`.",
    );
  });

  test('beside numeric_std, the clause goes under it', () => {
    expect(fixedFile(WITH_NUMERIC_STD, adviceIn(WITH_NUMERIC_STD, numericStd), numericStd.line)?.split('\n')[3]).toBe(PACKAGE);
  });

  test('the Quick Fix says what it adds', () => {
    const fix = adviceIn(WITH_NUMERIC_STD, numericStd)?.fix;
    expect(fix && quickFixTitle(fix)).toBe(`Add \`${PACKAGE}\``);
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

const suggestsPackage = (advice: Advice | undefined) => advice?.headline?.includes(SUGGESTS_PACKAGE) === true && advice.fix?.kind === 'addUseClause';

describe('the package is the advice and the Quick Fix', () => {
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
    expect(suggestsPackage(adviceOn({ statement, operator }))).toBe(true);
  });

  test.each([
    ['+', 'process (all) begin if A + 1 = B then LEDR(0) <= L; end if; end process;'],
    ['+', 'process (all) begin if A + B > 5 then LEDR(0) <= L; end if; end process;'],
    ['+', "LEDR(0) <= '1' when A + B = \"0000\" else '0';"],
    ['+', 'process (all) begin if A + B + 1 /= C then LEDR(0) <= L; end if; end process;'],
    ['+', "process (all) begin if (A + 1 = B) and L = '1' then LEDR(0) <= L; end if; end process;"],
  ])('compared in a condition: `%s` in `%s`', (operator, statement) => {
    expect(suggestsPackage(adviceOn({ statement, operator }))).toBe(true);
  });

  test('beside numeric_bit_unsigned, whose operators are for bit_vector', () => {
    expect(suggestsPackage(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', uses: ['use ieee.numeric_bit_unsigned.all;'] }))).toBe(true);
  });
});

describe('what the message says', () => {
  test('one vector', () => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + 1;', operator: '+', uses: [] })?.headline).toContain('`A` is of type `std_ulogic_vector`');
  });

  test('vectors of two types', () => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= C + A;', operator: '+' })?.headline).toContain('`C` and `A` are vectors of bits');
  });

  test('no word on numeric_std when the file does not use it', () => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', uses: [] })?.headline).not.toContain('`numeric_std`');
  });

  test('in a condition, numeric_std is named without a conversion', () => {
    const statement = 'process (all) begin if A + 1 = B then LEDR(0) <= L; end if; end process;';
    expect(adviceOn({ statement, operator: '+' })?.headline).toMatch(/calculates only with `unsigned` and `signed`\.$/);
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

  test('without a conversion, the package is named with the bits', () => {
    expect(adviceOn(unconvertible)?.headline).toContain('The result has 5 bits, but `LEDR` has 10.');
  });

  test('without a conversion, no Quick Fix: the run would stop on the bits', () => {
    expect(adviceOn(unconvertible)?.fix).toBeUndefined();
  });
});

describe('the package is not the advice', () => {
  test.each([
    ['an unsigned beside the vector', '+', 'LEDR(3 downto 0) <= A + U;'],
    ['an unsigned target', '+', 'U <= A + B;'],
    ['an integer target', '+', 'N <= A + B;'],
    ['an integer that may be below 0', '+', 'LEDR(3 downto 0) <= A + N;'],
    ['a single bit, which only + and - take', '*', 'LEDR(3 downto 0) <= A * L;'],
    ['a comparison with a single bit', '+', 'process (all) begin if A + 1 = L then LEDR(0) <= L; end if; end process;'],
    ['a calculation inside a cast', '+', 'LEDR(3 downto 0) <= std_logic_vector(A + B);'],
  ])('%s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test.each([
    ['use ieee.std_logic_arith.all;'],
    ['use ieee.std_logic_unsigned.all;'],
    ['use ieee.std_logic_signed.all;'],
    ['use ieee.numeric_std_unsigned.all;'],
    ['use IEEE.Numeric_Std_Unsigned.ALL;'],
  ])('beside `%s`', (use) => {
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', uses: [use] })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test("the student's own `+`", () => {
    const declared = ['  function "+" (l, r : std_ulogic_vector) return integer;'];
    expect(adviceOn({ statement: 'LEDR(3 downto 0) <= A + B;', operator: '+', declared })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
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
  ])('no package: %s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test.each([
    ['a wider product inside a remainder', '*', 'C <= (A * B) mod B;'],
    ['a number in parentheses', '+', 'C <= A + (1);'],
    ['the largest number that fits', '+', 'C <= A + 15;'],
    ['a hexadecimal bit string', '+', 'C <= A + x"F";'],
  ])('the package: %s', (_, operator, statement) => {
    expect(suggestsPackage(adviceOn({ statement, operator }))).toBe(true);
  });

  test('a clause for one part of numeric_std shows no conversion with it', () => {
    expect(adviceOn({ statement: 'C <= A + B;', operator: '+', uses: ['use ieee.numeric_std.signed;'] })?.headline).not.toContain('convert instead');
  });

  test('a concatenation of single bits is named as a whole', () => {
    expect(adviceOn({ statement: 'C <= (L & M & L & M) + 1;', operator: '+' })?.headline).toMatch(/^`L & M & L & M` is a vector of bits,/);
  });

  test('a concatenation of single bits gets no conversion, which would be ambiguous', () => {
    expect(adviceOn({ statement: 'C <= (L & M & L & M) + 1;', operator: '+' })?.headline).not.toContain('convert instead');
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

  test('an operator of the student\'s own later in the calculation: no package', () => {
    expect(adviceOn({ statement: 'C <= (C + C) - C;', operator: '+', declared: [MINUS_OF_THEIR_OWN] })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test.each([
    ['a lower-case letter, which std_ulogic has not', 'C <= C + "000x";'],
    ['a character inside a concatenation that is no std_logic', "C <= C + ('2' & C(2 downto 0));"],
    ['an empty vector, whose sum is empty', 'C <= C + "";'],
  ])('no package: %s', (_, statement) => {
    expect(adviceOn({ statement, operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test.each([
    ['numeric_bit, whose `unsigned` is visible too', ['use ieee.numeric_std.all;', 'use ieee.numeric_bit.all;'], []],
    ['a signal of the student\'s own named `unsigned`', ['use ieee.numeric_std.all;'], ['  signal unsigned : integer;']],
  ])('no conversion with %s', (_, uses, declared) => {
    expect(adviceOn({ statement: 'C <= C + C;', operator: '+', uses, declared })?.headline).not.toContain('convert instead');
  });
});

describe('review round 3', () => {
  test.each([
    ['a division by a written 0', '/', 'C <= C / 0;'],
    ['a remainder of a written zero vector', 'mod', 'C <= C mod "0000";'],
    ['a division by a hexadecimal 0', '/', 'C <= C / x"0";'],
  ])('no package: %s, which stops the run', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test.each([
    ['single bits before a slice', "C <= ('0' & '0' & C(1 downto 0)) + C;"],
    ['a VHDL-2008 bit string with X and Z', 'C <= C + B"01XZ";'],
  ])('the package: %s', (_, statement) => {
    expect(suggestsPackage(adviceOn({ statement, operator: '+' }))).toBe(true);
  });

  test('an element of an array of vectors is not named by the array\'s type', () => {
    const declared = ['  type ram is array (0 to 3) of std_logic_vector(3 downto 0);', '  signal mem : ram;'];
    expect(adviceOn({ statement: 'C <= mem(0) + mem(1);', operator: '+', declared })?.headline).toMatch(/^`mem\(0\)` and `mem\(1\)` are vectors of bits,/);
  });

  test('no conversion when std_logic_1164 is used only for std_ulogic_vector', () => {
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
    expect(adviceIn(lines.join('\n'), { line: 9, column: 8, operator: '+' })?.headline).not.toContain('convert instead');
  });
});

describe('review round 4', () => {
  test('a single bit in a `/` around a concatenation: no package', () => {
    expect(adviceOn({ statement: "S5 <= ('0' & (A + B)) / L;", operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test('a calculation around a concatenation of a sum: the package', () => {
    expect(suggestsPackage(adviceOn({ statement: "S5 <= ('0' & (A + B)) + 1;", operator: '+' }))).toBe(true);
  });
});

describe('review round 5', () => {
  test.each([
    ['a number longer than the vector, left of `mod`', 'mod', 'C <= 100 mod C;'],
    ['a number longer than the vector, right of `/`', '/', 'C <= C / 100;'],
    ['a number longer than the vector, right of `rem`', 'rem', 'C <= C rem 17;'],
    ['single switches after bits as written', '+', "C <= ('0' & '0' & SW(1) & SW(0)) + 1;"],
  ])('the package: %s', (_, operator, statement) => {
    expect(suggestsPackage(adviceOn({ statement, operator }))).toBe(true);
  });

  test.each([
    ['left of `rem`, which stops the run', 'rem', 'C <= 100 rem C;'],
    ['left of `/`, which cuts the quotient', '/', 'C <= 100 / C;'],
  ])('no package: a number longer than the vector %s', (_, operator, statement) => {
    expect(adviceOn({ statement, operator })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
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

  test('a division by a concatenation of zeros: no package', () => {
    expect(adviceOn({ statement: 'C <= C / ("00" & "00");', operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });
});

describe('review round 7', () => {
  test('a division by zeros in parentheses inside a concatenation: no package', () => {
    expect(adviceOn({ statement: `C <= C / ("00" & ('0' & '0'));`, operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });

  test('a number larger than a natural: no package', () => {
    expect(adviceOn({ statement: 'C <= C + 4294967295;', operator: '+' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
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
  test('a logical operation that names no vector is named as a whole', () => {
    expect(adviceOn({ statement: 'C <= (L and "0010") + 1;', operator: '+' })?.headline).toMatch(/^`L and "0010"` is a vector of bits,/);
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
    expect(suggestsPackage(adviceOn({ statement: "S5 <= '0' & (A + B);", operator: '+' }))).toBe(true);
  });
});

describe('review round 12', () => {
  test('no conversion when the cast would be around a concatenation', () => {
    expect(adviceOn({ statement: 'D <= (C + C) & C;', operator: '+' })?.headline).not.toContain('convert instead');
  });

  test('a concatenation around a calculation keeps the Quick Fix', () => {
    expect(suggestsPackage(adviceOn({ statement: 'D <= (C + C) & C;', operator: '+' }))).toBe(true);
  });
});

describe('review round 13', () => {
  test('a shift by a constant: the package', () => {
    const declared = ['  constant SHIFT : natural := 1;'];
    expect(suggestsPackage(adviceOn({ statement: 'C <= C + (C srl SHIFT);', operator: '+', declared }))).toBe(true);
  });

  test('a division by weak zeros, which numeric_std reads as 0: no package', () => {
    expect(adviceOn({ statement: 'C <= C / "000L";', operator: '/' })?.headline ?? '').not.toContain(SUGGESTS_PACKAGE);
  });
});

describe('review round 14', () => {
  test('a calculated shift count: the package', () => {
    const declared = ['  constant SHIFT : natural := 2;'];
    expect(suggestsPackage(adviceOn({ statement: 'C <= C + (C srl (SHIFT - 1));', operator: '+', declared }))).toBe(true);
  });
});
