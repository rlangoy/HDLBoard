// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { drivenOutputWarnings } from './drivenOutputs';
import { analyzeFile } from './tbDetect/analyzeProject';
import { sourceFile, TEST_BOARD_PORTS } from './tbDetect/fixtures.testSupport';
import type { FileAnalysis } from './tbDetect/types';

const DESIGN = `library ieee;
use ieee.std_logic_1164.all;

entity DE1_SoC is
    port (
        CLOCK_50 : in  std_logic;
        SW       : in  std_logic_vector(9 downto 0);
        KEY      : in  std_logic_vector(3 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);
        HEX0     : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of DE1_SoC is
begin
    LEDR <= SW;
    HEX0 <= (others => '1');
end architecture;
`;

/** The student's testbench of 2026-12-08: it drives LEDR, the design's output. */
const STUDENT_TB = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity DE1_SoC_tb is
end entity DE1_SoC_tb;

architecture sim of DE1_SoC_tb is
    signal CLOCK_50 : std_logic := '0';
    signal SW : std_logic_vector(9 downto 0) := (others => '0');
    signal KEY : std_logic_vector(3 downto 0) := (others => '0');
    signal LEDR : std_logic_vector(9 downto 0);
    signal HEX0 : std_logic_vector(6 downto 0);
begin
    uut : entity work.DE1_SoC
        port map (
            CLOCK_50 => CLOCK_50,
            SW => SW,
            KEY => KEY,
            LEDR => LEDR,
            HEX0 => HEX0
        );

    process
    begin
        LEDR  <= "0000000000";
        wait for 100 ms;
        LEDR (1) <= '1';
        wait for 100 ms;
        LEDR(2)  <= '1';
        std.env.finish;
        wait;
    end process;
end architecture sim;
`;

type Files = Record<string, string>;

function warnings(files: Files): string[] {
  const sources = Object.entries(files).map(([path, content]) => sourceFile(path, content));
  const analyses = new Map<string, FileAnalysis | undefined>(sources.map((f) => [f.id, analyzeFile(f, TEST_BOARD_PORTS)]));
  return drivenOutputWarnings({ files: sources.map(({ id, name, content }) => ({ id, name, content })) }, (id) => analyses.get(id));
}

const withTb = (tb: string, design = DESIGN): Files => ({ 'vhdl/DE1_SoC.vhdl': design, 'vhdl/DE1_SoC_tb.vhd': tb });

describe('drivenOutputWarnings', () => {
  test("the student's testbench: one warning, on the process's first assignment to LEDR", () => {
    expect(warnings(withTb(STUDENT_TB))).toEqual([
      `DE1_SoC_tb.vhd:26:9:warning: signal "LEDR" is connected to output "LEDR" of uut (DE1_SoC, line 15), so the design may already drive it. Driving it here as well gives it two drivers, and where they differ it becomes 'X'. A testbench drives the design's inputs and checks its outputs with assert.`,
    ]);
  });

  test('driving only the inputs is the right way, and says nothing', () => {
    expect(warnings(withTb(STUDENT_TB.replace(/LEDR( ?\(\d\))? +<=/g, 'SW$1 <=')))).toEqual([]);
  });

  test('two processes driving it: a warning on each', () => {
    const tb = STUDENT_TB.replace('    process\n', "    LEDR(9) <= '0';\n\n    process\n");
    expect(warnings(withTb(tb)).map((w) => w.split(':warning:')[0])).toEqual(['DE1_SoC_tb.vhd:24:5', 'DE1_SoC_tb.vhd:28:9']);
  });

  test("a process that only ever drives 'Z' releases the bus: no warning", () => {
    const tb = STUDENT_TB.replace(/LEDR( ?\(\d\))? +<= ("0000000000"|'1')/g, (_m, index: string | undefined, value: string) => `LEDR${index ?? ''} <= ${value.startsWith('"') ? '(others => \'Z\')' : "'Z'"}`);
    expect(warnings(withTb(tb))).toEqual([]);
  });

  test("a process that drives 'Z' and a value still drives: warned", () => {
    expect(warnings(withTb(STUDENT_TB.replace('LEDR  <= "0000000000";', "LEDR  <= (others => 'Z');")))).toHaveLength(1);
  });

  test("a conditional value with 'Z' still drives; a 'Z' in a comment is no value", () => {
    expect(warnings(withTb(STUDENT_TB.replace('LEDR  <= "0000000000";', "LEDR  <= (others => '1') when SW(0) = '1' else (others => 'Z');")))).toHaveLength(1);
    const commented = STUDENT_TB.replace('LEDR  <= "0000000000";', `LEDR  <= -- not 'Z' here\n            "0000000000";`);
    expect(warnings(withTb(commented.replace(/LEDR( ?\(\d\)) +<=/g, 'SW$1 <=')))).toHaveLength(1);
  });

  test('a for-generate always runs: warned; an if-generate may not: left alone', () => {
    const inGenerate = (header: string) =>
      STUDENT_TB.replace(/LEDR( ?\(\d\))? +<=/g, 'SW$1 <=').replace('    process\n', `    g : ${header} generate\n        LEDR(9) <= '1';\n    end generate;\n\n    process\n`);
    expect(warnings(withTb(inGenerate('for i in 0 to 0')))).toHaveLength(1);
    expect(warnings(withTb(inGenerate('if true')))).toEqual([]);
  });

  test('an entity header over several lines, or two on one line, is still found', () => {
    const split = DESIGN.replace('entity DE1_SoC is\n', 'entity\n  DE1_SoC\nis\n');
    expect(warnings(withTb(STUDENT_TB, split))).toHaveLength(1);
    const twoOnALine = DESIGN.replace('entity DE1_SoC is\n', 'entity other is end; entity DE1_SoC is\n');
    expect(warnings(withTb(STUDENT_TB, twoOnALine))).toHaveLength(1);
    // …and so is a second declaration, which makes the name ambiguous.
    expect(warnings({ ...withTb(STUDENT_TB), 'vhdl/more.vhd': 'entity x is end; entity\n  de1_soc is end;\n' })).toEqual([]);
  });

  test("the port's mode is the entity's, not a later component's of the same name", () => {
    const design = DESIGN.replace('LEDR     : out', 'LEDR     : inout').replace('architecture rtl of DE1_SoC is\n', 'architecture rtl of DE1_SoC is\n    component c is port (LEDR : out std_logic_vector(9 downto 0)); end component;\n');
    expect(warnings(withTb(STUDENT_TB, design))).toEqual([]);
  });

  test("a port clause inside the testbench entity's own declarations is not its port clause", () => {
    const tb = STUDENT_TB.replace('entity DE1_SoC_tb is\n', 'entity DE1_SoC_tb is\n    package p is\n        component c is port (x : out bit); end component;\n    end package;\n');
    expect(warnings(withTb(tb))).toHaveLength(1);
  });

  test('an instance in an if-generate may not exist: left alone; in a for-generate it does', () => {
    const wrapped = (header: string) =>
      STUDENT_TB.replace('    uut : entity work.DE1_SoC\n', `    g : ${header} generate\n    uut : entity work.DE1_SoC\n`).replace('        );\n', '        );\n    end generate;\n');
    expect(warnings(withTb(wrapped('if true')))).toEqual([]);
    expect(warnings(withTb(wrapped('for i in 0 to 0')))).toHaveLength(1);
  });

  test('stimulus inside translate_off still runs in the simulator: warned', () => {
    const tb = STUDENT_TB.replace('    process\n', '    -- pragma translate_off\n    process\n').replace('    end process;\n', '    end process;\n    -- pragma translate_on\n');
    expect(warnings(withTb(tb))).toHaveLength(1);
  });

  test('an inout port is a bus the testbench may drive: no warning', () => {
    expect(warnings(withTb(STUDENT_TB, DESIGN.replace('LEDR     : out', 'LEDR     : inout')))).toEqual([]);
  });

  test('a buffer port is an output too', () => {
    expect(warnings(withTb(STUDENT_TB, DESIGN.replace('LEDR     : out', 'LEDR     : buffer')))).toHaveLength(1);
  });

  test('a component instance, and the entity in the same file as the testbench', () => {
    const tb = STUDENT_TB.replace('uut : entity work.DE1_SoC', 'uut : DE1_SoC');
    expect(warnings({ 'vhdl/both.vhd': DESIGN + '\n' + tb })).toHaveLength(1);
  });

  test('a generic map before the port map', () => {
    const design = DESIGN.replace('entity DE1_SoC is\n', 'entity DE1_SoC is\n    generic (N : integer := 1);\n');
    const tb = STUDENT_TB.replace('uut : entity work.DE1_SoC\n', 'uut : entity work.DE1_SoC(rtl)\n        generic map (N => 2)\n');
    expect(warnings(withTb(tb, design))).toHaveLength(1);
  });

  test('a design no run file declares, or two files declare, is not guessed at', () => {
    expect(warnings({ 'vhdl/DE1_SoC_tb.vhd': STUDENT_TB })).toEqual([]);
    expect(warnings({ ...withTb(STUDENT_TB), 'vhdl/copy.vhdl': DESIGN })).toEqual([]);
  });

  test('a selected formal, or an expression as the actual, is left alone', () => {
    expect(warnings(withTb(STUDENT_TB.replace('LEDR => LEDR', 'LEDR(9 downto 0) => LEDR')))).toEqual([]);
    expect(warnings(withTb(STUDENT_TB.replace('LEDR => LEDR', 'LEDR => LEDR(9 downto 0)')))).toEqual([]);
  });

  test('an unresolved type is not warned about (GHDL refuses two drivers of it itself)', () => {
    const design = DESIGN.replace('LEDR     : out std_logic_vector', 'LEDR     : out std_ulogic_vector');
    expect(warnings(withTb(STUDENT_TB.replace('signal LEDR : std_logic_vector', 'signal LEDR : std_ulogic_vector'), design))).toEqual([]);
  });

  test('a design (an architecture of an entity with ports) is not checked', () => {
    const top = DESIGN.replace('architecture rtl of DE1_SoC is\nbegin\n', 'architecture rtl of DE1_SoC is\n    signal inner : std_logic_vector(9 downto 0);\nbegin\n');
    expect(warnings({ 'vhdl/DE1_SoC.vhdl': top })).toEqual([]);
  });
});
