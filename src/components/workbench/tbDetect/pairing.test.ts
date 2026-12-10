// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { analyzeProject, type SourceFile } from './analyzeProject';
import { fixtureFile, sourceFile, TEST_BOARD_PORTS } from './fixtures.testSupport';
import { contradictsCode, findPair } from './pairing';
import { EMPTY_OVERRIDES, type TestbenchOverrides } from './types';
import { INV_VHD } from '../testbenchCreation/fixtures.testSupport';

/** docs/impl_split_screen.md § 7.1, pairing projects P-1 … P-9. */

/** A testbench of inv.vhd's second entity (docs/impl_testbench_unit_choice.md). */
const INVTERS_TB = 'library ieee;\nuse ieee.std_logic_1164.all;\nentity invters_tb is\nend entity;\narchitecture sim of invters_tb is\n  signal a1, a2, a3, f1, f2, f3 : std_logic;\nbegin\n  uut: entity work.invters port map (a1 => a1, a2 => a2, a3 => a3, f1 => f1, f2 => f2, f3 => f3);\n  process begin\n    wait for 10 ns;\n    std.env.finish;\n  end process;\nend architecture;\n';

const ALU_V = 'module alu (input a, output y);\nassign y = a;\nendmodule\n';
const aluTb = (name: string) => `module ${name};\nreg a; wire y;\nalu dut (.a(a), .y(y));\ninitial begin #1 $finish; end\nendmodule\n`;

function pairOf(files: SourceFile[], anchor: string, overrides: TestbenchOverrides = EMPTY_OVERRIDES, mru: string[] = []) {
  return findPair(anchor, analyzeProject(files, TEST_BOARD_PORTS), overrides, mru);
}

/** The desktop workspace this came from: adder4_tb tests adder4, but was once paired with keyCouter2Led. */
const ADDER4 = 'entity adder4 is\n  port (a, b : in bit_vector(3 downto 0); sum : out bit_vector(4 downto 0));\nend entity;\narchitecture rtl of adder4 is\nbegin\nend architecture;\n';
const ADDER4_TB = 'entity adder4_tb is\nend entity;\narchitecture sim of adder4_tb is\n  signal a, b : bit_vector(3 downto 0);\n  signal sum : bit_vector(4 downto 0);\nbegin\n  dut: entity work.adder4 port map (a => a, b => b, sum => sum);\n  process begin\n    wait for 10 ns;\n    assert sum = "00000" report "bad" severity error;\n    wait;\n  end process;\nend architecture;\n';
const COUNTER8 = 'entity counter8 is\n  port (CLOCK_50 : in bit; LEDR : out bit_vector(9 downto 0));\nend entity;\narchitecture rtl of counter8 is\nbegin\nend architecture;\n';
const STALE = [sourceFile('vhdl/adder4.vhd', ADDER4), sourceFile('vhdl/adder4_tb.vhd', ADDER4_TB), sourceFile('vhdl/keyCouter2Led.vhdl', COUNTER8)];
const STALE_PAIR: TestbenchOverrides = { roles: {}, pairs: { 'vhdl/keyCouter2Led.vhdl': 'vhdl/adder4_tb.vhd' } };

const P2 = [sourceFile('verilog/alu.v', ALU_V), sourceFile('verilog/alu_test.v', aluTb('alu_test')), sourceFile('verilog/alu_tb_old.v', aluTb('alu_tb_old'))];
const P3 = [sourceFile('verilog/alu.v', ALU_V), sourceFile('verilog/test_alu.v', aluTb('test_alu')), sourceFile('verilog/alu_tb.v', aluTb('alu_tb'))];

describe('findPair', () => {
  test('P-1: a design finds the testbench that instantiates it and is named after it', () => {
    const pair = pairOf([fixtureFile('vhdl/counter.vhd'), fixtureFile('vhdl/counter_tb.vhd')], 'vhdl/counter.vhd');
    expect(pair).toMatchObject({ tb: { fileId: 'vhdl/counter_tb.vhd', unitName: 'counter_tb' }, rtl: { fileId: 'vhdl/counter.vhd', line: 5 }, tbConfidence: 'high' });
  });

  test('P-1 at its first region: the TB pane opens at the clock generator', () => {
    const pair = pairOf([fixtureFile('vhdl/counter.vhd'), fixtureFile('vhdl/counter_tb.vhd')], 'vhdl/counter.vhd');
    expect(pair.tb?.line).toBe(16);
  });

  test('P-1b: a legacy work/ testbench pairs too', () => {
    const files = [fixtureFile('vhdl/counter.vhd'), fixtureFile('vhdl/counter_tb.vhd', 'work', 'tb_counter.vhd')];
    expect(pairOf(files, 'vhdl/counter.vhd').tb?.fileId).toBe('work/tb_counter.vhd');
  });

  test('P-2: naming breaks the tie between two instantiating testbenches', () => {
    expect(pairOf(P2, 'verilog/alu.v').tb?.fileId).toBe('verilog/alu_test.v');
  });

  test('P-3: an exact tie goes alphabetical', () => {
    expect(pairOf(P3, 'verilog/alu.v').tb?.fileId).toBe('verilog/alu_tb.v');
  });

  test('P-3b: an exact tie goes to the most recently active first', () => {
    expect(pairOf(P3, 'verilog/alu.v', EMPTY_OVERRIDES, ['verilog/test_alu.v']).tb?.fileId).toBe('verilog/test_alu.v');
  });

  test('P-4: languages never pair', () => {
    const files = [fixtureFile('vhdl/counter.vhd'), sourceFile('verilog/counter_tb.v', aluTb('counter_tb').replace('alu dut', 'counter dut'))];
    expect(pairOf(files, 'vhdl/counter.vhd').tb).toBeNull();
  });

  test('P-5: a testbench whose DUT is missing names it', () => {
    expect(pairOf([fixtureFile('vhdl/counter_tb.vhd')], 'vhdl/counter_tb.vhd')).toMatchObject({
      tb: { fileId: 'vhdl/counter_tb.vhd' },
      rtl: null,
      missingDut: 'counter',
      tbConfidence: 'high',
    });
  });

  test('P-6: a file holding both is a self pair', () => {
    const pair = pairOf([fixtureFile('vhdl/alu_with_tb.vhd')], 'vhdl/alu_with_tb.vhd');
    expect(pair).toMatchObject({
      tb: { fileId: 'vhdl/alu_with_tb.vhd', unitName: 'alu_tb', line: 28 },
      rtl: { fileId: 'vhdl/alu_with_tb.vhd', unitName: 'alu', line: 4 },
    });
  });

  test('a pair override shows the design unit the testbench tests, not the file\'s first', () => {
    const files = [sourceFile('vhdl/inv.vhd', INV_VHD), sourceFile('vhdl/invters_tb.vhd', INVTERS_TB)];
    const overrides = { roles: {}, pairs: { 'vhdl/inv.vhd': 'vhdl/invters_tb.vhd' } };
    expect(pairOf(files, 'vhdl/inv.vhd', overrides).rtl?.unitName).toBe('invters');
  });

  test('a pair override shows the instance named like the testbench, wherever it stands', () => {
    const both = INVTERS_TB.replace('  uut:', '  helper: entity work.inv port map (a => a1, f => f1);\n  uut:');
    const files = [sourceFile('vhdl/inv.vhd', INV_VHD), sourceFile('vhdl/invters_tb.vhd', both)];
    const overrides = { roles: {}, pairs: { 'vhdl/inv.vhd': 'vhdl/invters_tb.vhd' } };
    expect(pairOf(files, 'vhdl/inv.vhd', overrides).rtl?.unitName).toBe('invters');
  });

  test('a pair override shows the first unit a testbench of another name instantiates', () => {
    const check = INVTERS_TB.split('invters_tb').join('check').replace('  uut:', '  first: entity work.inv port map (a => a1, f => f1);\n  uut:');
    const files = [sourceFile('vhdl/inv.vhd', INV_VHD), sourceFile('vhdl/check.vhd', check)];
    const overrides = { roles: {}, pairs: { 'vhdl/inv.vhd': 'vhdl/check.vhd' } };
    expect(pairOf(files, 'vhdl/inv.vhd', overrides).rtl?.unitName).toBe('inv');
  });

  test('a design paired by detection shows the unit its testbench tests', () => {
    const files = [sourceFile('vhdl/inv.vhd', INV_VHD), sourceFile('vhdl/invters_tb.vhd', INVTERS_TB)];
    expect(pairOf(files, 'vhdl/inv.vhd').rtl?.unitName).toBe('invters');
  });

  test('P-7: a pair override wins', () => {
    const overrides = { roles: {}, pairs: { 'verilog/alu.v': 'verilog/alu_tb_old.v' } };
    expect(pairOf(P2, 'verilog/alu.v', overrides).tb?.fileId).toBe('verilog/alu_tb_old.v');
    expect(pairOf(P2, 'verilog/alu_tb_old.v', overrides).rtl?.fileId).toBe('verilog/alu.v');
  });

  test('P-8: a testbench that instantiates nothing', () => {
    const selftest = sourceFile('vhdl/selftest.vhd', 'entity selftest is end;\narchitecture a of selftest is begin\nprocess begin\nwait for 1 ns;\nassert true;\nwait;\nend process;\nend;');
    expect(pairOf([selftest], 'vhdl/selftest.vhd')).toMatchObject({ rtl: null, missingDut: null, tbConfidence: 'high' });
  });

  test('P-9: weak evidence only gives a medium testbench', () => {
    expect(pairOf([fixtureFile('vhdl/skeleton_tb.vhd')], 'vhdl/skeleton_tb.vhd').tbConfidence).toBe('medium');
  });

  test('a role override makes a file a testbench, with high confidence', () => {
    const files = [fixtureFile('vhdl/counter.vhd'), sourceFile('vhdl/drive.vhd', fixtureFile('vhdl/counter.vhd').content.replace(/counter/g, 'drive'))];
    const pair = pairOf(files, 'vhdl/drive.vhd', { roles: { 'vhdl/drive.vhd': 'tb' }, pairs: {} });
    expect(pair).toMatchObject({ tb: { fileId: 'vhdl/drive.vhd' }, tbConfidence: 'high' });
  });

  test('a design with no testbench pairs with nothing', () => {
    expect(pairOf([fixtureFile('vhdl/counter.vhd')], 'vhdl/counter.vhd')).toMatchObject({ tb: null, rtl: { fileId: 'vhdl/counter.vhd' } });
  });
});

/**
 * A file reclassified while its pair is shown: two designs or two testbenches.
 * The roles the student set beat a stored pairing (B6), and no pane ever shows a
 * file in the other role.
 */
describe('findPair after a role change', () => {
  const COUNTER = [fixtureFile('vhdl/counter.vhd'), fixtureFile('vhdl/counter_tb.vhd')];
  const PAIRED = { 'vhdl/counter.vhd': 'vhdl/counter_tb.vhd' };

  test('a paired testbench marked as a design leaves the TB pane: two designs', () => {
    const pair = pairOf(COUNTER, 'vhdl/counter_tb.vhd', { roles: { 'vhdl/counter_tb.vhd': 'rtl' }, pairs: PAIRED });
    expect(pair).toMatchObject({ tb: null, rtl: { fileId: 'vhdl/counter_tb.vhd' } });
  });

  test('a paired design marked as a testbench leaves the RTL pane: two testbenches', () => {
    const pair = pairOf(COUNTER, 'vhdl/counter.vhd', { roles: { 'vhdl/counter.vhd': 'tb' }, pairs: PAIRED });
    expect(pair).toMatchObject({ tb: { fileId: 'vhdl/counter.vhd' }, rtl: null });
  });

  test('a testbench never gets a testbench as its design, even when it instantiates it', () => {
    const pair = pairOf(COUNTER, 'vhdl/counter_tb.vhd', { roles: { 'vhdl/counter.vhd': 'tb' }, pairs: {} });
    expect(pair).toMatchObject({ tb: { fileId: 'vhdl/counter_tb.vhd' }, rtl: null, missingDut: null });
  });

  test('without the role change the stored pair still holds', () => {
    expect(pairOf(COUNTER, 'vhdl/counter.vhd', { roles: {}, pairs: PAIRED })).toMatchObject({
      tb: { fileId: 'vhdl/counter_tb.vhd' },
      rtl: { fileId: 'vhdl/counter.vhd' },
    });
  });
});

describe('a stored pairing the code rules out', () => {
  test('is ignored: the testbench shows the design it instantiates, from either side', () => {
    expect(pairOf(STALE, 'vhdl/adder4_tb.vhd', STALE_PAIR).rtl?.fileId).toBe('vhdl/adder4.vhd');
    expect(pairOf(STALE, 'vhdl/adder4.vhd', STALE_PAIR).tb?.fileId).toBe('vhdl/adder4_tb.vhd');
  });

  test('leaves the unrelated design with no testbench', () => {
    expect(pairOf(STALE, 'vhdl/keyCouter2Led.vhdl', STALE_PAIR).tb).toBeNull();
  });

  test('contradictsCode: true only when the testbench tests another file and not this one', () => {
    const project = analyzeProject(STALE, TEST_BOARD_PORTS);
    expect(contradictsCode(project, EMPTY_OVERRIDES, 'vhdl/keyCouter2Led.vhdl', 'vhdl/adder4_tb.vhd')).toBe(true);
    expect(contradictsCode(project, EMPTY_OVERRIDES, 'vhdl/adder4.vhd', 'vhdl/adder4_tb.vhd')).toBe(false);
  });

  test('a testbench that instantiates nothing the project defines keeps any pairing', () => {
    const files = [STALE[2], sourceFile('vhdl/new_tb.vhd', 'entity new_tb is\nend entity;\narchitecture sim of new_tb is\nbegin\n  process begin wait; end process;\nend architecture;\n')];
    const pairs: TestbenchOverrides = { roles: {}, pairs: { 'vhdl/keyCouter2Led.vhdl': 'vhdl/new_tb.vhd' } };
    expect(contradictsCode(analyzeProject(files, TEST_BOARD_PORTS), pairs, 'vhdl/keyCouter2Led.vhdl', 'vhdl/new_tb.vhd')).toBe(false);
    expect(pairOf(files, 'vhdl/keyCouter2Led.vhdl', pairs).tb?.fileId).toBe('vhdl/new_tb.vhd');
  });
});
