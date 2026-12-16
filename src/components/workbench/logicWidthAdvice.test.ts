// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Vectors and single bits mixed in logical operators, from GHDL 6.0.0's measured
 * message and column to what the student reads (logicWidthAdvice.ts). Each example
 * the advice shows compiles with GHDL 6.0.0
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.13).
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';

const HEADER = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  '',
  'entity oppagve1 is',
  '    port (',
  '        SW       : in  std_logic_vector(9 downto 0);',
  '        KEY      : in  std_logic_vector(3 downto 0);',
  '        LEDR     : out std_logic_vector(9 downto 0)',
  '    );',
  'end entity;',
  '',
  'architecture rtl of oppagve1 is',
  '  signal bv : bit_vector(9 downto 0);',
  '  signal wide : std_logic_vector(100000 downto 0);',
  '  -- WIDTH is not declared: the range of g is not known.',
  '  signal g : std_logic_vector(WIDTH - 1 downto 0);',
  '  signal z : std_logic_vector(0 downto 1);',
  '  signal up : std_logic_vector(0 to 7);',
  'begin',
];
const NO_OPERATOR = (operator: string) => `no function declarations for operator "${operator}"`;
const NOT_A_CONDITION = 'cannot convert expression to boolean (no "??" found)';

/** A statement, the text GHDL's column is on (its first use), and GHDL's message. */
interface Case {
  readonly statement: string;
  readonly caretOn: string;
  readonly message: string;
  /** Declarations of the architecture besides HEADER's. */
  readonly declarations?: readonly string[];
}

/** The advice on the error, and the text it underlines. */
function adviceOn({ statement, caretOn, message, declarations = [] }: Case) {
  const lines = [...HEADER.slice(0, -1), ...declarations, 'begin', statement];
  const content = [...lines, 'end architecture;'].join('\n');
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'oppagve1.vhd', content }] };
  const column = statement.indexOf(caretOn) + 1;
  const parsed = parseDiagnostics(`oppagve1.vhd:${lines.length}:${column}:error: ${message}`);
  const [{ advice }] = adviseDiagnostics(locateDiagnostics(parsed, snapshot, snapshot.files), snapshot);
  return { advice, underlined: advice?.span && statement.slice(advice.span.start, advice.span.end) };
}

/** GHDL's column is on `operator`, or on the text `caretOn` when it is used before. */
function operatorCase(statement: string, operator: string, caretOn = operator): Case {
  return { statement, caretOn, message: NO_OPERATOR(operator.toLowerCase()) };
}

describe("the student's program: a vector in a value for one LED", () => {
  const nested = operatorCase('  LEDR(0) <= NOT ( SW and SW(1) and SW(0) );', 'NOT');
  const inverted = operatorCase('  LEDR(0) <=  NOT SW;', 'NOT');

  test('the message says why the value is a vector, and shows it with one bit', () => {
    expect(adviceOn(nested).advice?.headline).toBe(
      '`SW` is a vector, so `NOT ( SW and SW(1) and SW(0) )` is one too, but `LEDR(0)` is a single bit — pick one bit of `SW`, for example `NOT ( SW(2) and SW(1) and SW(0) )`.',
    );
  });

  test('the vector is underlined, not the operator', () => {
    expect(adviceOn(nested).underlined).toBe('SW');
  });

  test('a value of vectors only may be meant for all of the LEDs', () => {
    expect(adviceOn(inverted).advice?.headline).toBe(
      '`SW` is a vector, so `NOT SW` is one too, but `LEDR(0)` is a single bit — pick one bit of `SW`, for example `NOT SW(0)`, or give all of `LEDR` the value: `LEDR <= NOT SW;`.',
    );
  });

  test('there is no Quick Fix: which bit is meant, only the student knows', () => {
    expect(adviceOn(inverted).advice?.fix).toBeUndefined();
  });
});

describe('the example shows one bit of each vector', () => {
  test.each([
    { name: 'a vector and one of its bits', statement: '  LEDR(0) <= SW and SW(1);', operator: 'and', example: '`SW(0) and SW(1)`.' },
    { name: 'a slice', statement: '  LEDR(0) <= SW(0) xor SW(3 downto 0);', operator: 'xor', example: '`SW(0) xor SW(1)`.' },
    { name: 'a slice at the end of a chain', statement: '  LEDR(0) <= SW(0) and SW(1) and SW(2 downto 1);', operator: 'and', caretOn: 'and SW(2', example: '`SW(0) and SW(1) and SW(2)`.' },
    { name: 'a slice of one bit is still a vector', statement: '  LEDR(0) <= not (SW(0 downto 0));', operator: 'not', example: '`not (SW(0))`.' },
    { name: 'two vectors', statement: '  LEDR(0) <= SW or KEY;', operator: 'or', example: '`SW(0) or KEY(0)`.' },
    { name: 'the same vector twice', statement: '  LEDR(3) <= SW xor SW;', operator: 'xor', example: '`SW(1) xor SW(0)`' },
    { name: 'in a conditional assignment', statement: "  LEDR(0) <= SW and SW(1) when KEY(0) = '1' else '0';", operator: 'and', example: '`SW(0) and SW(1)`.' },
  ])('$name', ({ statement, operator, caretOn, example }: { statement: string; operator: string; caretOn?: string; example: string }) => {
    expect(adviceOn(operatorCase(statement, operator, caretOn)).advice?.headline).toContain(`for example ${example}`);
  });

  test('a variable', () => {
    const statement = '  process(SW) variable v : std_logic; begin v := not SW; LEDR(0) <= v; end process;';
    expect(adviceOn(operatorCase(statement, 'not')).advice?.headline).toContain('`v` is a single bit — pick one bit of `SW`, for example `not SW(0)`.');
  });

  test('two vectors are both named, and all of the value is underlined', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= SW or KEY;', 'or')).underlined).toBe('SW or KEY');
  });

  test('a value with a single bit in it is not offered to all of the LEDs', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= SW and SW(1);', 'and')).advice?.headline).not.toContain('give all of');
  });
});

describe('a single bit where a vector is needed', () => {
  test('one bit of the target, or every bit, gets the value', () => {
    expect(adviceOn(operatorCase('  LEDR <= not SW(0);', 'not')).advice?.headline).toBe(
      '`not SW(0)` is a single bit, but `LEDR` is a vector — assign it to one bit, `LEDR(0) <= not SW(0);`, or to every bit, `LEDR <= (others => not SW(0));`.',
    );
  });

  test('a slice as the target', () => {
    const advice = adviceOn(operatorCase('  LEDR(3 downto 2) <= SW(0) and SW(1);', 'and')).advice;
    expect(advice?.headline).toContain('`LEDR(2) <= SW(0) and SW(1);`');
  });
});

describe('a vector of logical operators as a condition', () => {
  test('in an if: compare it, or test one bit', () => {
    const statement = "  process(SW) begin if SW and KEY(0) then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn({ statement, caretOn: 'and', message: NOT_A_CONDITION }).advice?.headline).toBe(
      '`SW and KEY(0)` is a `std_logic_vector`, not a condition — compare it, for example `if (SW and KEY(0)) /= "0000000000" then`, or test one bit: `if (SW(0) and KEY(0)) = \'1\' then`.',
    );
  });

  test('after when, the example is written with when', () => {
    const statement = "  LEDR(0) <= '1' when SW and KEY(0) else '0';";
    const advice = adviceOn({ statement, caretOn: 'and', message: NOT_A_CONDITION }).advice;
    expect(advice?.headline).toContain("or test one bit: `when (SW(0) and KEY(0)) = '1'`.");
  });

  test('the condition the caret is in, of two on the line', () => {
    const statement = "  process(SW) begin if KEY(0) = '1' then null; elsif not SW then LEDR(0) <= '1'; end if; end process;";
    const caretOn = 'not SW';
    expect(adviceOn({ statement, caretOn, message: NOT_A_CONDITION }).underlined).toBe('not SW');
  });
});

describe('no advice of this kind', () => {
  test('a bit_vector with a std_logic: their bits are of two types', () => {
    const advice = adviceOn(operatorCase('  LEDR(0) <= bv and SW(0);', 'and')).advice;
    expect(advice?.headline ?? '').not.toContain('pick one bit');
  });
});

describe("advice that was wrong in the first review (Codex)", () => {
  test("GHDL's caret inside an operand keeps the advice on that operand", () => {
    const advice = adviceOn(operatorCase('  LEDR <= SW(SW + 1);', '+')).advice;
    expect(advice?.headline).toContain('`to_integer(unsigned(SW)) + 1`');
  });

  test('a vector of 100 001 bits is not counted through', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= not wide;', 'not')).advice?.headline).toContain('for example `not wide(0)`');
  });

  test('a character literal that is no bit gets no advice of this kind', () => {
    expect(adviceOn(operatorCase("  LEDR(0) <= SW and '2';", 'and')).advice?.headline ?? '').not.toContain('pick one bit');
  });

  test('a character literal next to a vector takes its bits', () => {
    expect(adviceOn(operatorCase("  LEDR(0) <= SW and '1';", 'and')).advice?.headline).toContain("for example `SW(0) and '1'`");
  });

  test.each([
    { name: 'after when', statement: "  LEDR(0) <= not SW when KEY(0) = '1' else '0';" },
    { name: 'in a selected assignment', statement: "  with KEY(0) select LEDR(0) <= not SW when '1', '0' when others;" },
  ])('a value $name is not offered as a statement of its own', ({ statement }) => {
    expect(adviceOn(operatorCase(statement, 'not')).advice?.headline).not.toContain('give all of');
  });

  test('a single bit after when only gets its value for every bit', () => {
    expect(adviceOn(operatorCase("  LEDR <= not SW(0) when KEY(0) = '1' else SW;", 'not')).advice?.headline).toBe(
      '`not SW(0)` is a single bit, but `LEDR` is a vector — to give every bit the value, write `(others => not SW(0))`.',
    );
  });

  test.each([
    { name: 'with no bits', statement: '  LEDR(0) <= not SW(1 downto 2);' },
    { name: 'outside its vector', statement: '  LEDR(0) <= not SW(42 downto 40);' },
  ])('a slice $name gets no example bit', ({ statement }) => {
    expect(adviceOn(operatorCase(statement, 'not')).advice?.headline ?? '').not.toContain('for example');
  });

  test("an operator of the student's own is left to its declaration", () => {
    const declarations = ['  function "xnor"(a, b : std_logic_vector) return std_logic is begin return a(0); end function;'];
    const advice = adviceOn({ ...operatorCase('  LEDR(0) <= SW xnor SW;', 'xnor'), declarations }).advice;
    expect(advice?.headline ?? '').not.toContain('pick one bit');
  });

  test("a vector of unknown range is shown with its 'low bit", () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= not g;', 'not')).advice?.headline).toContain("for example `not g(g'low)`");
  });
});

describe('conditions the first review found', () => {
  const conditionCase = (statement: string, caretOn: string): Case => ({ statement, caretOn, message: NOT_A_CONDITION });

  test('right after if, in parentheses', () => {
    const statement = "  process(all) begin if(not SW) then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn(conditionCase(statement, 'not')).underlined).toBe('not SW');
  });

  test("after a case choice's when", () => {
    const statement = "  process(all) begin case KEY is when \"0001\" => if not SW then LEDR(0) <= '1'; end if; when others => null; end case; end process;";
    expect(adviceOn(conditionCase(statement, 'not')).advice?.headline).toContain("`if (not SW(0)) = '1' then`");
  });

  test('vectors of two lengths: only one bit is tested', () => {
    const statement = "  process(all) begin if SW and KEY then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn(conditionCase(statement, 'and')).advice?.headline).toBe(
      "`SW and KEY` is a `std_logic_vector`, not a condition — test one bit, for example `if (SW(0) and KEY(0)) = '1' then`.",
    );
  });

  test("a vector of many bits is compared with (x'range => '0')", () => {
    const statement = "  process(all) begin if wide then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn(conditionCase(statement, 'wide')).advice?.headline).toContain("`if wide /= (wide'range => '0') then`");
  });
});

describe('advice that was wrong in the second review (Codex)', () => {
  const conditionCase = (statement: string, caretOn: string): Case => ({ statement, caretOn, message: NOT_A_CONDITION });

  test('a condition in capitals', () => {
    const statement = "  process(all) begin IF NOT SW THEN LEDR(0) <= '1'; END IF; end process;";
    expect(adviceOn(conditionCase(statement, 'NOT')).underlined).toBe('NOT SW');
  });

  test('an assert, up to its report', () => {
    const statement = '  process(all) begin assert not SW report "switches"; wait; end process;';
    expect(adviceOn(conditionCase(statement, 'not')).advice?.headline).toContain("`assert (not SW(0)) = '1'`");
  });

  test('a width below 0, in code that does not compile, does not stop the advice', () => {
    const statement = "  process(all) begin if not resize(unsigned(SW), -1) then LEDR(0) <= '1'; end if; end process;";
    expect(() => adviceOn(conditionCase(statement, 'not'))).not.toThrow();
  });

  test("a lower-case 'x' is no std_logic", () => {
    expect(adviceOn(operatorCase("  LEDR(0) <= SW and 'x';", 'and')).advice?.headline ?? '').not.toContain('pick one bit');
  });

  test('a slice outside its vector is not offered for all of the LEDs', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= not SW(12 downto 3);', 'not')).advice?.headline).not.toContain('give all of');
  });

  test('a slice with negative indexes gets no example bit', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= not g(-1 downto -3);', 'not')).advice?.headline).not.toContain('for example');
  });

  test('a vector with no bits as a condition gets no bit to test', () => {
    const statement = "  process(all) begin if z then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn(conditionCase(statement, 'z')).advice?.headline ?? '').not.toContain('z(1)');
  });

  test('a vector in to direction: its lowest index', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= not up;', 'not')).advice?.headline).toContain('for example `not up(0)`');
  });
});

describe('advice that was wrong in the third review (Codex)', () => {
  test('a slice written without a space before its parenthesis is still a vector', () => {
    expect(adviceOn(operatorCase('  LEDR(0) <= SW and SW(3 downto(0));', 'and')).advice?.headline).toContain('`SW(3 downto(0))` are vectors');
  });

  test('a slice with one end below 0 is not offered for all of the LEDs', () => {
    const statement = '  LEDR(0) <= SW and SW(KEY_COUNT downto -1);';
    expect(adviceOn(operatorCase(statement, 'and')).advice?.headline ?? '').not.toContain('give all of');
  });

  test.each([
    { name: 'a slice of it', statement: '  LEDR(0) <= not z(1 downto 0);' },
    { name: 'all of it', statement: '  LEDR(0) <= not z;' },
  ])('a vector with no bits, $name, has no bit to pick', ({ statement }) => {
    expect(adviceOn(operatorCase(statement, 'not')).advice?.headline ?? '').not.toContain('pick one bit');
  });
});

describe('advice that was wrong in the fourth review (Codex)', () => {
  test.each([
    { name: 'a boolean', declarations: ['  signal flag : boolean;', '  signal b : std_logic;'], statement: '  b <= flag = true;', written: "`b <= '1' when flag = true else '0';`" },
    { name: 'a type of the student\'s own', declarations: ['  type state_t is (idle, busy);', '  signal state : state_t;', '  signal b : std_logic;'], statement: '  b <= state = idle;', written: "`b <= '1' when state = idle else '0';`" },
  ])('a comparison of $name for a single bit keeps its advice', ({ declarations, statement, written }) => {
    const comparison = statement.slice(statement.lastIndexOf(' = ') + 1);
    expect(adviceOn({ ...operatorCase(statement, '=', comparison), declarations }).advice?.headline).toContain(written);
  });

  test.each([
    { name: 'a slice of unknown width', statement: '  LEDR(0) <= SW and KEY(KEY_HIGH downto 0);' },
    { name: 'a slice written without a space', statement: '  LEDR(0) <= SW and SW(3 downto(0));' },
  ])('vectors of other widths, one of them $name, are not offered for all of the LEDs', ({ statement }) => {
    expect(adviceOn(operatorCase(statement, 'and')).advice?.headline ?? '').not.toContain('give all of');
  });

  test('a slice below the known lowest index of its vector gets no example bit', () => {
    const declarations = ['  signal h : std_logic_vector(H_HIGH downto 4);'];
    const advice = adviceOn({ ...operatorCase('  LEDR(0) <= not h(9 downto 0);', 'not'), declarations }).advice;
    expect(advice?.headline ?? '').not.toContain('for example');
  });
});

describe('advice that was wrong in the fifth review (Codex)', () => {
  const inProcess = (statement: string) => `  process(all) begin ${statement} end process;`;

  test('a vector of a thousand million bits does not stop the advice', () => {
    const declarations = ['  signal huge : std_logic_vector(1000000000 downto(0));'];
    const statement = inProcess('if huge = 1 then null; end if;');
    expect(() => adviceOn({ ...operatorCase(statement, '=', '= 1'), declarations })).not.toThrow();
  });

  test('a range with another range in its bound is split at its own downto', () => {
    const declarations = ["  signal h2 : std_logic_vector(SW(9 downto(0))'length downto 4);"];
    const advice = adviceOn({ ...operatorCase('  LEDR(0) <= not h2(3 downto 0);', 'not'), declarations }).advice;
    expect(advice?.headline ?? '').not.toContain('for example');
  });

  test("a comparison the student declared is left to its declaration", () => {
    const declarations = ['  function "="(a : std_logic_vector; x : std_logic) return boolean is begin return true; end function;'];
    const statement = inProcess("if SW = '1' then null; end if;");
    expect(adviceOn({ ...operatorCase(statement, '=', "= '1'"), declarations }).advice?.headline ?? '').not.toContain('compare one bit');
  });

  test('an array of integers as a condition is not compared with bits', () => {
    const declarations = ['  type vals_t is array (0 to 3) of integer;', '  signal vals : vals_t;'];
    const statement = inProcess('assert vals; wait;');
    const advice = adviceOn({ statement, caretOn: 'vals;', message: NOT_A_CONDITION, declarations }).advice;
    expect(advice?.headline ?? '').not.toContain('"0000"');
  });

  test('a calculated bit with a literal that is no bit gets no example', () => {
    const statement = inProcess("if SW = (KEY(0) and 'x') then null; end if;");
    expect(adviceOn(operatorCase(statement, '=', "= (KEY")).advice?.headline ?? '').not.toContain('compare one bit');
  });
});

describe('advice that was wrong in the sixth review (Codex)', () => {
  const inProcess = (statement: string) => `  process(all) begin ${statement} end process;`;

  test('a range with another range in its bound gives its lowest bit by name', () => {
    const declarations = ["  signal h3 : std_logic_vector(SW(9 downto 0)'length to 14);"];
    const statement = inProcess("if h3 then LEDR(0) <= '1'; end if;");
    const advice = adviceOn({ statement, caretOn: 'h3 then', message: NOT_A_CONDITION, declarations }).advice;
    expect(advice?.headline ?? '').not.toContain('h3(SW(9)');
  });

  test("a comparison assigned to a bit, with an operator the student declared for other types, is not rewritten", () => {
    const declarations = ['  function "="(a, b : integer) return boolean is begin return true; end function;', '  signal b : std_logic;'];
    const statement = "  b <= SW = '1';";
    const advice = adviceOn({ ...operatorCase(statement, '=', "= '1'"), declarations }).advice;
    expect(advice?.headline ?? '').not.toContain("when SW = '1'");
  });

  test('a bit is not compared with itself', () => {
    const statement = inProcess('if SW(0 downto 0) = SW(0) then null; end if;');
    expect(adviceOn(operatorCase(statement, '=', '= SW(0)')).advice?.headline ?? '').not.toContain('`SW(0) = SW(0)`');
  });
});

describe('advice that was wrong in the seventh review (Codex)', () => {
  const inProcess = (statement: string) => `  process(all) begin ${statement} end process;`;

  test('a calculated vector compared with one of its bits does not compare that bit with itself', () => {
    const statement = inProcess('if (not SW(0 downto 0)) = SW(0) then null; end if;');
    expect(adviceOn(operatorCase(statement, '=', '= SW(0)')).advice?.headline ?? '').not.toContain('`(not SW(0)) = SW(0)`');
  });

  const longValue = Array.from({ length: 2000 }, () => 'SW').join(' and ');

  test.each([
    { name: 'a condition', statement: inProcess(`assert ${longValue}; wait;`), message: NOT_A_CONDITION },
    { name: 'a comparison', statement: inProcess(`assert (${longValue}) = '1'; wait;`), message: NO_OPERATOR('=') },
    { name: 'an assigned value', statement: `  LEDR(0) <= ${longValue};`, message: NO_OPERATOR('and') },
  ])('$name of 2000 operands does not stop the advice', ({ statement, message }) => {
    const caretOn = message === NO_OPERATOR('=') ? ") = '1'" : 'and';
    expect(() => adviceOn({ statement, caretOn, message })).not.toThrow();
  });

  test('a bit already in a calculated side stays in the example', () => {
    const statement = inProcess("if (SW and KEY(0)) = '1' then null; end if;");
    expect(adviceOn(operatorCase(statement, '=', "= '1'")).advice?.headline).toContain("for example `(SW(0) and KEY(0)) = '1'`");
  });
});

describe('advice that was wrong in the ninth review (Codex)', () => {
  const inProcess = (statement: string) => `  process(all) begin ${statement} end process;`;

  test('a calculated bit is not compared with the same calculation', () => {
    const statement = inProcess('if (SW(0 downto 0) xor SW(0)) = (SW(0) xor SW(0)) then null; end if;');
    const headline = adviceOn(operatorCase(statement, '=', '= (SW(0) xor')).advice?.headline ?? '';
    expect(headline).not.toContain('`(SW(0) xor SW(0)) = (SW(0) xor SW(0))`');
  });

  test("a slice of a vector's range by dimension is a vector, not one bit", () => {
    const advice = adviceOn(operatorCase("  LEDR(0) <= SW and SW(SW'range(1));", 'and')).advice;
    expect(advice?.headline ?? '').not.toContain("SW(0) and SW(SW'range(1))");
  });

  test('an array of two dimensions as a condition gets no example of one index', () => {
    const declarations = ['  type matrix_t is array (0 to 3, 0 to 3) of std_logic;', '  signal m : matrix_t;'];
    const statement = inProcess('assert m; wait;');
    const advice = adviceOn({ statement, caretOn: 'm;', message: NOT_A_CONDITION, declarations }).advice;
    expect(advice?.headline ?? '').not.toContain("m(m'low)");
  });
});

describe('advice that was wrong in the tenth review (Codex)', () => {
  const inProcess = (statement: string) => `  process(all) begin ${statement} end process;`;

  test("a slice of a vector's range by a named dimension is a vector, not one bit", () => {
    const declarations = ['  constant DIM : positive := 1;'];
    const advice = adviceOn({ ...operatorCase("  LEDR(0) <= SW and SW(SW'range(DIM));", 'and'), declarations }).advice;
    expect(advice?.headline ?? '').not.toContain("SW(0) and SW(SW'range(DIM))");
  });

  test.each([
    { name: 'of unknown range', statement: "assert g = g(g'low); wait;", caret: "= g(g'low)", compared: "`g(g'low) = g(g'low)`" },
    { name: 'written another way', statement: 'assert SW = SW((0)); wait;', caret: '= SW((0))', compared: '`SW(0) = SW((0))`' },
  ])('a bit $name is not compared with itself', ({ statement, caret, compared }) => {
    expect(adviceOn(operatorCase(inProcess(statement), '=', caret)).advice?.headline ?? '').not.toContain(compared);
  });
});

describe('advice that was wrong in the eleventh review (Codex)', () => {
  test.each(["SW'range((1))", "SW((0))'range"])('a slice by %s is a vector, not one bit', (range) => {
    const advice = adviceOn(operatorCase(`  LEDR(0) <= SW and SW(${range});`, 'and')).advice;
    expect(advice?.headline ?? '').not.toContain(`SW(0) and SW(${range})`);
  });

  test('a bit of unknown range in parentheses is not compared with itself', () => {
    const statement = "  process(all) begin assert g = g((g'low)); wait; end process;";
    expect(adviceOn(operatorCase(statement, '=', "= g((g'low))")).advice?.headline ?? '').not.toContain("`g(g'low) = g((g'low))`");
  });
});

describe('advice that was wrong in the twelfth review (Codex)', () => {
  test.each(['integer_vector', 'boolean_vector'])('a %s as a condition gets no advice of bits', (type) => {
    const declarations = [`  signal vals : ${type}(1 to 4);`];
    const statement = "  process(all) begin if vals then LEDR(0) <= '1'; end if; end process;";
    expect(adviceOn({ statement, caretOn: 'vals then', message: NOT_A_CONDITION, declarations }).advice?.headline).toBeUndefined();
  });
});
