// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { adviseLogDiagnostics } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { DiagnosticParser, parseDiagnostics } from './diagnostics';
import { placeLibraryCheck } from './libraryCheck';

/** The top file of a student's report (2026-12-03), unchanged: the board run stopped at 0 ns. */
const DE1_SOC = `library ieee;
use ieee.std_logic_1164.all;

-- The real DE1-SoC top-level interface: these are the board's own pin
-- names, not a stand-in for them, so this file can go straight into
-- Quartus with only a pin assignment added. Every port here is optional
-- for the simulator — a design that only declares SW and LEDR is a
-- perfectly normal first lab.
entity DE1_SoC is
    port (
        CLOCK_50 : in  std_logic;
        SW       : in  std_logic_vector(9 downto 0);
        KEY      : in  std_logic_vector(3 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);
        HEX0     : out std_logic_vector(6 downto 0);
        HEX1     : out std_logic_vector(6 downto 0);
        HEX2     : out std_logic_vector(6 downto 0);
        HEX3     : out std_logic_vector(6 downto 0);
        HEX4     : out std_logic_vector(6 downto 0);
        HEX5     : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of DE1_SoC is
begin
    -- LEDR <= SW; the first thing every student wires up.
    LEDR <= SW(6 downto 0) and SW(9 downto 5);

    -- Blank until you add your own 7-segment logic — active low, so
    -- all-ones is "off".
    HEX0 <= (others => '1');
    HEX1 <= (others => '1');
    HEX2 <= (others => '1');
    HEX3 <= (others => '1');
    HEX4 <= (others => '1');
    HEX5 <= (others => '1');
end architecture;
`;

/** What GHDL 6.0.0 prints for it on a board run, one LOG frame per line. */
const BOARD_RUN_OUTPUT = [
  `../../src/ieee2008/std_logic_1164-body.vhdl:202:7:@0ms:(assertion failure): STD_LOGIC_1164."and": arguments of overloaded 'and' operator are not of the same length`,
  'ghdl:error: assertion failed',
  '  instance: /hdl_board_tb/uut/P0',
  'ghdl:error: simulation failed',
];

const LENGTH_MESSAGE = `STD_LOGIC_1164."and": arguments of overloaded 'and' operator are not of the same length`;

function snapshot(files: Record<string, string>, top?: string): RunSnapshot {
  const list = Object.entries(files).map(([name, content]) => ({ id: name, name, content }));
  return { files: list, ...(top !== undefined && { top: { fileId: top } }) };
}

/** The run's LOG lines, one frame each, through parse → locate → advise as useDiagnostics does. */
function markers(lines: readonly string[], run: RunSnapshot) {
  const parser = new DiagnosticParser();
  return lines.flatMap((line) => adviseLogDiagnostics(locateDiagnostics(parser.parse(line), run, run.files), run));
}

function lineOf(content: string, text: string): number {
  return content.split('\n').findIndex((line) => line.includes(text)) + 1;
}

describe("the student's DE1_SoC", () => {
  test('a board run marks line 27, the `and`, with both widths', () => {
    const [marker, ...more] = markers(BOARD_RUN_OUTPUT, snapshot({ 'DE1_SoC.vhd': DE1_SOC }, 'DE1_SoC.vhd'));
    expect(more).toEqual([]);
    expect(marker).toMatchObject({ fileId: 'DE1_SoC.vhd', line: 27, severity: 'error', message: LENGTH_MESSAGE });
    expect(marker.column).toBeUndefined();
    expect(marker.advice?.headline).toBe(
      '`SW(6 downto 0)` has 7 bits but `SW(9 downto 5)` has 5 bits — `and` works bit by bit, so both sides need the same number of bits.',
    );
    const text = DE1_SOC.split('\n')[26];
    expect(text.slice(marker.advice?.span?.start, marker.advice?.span?.end)).toBe('SW(6 downto 0) and SW(9 downto 5)');
  });

  test('run as its own top, the path starts at the entity', () => {
    const output = BOARD_RUN_OUTPUT.map((line) => line.replace('/hdl_board_tb/uut/', '/de1_soc/'));
    expect(markers(output, snapshot({ 'DE1_SoC.vhd': DE1_SOC })).map((d) => d.line)).toEqual([27]);
  });

  test('in a testbench for the SPI memory, the path starts at the testbench', () => {
    const output = BOARD_RUN_OUTPUT.map((line) => line.replace('/hdl_board_tb/uut/', '/hdl_spi_tb/de1_soc/'));
    expect(markers(output, snapshot({ 'DE1_SoC.vhd': DE1_SOC })).map((d) => d.line)).toEqual([27]);
  });

  test("a board run without the top file's name falls back on the one line that certainly fails", () => {
    expect(markers(BOARD_RUN_OUTPUT, snapshot({ 'DE1_SoC.vhd': DE1_SOC })).map((d) => d.line)).toEqual([27]);
  });

  test('the file edited since Start marks nothing', () => {
    const run = snapshot({ 'DE1_SoC.vhd': DE1_SOC }, 'DE1_SoC.vhd');
    const parser = new DiagnosticParser();
    const edited = [{ ...run.files[0], content: `${DE1_SOC}\n` }];
    expect(BOARD_RUN_OUTPUT.flatMap((line) => locateDiagnostics(parser.parse(line), run, edited))).toEqual([]);
  });
});

describe('the parser', () => {
  test('a line between the assertion and its instance ends the wait: the path is not used', () => {
    const output = [BOARD_RUN_OUTPUT[0], 'Warning: 3 lines were not shown', '  instance: /hdl_board_tb/uut/P9'];
    const parser = new DiagnosticParser();
    const parsed = output.flatMap((line) => parser.parse(line));
    expect(parsed).toEqual([expect.objectContaining({ libraryCheck: true, message: LENGTH_MESSAGE })]);
    expect(parsed[0].instance).toBeUndefined();
    // Without a path, the one line that certainly fails is marked.
    expect(markers(output, snapshot({ 'DE1_SoC.vhd': DE1_SOC }, 'DE1_SoC.vhd')).map((d) => d.line)).toEqual([27]);
  });

  test("a project file's own failed assertion without an instance line keeps its place", () => {
    const own = 'entity x is end entity;\n';
    const run = snapshot({ 'std_logic_1164-body.vhdl': own });
    const output = ['std_logic_1164-body.vhdl:1:7:@0ms:(assertion failure): ' + LENGTH_MESSAGE, 'ghdl:error: simulation failed'];
    expect(markers(output, run)).toEqual([expect.objectContaining({ fileId: 'std_logic_1164-body.vhdl', line: 1, column: 7 })]);
  });

  test('the assertion and its instance in one ERROR frame', () => {
    const parsed = new DiagnosticParser().parse(BOARD_RUN_OUTPUT.join('\n'));
    expect(parsed).toEqual([
      expect.objectContaining({ libraryCheck: true, instance: '/hdl_board_tb/uut/P0', severity: 'error', message: LENGTH_MESSAGE }),
    ]);
  });

  test("a library warning is not a library check: numeric_std's metavalue warning stays in the console", () => {
    const [parsed] = new DiagnosticParser().parse(
      '../../src/ieee2008/numeric_std-body.vhdl:3036:7:@0ms:(assertion warning): NUMERIC_STD.TO_INTEGER: metavalue detected, returning 0',
    );
    expect(parsed.libraryCheck).toBeUndefined();
  });

  test("the design's own failed assertion is not a library check", () => {
    const parsed = new DiagnosticParser().parse('tb.vhd:9:9:@0ms:(assertion failure): STD_LOGIC_1164."and": arguments of overloaded \'and\' operator are not of the same length');
    expect(parsed).toEqual([expect.objectContaining({ fileName: 'tb.vhd', line: 9 })]);
    expect(parsed[0].libraryCheck).toBeUndefined();
  });

  test('a project file named like the library keeps its own line', () => {
    const own = 'entity x is end entity;\n';
    const run = snapshot({ 'std_logic_1164-body.vhdl': own });
    const located = markers(['std_logic_1164-body.vhdl:1:7:@0ms:(assertion error): ' + LENGTH_MESSAGE], run);
    expect(located).toEqual([expect.objectContaining({ fileId: 'std_logic_1164-body.vhdl', line: 1, column: 7 })]);
  });
});

const IEEE = 'library ieee;\nuse ieee.std_logic_1164.all;\n';

/** Widths set by generics: no line certainly fails. */
const GENERIC_WIDTHS = `${IEEE}entity g is
  generic (N : natural; M : natural);
  port (a : in std_logic_vector(N - 1 downto 0); b : in std_logic_vector(M - 1 downto 0); y : out std_logic_vector(N - 1 downto 0));
end entity;
architecture rtl of g is
begin
  y <= a and b;
end architecture;
`;

describe('placing by the instance path', () => {
  test('a testbench path through an instance to a labeled process', () => {
    const leaf = `${IEEE}entity leaf is port (a : in std_logic_vector(3 downto 0); y : out std_logic_vector(3 downto 0)); end entity;
architecture rtl of leaf is
begin
  calc: process (a)
  begin
    y <= a and a(2 downto 0);
  end process;
end architecture;
`;
    const tb = `${IEEE}entity leaf_tb is end entity;
architecture sim of leaf_tb is
  signal a, y : std_logic_vector(3 downto 0);
begin
  uut : entity work.leaf port map (a => a, y => y);
end architecture;
`;
    const run = snapshot({ 'leaf.vhd': leaf, 'leaf_tb.vhd': tb });
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/leaf_tb/uut/calc', run)).toEqual({ fileId: 'leaf.vhd', line: lineOf(leaf, 'y <= a and') });
  });

  test("a component instance and the else branch of an if-generate, which GHDL's path does not name", () => {
    const content = `${IEEE}entity leaf is port (a : in std_logic_vector(3 downto 0); y : out std_logic_vector(3 downto 0)); end entity;
architecture rtl of leaf is
begin
  y <= a and a(2 downto 0);
end architecture;
library ieee;
use ieee.std_logic_1164.all;
entity top is end entity;
architecture rtl of top is
  component leaf is
    port (a : in std_logic_vector(3 downto 0); y : out std_logic_vector(3 downto 0));
  end component;
  signal s, y : std_logic_vector(3 downto 0);
begin
  ig: if false generate
    y <= s;
  else generate
    u: leaf port map (s, y);
  end generate;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/top/ig/u/P0', snapshot({ 'top.vhd': content }))).toEqual({ fileId: 'top.vhd', line: lineOf(content, 'y <= a and') });
  });

  test('a process with two lines that fail is marked at its first line', () => {
    const content = `${IEEE}entity two is end entity;
architecture rtl of two is
  signal a, y : std_logic_vector(7 downto 0);
begin
  process (a)
  begin
    y(3 downto 0) <= a(3 downto 0) and a(7 downto 5);
    y(7 downto 4) <= a(3 downto 0) and a(2 downto 0);
  end process;
end architecture;
`;
    const run = snapshot({ 'two.vhd': content });
    const process = lineOf(content, 'process (a)');
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/two/P0', run)).toEqual({ fileId: 'two.vhd', line: process, atStatement: true });
    const [marker] = markers([`../../src/ieee2008/std_logic_1164-body.vhdl:202:7:@0ms:(assertion failure): ${LENGTH_MESSAGE}`, '  instance: /two/P0'], run);
    expect(marker.advice?.headline).toMatch(/^The two sides of `and` in this process \(or in a function it calls\)/);
  });

  test('the only statement with an `and` of unknown widths is marked at its line', () => {
    const run = snapshot({ 'g.vhd': GENERIC_WIDTHS });
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/g/P0', run)).toEqual({ fileId: 'g.vhd', line: lineOf(GENERIC_WIDTHS, 'y <= a and b'), atStatement: true });
  });

  test('a process that branches is marked at its first line: the line that would fail may not have run', () => {
    const content = `${IEEE}entity br is end entity;
architecture rtl of br is
  signal a, y : std_logic_vector(3 downto 0);
begin
  process (a)
  begin
    if false then
      y <= a and a(2 downto 0);
    else
      y <= not a;
    end if;
  end process;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/br/P0', snapshot({ 'br.vhd': content }))).toEqual({ fileId: 'br.vhd', line: lineOf(content, 'process (a)'), atStatement: true });
  });

  test('with a function that uses the operator, the statement is marked at its first line: the call may have failed first', () => {
    const content = `${IEEE}entity fn is end entity;
architecture rtl of fn is
  function f(v : std_logic_vector) return std_logic_vector is
  begin
    return v and v(v'high - 1 downto 0);
  end function;
  signal a, y, z : std_logic_vector(3 downto 0);
begin
  process (a)
  begin
    y <= f(a);
    z <= a(3 downto 0) and a(2 downto 0);
  end process;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/fn/P0', snapshot({ 'fn.vhd': content }))).toEqual({ fileId: 'fn.vhd', line: lineOf(content, 'process (a)'), atStatement: true });
  });

  test('another line with the operator, of widths not known, may have failed first: the process is marked', () => {
    const content = `${IEEE}entity gw is generic (N : natural := 4; M : natural := 3); end entity;
architecture rtl of gw is
  signal a, y : std_logic_vector(N - 1 downto 0);
  signal b : std_logic_vector(M - 1 downto 0);
  signal fixed, z : std_logic_vector(3 downto 0);
begin
  process (a, b, fixed)
  begin
    y <= a and b;
    z <= fixed(3 downto 0) and fixed(2 downto 0);
  end process;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/gw/P0', snapshot({ 'gw.vhd': content }))).toEqual({ fileId: 'gw.vhd', line: lineOf(content, 'process (a, b, fixed)'), atStatement: true });
  });

  test('marked at its first line, the statement gets no advice on an operator written there, which may never have run', () => {
    const content = `${IEEE}entity first is end entity;
architecture rtl of first is
  signal x : std_logic_vector(7 downto 0);
  signal a : std_logic_vector(6 downto 0);
  signal b : std_logic_vector(3 downto 0);
begin
  process begin if false then a <= x(6 downto 0) and x(4 downto 0); end if;
    b <= x(3 downto 0) and x(1 downto 0);
    wait;
  end process;
end architecture;
`;
    const run = snapshot({ 'first.vhd': content });
    const [marker] = markers([`../../src/ieee2008/std_logic_1164-body.vhdl:202:7:@0ms:(assertion failure): ${LENGTH_MESSAGE}`, '  instance: /first/P0'], run);
    expect(marker).toMatchObject({ line: lineOf(content, 'process begin'), atStatement: true });
    expect(marker.advice).toEqual({
      headline: 'The two sides of `and` in this process (or in a function it calls) have different numbers of bits — `and` works bit by bit, so both sides need the same number of bits.',
    });
  });

  test('two uses of the operator on one line count twice: the other may have failed first', () => {
    const content = `${IEEE}entity one is generic (N : natural := 4; M : natural := 3); end entity;
architecture rtl of one is
  signal c, x : std_logic_vector(N - 1 downto 0);
  signal d : std_logic_vector(M - 1 downto 0);
  signal a, y : std_logic_vector(3 downto 0);
begin
  process (a, c, d)
  begin
    x <= c and d; y <= a and a(2 downto 0);
  end process;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/one/P0', snapshot({ 'one.vhd': content }))).toEqual({ fileId: 'one.vhd', line: lineOf(content, 'process (a, c, d)'), atStatement: true });
  });

  test('an operator called by its name, `"and"(a, b)`, counts as a use', () => {
    const content = `${IEEE}entity named is end entity;
architecture rtl of named is
  signal a, y, z : std_logic_vector(3 downto 0);
begin
  process (a)
  begin
    y <= "and"(a, a(2 downto 0));
    z <= a and a(2 downto 0);
  end process;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/named/P0', snapshot({ 'named.vhd': content }))).toEqual({ fileId: 'named.vhd', line: lineOf(content, 'process (a)'), atStatement: true });
  });

  test("two statements the path may mean mark nothing, even when one would certainly fail", () => {
    const content = `${IEEE}entity ig is end entity;
architecture rtl of ig is
  signal a, y : std_logic_vector(3 downto 0);
begin
  g: if false generate
    y <= a and a(2 downto 0);
  else generate
    y <= a and a;
  end generate;
end architecture;
`;
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/ig/g/P0', snapshot({ 'ig.vhd': content }))).toBeUndefined();
  });

  test('a path that names no statement, in a design where no line certainly fails, marks nothing', () => {
    const run = snapshot({ 'g.vhd': GENERIC_WIDTHS });
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/g/P9', run)).toBeUndefined();
    expect(placeLibraryCheck(LENGTH_MESSAGE, '/other/P0', run)).toBeUndefined();
  });
});

describe('a check that lets the run go on, which prints no path', () => {
  const MATCHING = "parameters of '?=' array operator are not of the same length";
  const OUTPUT = `std_logic_1164.vhdl:58:3:@0ms:(assertion error): ${MATCHING}`;

  test('the one line of the design that certainly fails is marked', () => {
    const content = `${IEEE}entity m is end entity;
architecture rtl of m is
  signal a : std_logic_vector(7 downto 0);
  signal b, c : std_logic;
begin
  c <= '1' when a(1 downto 0) = a(3 downto 2) else '0';
  b <= a(3 downto 0) ?= a(2 downto 0);
end architecture;
`;
    const [marker] = markers([OUTPUT], snapshot({ 'm.vhd': content }));
    expect(marker).toMatchObject({ fileId: 'm.vhd', line: lineOf(content, 'b <= ') });
    expect(marker.advice?.headline).toBe(
      '`a(3 downto 0)` has 4 bits but `a(2 downto 0)` has 3 bits — `?=` works bit by bit, so both sides need the same number of bits.',
    );
  });

  test('the one line that certainly fails is not marked when another line writes the operator too', () => {
    // The other may be the one that ran: its widths are not known, and the first may never run.
    const content = `${IEEE}entity m is generic (N : natural := 4); end entity;
architecture rtl of m is
  signal a : std_logic_vector(7 downto 0);
  signal w : std_logic_vector(N - 1 downto 0);
  signal b, c : std_logic;
begin
  dead: if false generate
    b <= a(3 downto 0) ?= a(2 downto 0);
  end generate;
  c <= w ?= a(3 downto 0);
end architecture;
`;
    expect(markers([OUTPUT], snapshot({ 'm.vhd': content }))).toEqual([]);
  });

  test('a check at the very end of an ERROR frame, with no path after it, is kept', () => {
    const parsed = parseDiagnostics(`../../src/ieee2008/std_logic_1164-body.vhdl:202:7:@0ms:(assertion failure): ${LENGTH_MESSAGE}`);
    expect(parsed).toEqual([expect.objectContaining({ libraryCheck: true, message: LENGTH_MESSAGE })]);
  });

  test('two lines that certainly fail mark nothing', () => {
    const content = `${IEEE}entity m is end entity;
architecture rtl of m is
  signal a : std_logic_vector(7 downto 0);
  signal b, c : std_logic;
begin
  c <= a(1 downto 0) ?= a(3 downto 1);
  b <= a(3 downto 0) ?= a(2 downto 0);
end architecture;
`;
    expect(markers([OUTPUT], snapshot({ 'm.vhd': content }))).toEqual([]);
  });
});
