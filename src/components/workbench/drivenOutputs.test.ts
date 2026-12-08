// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { lineEdit } from './diagnosticEdits';
import { addToFiles, countSeverities, isQuietLine, NO_DIAGNOSTICS, withFileDismissed, withFileEdited, withFileShown } from './diagnosticStore';
import { drivenOutputChecks } from './drivenOutputs';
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

/** The checks of a run whose top is the file declaring `DE1_SoC_tb`, or `top` (a path) with the unit it names. */
function checks(files: Files, options: { unanalysed?: readonly string[]; top?: { path: string; unit: string | null } } = {}) {
  const sources = Object.entries(files).map(([path, content]) => sourceFile(path, content));
  const analyses = new Map<string, FileAnalysis | undefined>(sources.map((f) => [f.id, options.unanalysed?.includes(f.name) ? undefined : analyzeFile(f, TEST_BOARD_PORTS)]));
  const top = options.top ?? { path: Object.keys(files).find((path) => /entity DE1_SoC_tb is/.test(files[path])) ?? Object.keys(files)[0], unit: 'DE1_SoC_tb' };
  const topFile = sources.find((f) => f.id === top.path);
  const snapshot = { files: sources.map(({ id, name, content }) => ({ id, name, content })) };
  return drivenOutputChecks(snapshot, (id: string) => analyses.get(id), topFile ? { fileId: topFile.id, unit: top.unit } : null);
}

function warnings(files: Files, unanalysed: readonly string[] = []): readonly string[] {
  return checks(files, { unanalysed }).warnings;
}

const withTb = (tb: string, design = DESIGN): Files => ({ 'vhdl/DE1_SoC.vhdl': design, 'vhdl/DE1_SoC_tb.vhd': tb });

/** What the warning says of the design's side: the quoted assignment, or the general rule. */
function designPart(files: Files, unanalysed: readonly string[] = []): string[] {
  return warnings(files, unanalysed).map((w) => /, and (the design assigns that output \(.*?\))\. Driving|, and (an output always drives)/.exec(w)?.slice(1).find(Boolean) ?? w);
}

const GENERAL = 'an output always drives';

describe('drivenOutputWarnings: what the design does', () => {
  test("an `entity work.x` instance and the run's only architecture: its assignment is quoted", () => {
    expect(designPart(withTb(STUDENT_TB))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 16: LEDR <= SW;)']);
  });

  test('a design that never assigns the output: what an output port does, no line', () => {
    expect(designPart(withTb(STUDENT_TB, DESIGN.replace('    LEDR <= SW;\n', '')))).toEqual([GENERAL]);
  });

  test('a component instance may be bound elsewhere: no line', () => {
    expect(designPart(withTb(STUDENT_TB.replace('uut : entity work.DE1_SoC', 'uut : DE1_SoC')))).toEqual([GENERAL]);
  });

  test('two architectures: only `entity work.x(arch)` says which one runs', () => {
    const two = DESIGN + '\narchitecture other of DE1_SoC is\nbegin\n    LEDR <= not SW;\nend architecture;\n';
    expect(designPart(withTb(STUDENT_TB, two))).toEqual([GENERAL]);
    expect(designPart(withTb(STUDENT_TB.replace('entity work.DE1_SoC', 'entity work.DE1_SoC(other)'), two))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 22: LEDR <= not SW;)']);
  });

  test('the architecture in a file of its own: that file is named', () => {
    const [entity, architecture] = DESIGN.split('\narchitecture');
    const files = { 'vhdl/DE1_SoC.vhdl': entity, 'vhdl/DE1_SoC_rtl.vhdl': 'architecture' + architecture, 'vhdl/DE1_SoC_tb.vhd': STUDENT_TB };
    expect(designPart(files)).toEqual(['the design assigns that output (DE1_SoC_rtl.vhdl line 3: LEDR <= SW;)']);
  });

  test("the first assignment that drives a value, not a 'Z' before it", () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', "    process (SW) begin\n        LEDR <= (others => 'Z');\n        LEDR <= SW;\n    end process;\n");
    expect(designPart(withTb(STUDENT_TB, design))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 18: LEDR <= SW;)']);
  });

  test('an assignment inside a generate may not run (an empty range): no line', () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', '    g : for i in 0 to -1 generate\n        LEDR <= SW;\n    end generate;\n');
    expect(designPart(withTb(STUDENT_TB, design))).toEqual([GENERAL]);
  });

  test('a run file whose analysis is not current: an architecture may be missed, so no line', () => {
    expect(designPart(withTb(STUDENT_TB), ['DE1_SoC.vhdl'])).toEqual([GENERAL]);
  });

  test('a long statement is cut, with its comments out and whitespace collapsed', () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', `    LEDR <=   -- the switches\n        SW when KEY = "0000" else (others => '0') when KEY = "1111" else not SW;\n`);
    expect(designPart(withTb(STUDENT_TB, design))).toEqual([`the design assigns that output (DE1_SoC.vhdl line 16: LEDR <= SW when KEY = "0000" else (others => '0') when KEY …)`]);
  });

  test("`entity x` is the run's own; `entity other.x` is another library's: no line", () => {
    expect(designPart(withTb(STUDENT_TB.replace('entity work.DE1_SoC', 'entity DE1_SoC')))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 16: LEDR <= SW;)']);
    expect(designPart(withTb(STUDENT_TB.replace('entity work.DE1_SoC', 'entity mylib.DE1_SoC')))).toEqual([GENERAL]);
  });

  test('a comment inside an architecture header still counts that architecture', () => {
    const two = DESIGN.replace('architecture rtl of', 'architecture -- the first\n    rtl of') + '\narchitecture other of DE1_SoC is\nbegin\n    LEDR <= not SW;\nend architecture;\n';
    expect(designPart(withTb(STUDENT_TB, two))).toEqual([GENERAL]);
    expect(designPart(withTb(STUDENT_TB.replace('entity work.DE1_SoC', 'entity work.DE1_SoC(rtl)'), two))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 17: LEDR <= SW;)']);
  });

  test('an if/else generate inside an empty for-generate: the assignment there is still not quoted', () => {
    const inner = "        h : if true generate\n            HEX0 <= (others => '0');\n        else generate\n            HEX0 <= (others => '1');\n        end generate;\n";
    const design = DESIGN.replace('    LEDR <= SW;\n', `    g : for i in 0 to -1 generate\n${inner}        LEDR <= SW;\n    end generate;\n`);
    expect(designPart(withTb(STUDENT_TB, design))).toEqual([GENERAL]);
  });

  test('a "--" inside a string is no comment', () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', '    LEDR <= "----------"; -- don\'t care\n');
    expect(designPart(withTb(STUDENT_TB, design))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 16: LEDR <= "----------";)']);
  });

  test('a selected assignment is quoted from its `with`', () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', "    with KEY(0) select\n        LEDR <= SW when '1', (others => '0') when others;\n");
    expect(designPart(withTb(STUDENT_TB, design))).toEqual(['the design assigns that output (DE1_SoC.vhdl line 16: with KEY(0) select LEDR <= SW when \'1\', (others => \'0\') whe…)']);
  });

  test("a block's own signal of the port's name hides the port: its assignment is not quoted", () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', '    b : block\n        signal LEDR : std_logic_vector(9 downto 0);\n    begin\n        LEDR <= SW;\n    end block;\n');
    expect(designPart(withTb(STUDENT_TB, design))).toEqual([GENERAL]);
  });

  test("a block's own port, or an alias, of the port's name hides it too", () => {
    const blockPort = "    b : block\n        port (LEDR : out std_logic_vector(9 downto 0));\n        port map (LEDR => open);\n    begin\n        LEDR <= SW;\n    end block;\n";
    expect(designPart(withTb(STUDENT_TB, DESIGN.replace('    LEDR <= SW;\n', blockPort)))).toEqual([GENERAL]);
    const aliased = DESIGN.replace('    LEDR <= SW;\n', '    b : block\n        alias LEDR is HEX0;\n    begin\n        LEDR <= SW(6 downto 0);\n    end block;\n');
    expect(designPart(withTb(STUDENT_TB, aliased))).toEqual([GENERAL]);
  });

  test('the port name first in a list of names declared together still hides it', () => {
    const design = DESIGN.replace('    LEDR <= SW;\n', '    b : block\n        signal LEDR, other : std_logic_vector(9 downto 0);\n    begin\n        LEDR <= SW;\n    end block;\n');
    expect(designPart(withTb(STUDENT_TB, design))).toEqual([GENERAL]);
  });

  test('CRLF files: the same lines and columns', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    expect(warnings(withTb(crlf(STUDENT_TB), crlf(DESIGN)))).toEqual(warnings(withTb(STUDENT_TB)));
  });

  test('the inputs named are the first three in ports, then …', () => {
    const design = DESIGN.replace('        HEX0     : out', '        EXTRA    : in  std_logic;\n        HEX0     : out');
    expect(warnings(withTb(STUDENT_TB, design))[0]).toContain("Drive the design's inputs (such as CLOCK_50, SW, KEY, …) and check LEDR with assert.");
  });
});

describe('drivenOutputWarnings', () => {
  test("the student's testbench: one warning, on the process's first assignment to LEDR", () => {
    expect(warnings(withTb(STUDENT_TB))).toEqual([
      `DE1_SoC_tb.vhd:26:9:warning: signal "LEDR" is connected to output "LEDR" of uut (DE1_SoC, line 15), and the design assigns that output (DE1_SoC.vhdl line 16: LEDR <= SW;). Driving it here as well gives it two drivers, resolved together: '0' against '1' gives 'X'. The board is not part of a testbench run. Drive the design's inputs (such as CLOCK_50, SW, KEY) and check LEDR with assert.`,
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

describe("drivenOutputChecks: the design's side (§ 7c)", () => {
  const related = (files: Files, top?: { path: string; unit: string | null }) => checks(files, top ? { top } : {}).related;

  test("a quiet marker on the design's assignment, naming the testbench's line", () => {
    expect(related(withTb(STUDENT_TB))).toEqual([
      {
        fileId: 'vhdl/DE1_SoC.vhdl',
        line: 16,
        column: 5,
        severity: 'warning',
        message: `output "LEDR" is assigned here, and the testbench drives the signal it is connected to in uut too (DE1_SoC_tb.vhd line 26: LEDR <= "0000000000";): two drivers, resolved together, so '0' against '1' gives 'X'. This line is fine: the testbench should drive the design's inputs and check LEDR with assert.`,
        details: [],
        quiet: true,
      },
    ]);
  });

  test('no assignment certain: the marker is on the port, and speaks of the connection', () => {
    const [marker] = related(withTb(STUDENT_TB, DESIGN.replace('    LEDR <= SW;\n', '')));
    expect([marker.fileId, marker.line, marker.column]).toEqual(['vhdl/DE1_SoC.vhdl', 9, 9]);
    expect(marker.message).toMatch(/^output "LEDR" is connected in uut to signal "LEDR", which the testbench drives too \(DE1_SoC_tb\.vhd line 26: .*\): .* The port is fine:/);
  });

  test('two testbench drivers of one output: two warnings, one marker that counts the other', () => {
    const tb = STUDENT_TB.replace('    process\n', "    LEDR(9) <= '0';\n\n    process\n");
    const result = checks(withTb(tb));
    expect(result.warnings).toHaveLength(2);
    expect(result.related).toHaveLength(1);
    expect(result.related[0].message).toContain("(DE1_SoC_tb.vhd line 24: LEDR(9) <= '0';, and 1 more place)");
  });

  test('two outputs declared on one line get a marker each', () => {
    const design = DESIGN.replace('        LEDR     : out std_logic_vector(9 downto 0);\n', '        LEDR, LEDG : out std_logic_vector(9 downto 0);\n').replace('    LEDR <= SW;\n', '');
    const tb = STUDENT_TB.replace('    signal HEX0', '    signal LEDG : std_logic_vector(9 downto 0);\n    signal HEX0').replace('            LEDR => LEDR,\n', '            LEDR => LEDR,\n            LEDG => LEDG,\n').replace('        wait for 100 ms;\n', '        LEDG <= "0000000000";\n        wait for 100 ms;\n');
    const markers = related(withTb(tb, design));
    expect(markers.map((m) => [m.line, m.message.slice(0, 13)])).toEqual([
      [9, 'output "LEDR"'],
      [9, 'output "LEDG"'],
    ]);
  });

  test('a board run of the design: the testbench is not running, so nothing is said', () => {
    expect(checks(withTb(STUDENT_TB), { top: { path: 'vhdl/DE1_SoC.vhdl', unit: null } })).toEqual({ warnings: [], related: [] });
  });

  test('of two testbenches only the one that runs is checked', () => {
    const other = STUDENT_TB.replace(/DE1_SoC_tb/g, 'DE1_SoC_tb2');
    const files = { ...withTb(STUDENT_TB), 'vhdl/DE1_SoC_tb2.vhd': other };
    expect(checks(files, { top: { path: 'vhdl/DE1_SoC_tb2.vhd', unit: null } }).warnings.map((w) => w.split(':')[0])).toEqual(['DE1_SoC_tb2.vhd']);
  });

  test("the testbench's architecture in a file of its own is checked, and named", () => {
    const [entity, architecture] = STUDENT_TB.split('\narchitecture');
    const files = { 'vhdl/DE1_SoC.vhdl': DESIGN, 'vhdl/DE1_SoC_tb.vhd': entity, 'vhdl/DE1_SoC_tb_sim.vhd': 'architecture' + architecture };
    expect(checks(files, { top: { path: 'vhdl/DE1_SoC_tb.vhd', unit: null } }).warnings.map((w) => w.split(':').slice(0, 2).join(':'))).toEqual(['DE1_SoC_tb_sim.vhd:19']);
  });

  test('two architectures of the testbench: which one runs is not certain, so nothing is said', () => {
    const second = '\narchitecture other of DE1_SoC_tb is\nbegin\nend architecture;\n';
    expect(checks(withTb(STUDENT_TB + second))).toEqual({ warnings: [], related: [] });
  });

  test('two instances sharing the driven signal: one testbench statement is one place, not two', () => {
    const second = '    uut2 : entity work.DE1_SoC\n        port map (CLOCK_50 => CLOCK_50, SW => SW, KEY => KEY, LEDR => LEDR, HEX0 => HEX0);\n\n    process\n';
    const [marker, ...rest] = related(withTb(STUDENT_TB.replace('    process\n', second)));
    expect(rest).toEqual([]);
    expect(marker.message).not.toContain('more place');
  });

  test('one process driving two signals, each on an instance of the same output: two places', () => {
    const second = '    uut2 : entity work.DE1_SoC\n        port map (CLOCK_50 => CLOCK_50, SW => SW, KEY => KEY, LEDR => LEDR2, HEX0 => HEX0);\n\n    process\n';
    const tb = STUDENT_TB.replace('    signal HEX0', '    signal LEDR2 : std_logic_vector(9 downto 0);\n    signal HEX0')
      .replace('    process\n', second)
      .replace('        wait for 100 ms;\n', '        LEDR2 <= "0000000000";\n        wait for 100 ms;\n');
    const result = checks(withTb(tb));
    expect(result.warnings).toHaveLength(2);
    expect(result.related).toHaveLength(1);
    expect(result.related[0].message).toContain(', and 1 more place)');
  });

  test('two outputs connected to one driven signal: one warning, a marker on each output', () => {
    const design = DESIGN.replace('        HEX0     : out', '        LEDG     : out std_logic_vector(9 downto 0);\n        HEX0     : out');
    const tb = STUDENT_TB.replace('            LEDR => LEDR,\n', '            LEDR => LEDR,\n            LEDG => LEDR,\n');
    const result = checks(withTb(tb, design));
    expect(result.warnings).toHaveLength(1);
    expect(result.related.map((m) => [m.line, m.message.slice(0, 13)])).toEqual([
      [17, 'output "LEDR"'],
      [10, 'output "LEDG"'],
    ]);
  });

  test("the testbench's statement named is the first that drives a value, not a 'Z' before it", () => {
    const tb = STUDENT_TB.replace('        LEDR  <= "0000000000";\n', "        LEDR  <= (others => 'Z');\n        wait for 1 ns;\n        LEDR  <= \"0000000000\";\n");
    expect(related(withTb(tb))[0].message).toContain('(DE1_SoC_tb.vhd line 28: LEDR <= "0000000000";)');
  });

  test("tab-indented files: the marker is on the right line, at GHDL's column (a tab is 8)", () => {
    const tabbed = (text: string) => text.replace(/^ {4}/gm, '\t');
    const [marker] = related(withTb(tabbed(STUDENT_TB), tabbed(DESIGN)));
    expect([marker.line, marker.column]).toEqual([16, 9]);
  });

  test('through the store: quiet (not counted), it moves with an edit above it, an edit of its line removes it', () => {
    const [marker] = related(withTb(STUDENT_TB));
    const stored = addToFiles(NO_DIAGNOSTICS, [marker]);
    const lines = stored[marker.fileId];
    expect(countSeverities(lines)).toEqual({ errors: 0, warnings: 0 });
    expect(isQuietLine(lines[0])).toBe(true);
    expect(withFileShown(withFileDismissed(stored, marker.fileId), marker.fileId)[marker.fileId].map((l) => l.line)).toEqual([16]);
    const above = withFileEdited(stored, marker.fileId, lineEdit(DESIGN, '-- a new first line\n' + DESIGN));
    expect(above[marker.fileId].map((l) => l.line)).toEqual([17]);
    const onIt = withFileEdited(stored, marker.fileId, lineEdit(DESIGN, DESIGN.replace('    LEDR <= SW;', '    LEDR <= not SW;')));
    expect(onIt[marker.fileId]).toBeUndefined();
  });

  test('CRLF files: the marker is at the same place', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    expect(related(withTb(crlf(STUDENT_TB), crlf(DESIGN)))).toEqual(related(withTb(STUDENT_TB)));
  });
});
