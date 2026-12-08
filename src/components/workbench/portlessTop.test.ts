// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { isPortlessTop } from './portlessTop';
import { analyzeFile } from './tbDetect/analyzeProject';
import { sourceFile, TEST_BOARD_PORTS } from './tbDetect/fixtures.testSupport';

const analysed = (path: string, content: string) => analyzeFile(sourceFile(path, content), TEST_BOARD_PORTS);

const DESIGN = 'entity DE1_SoC is\n  port (SW : in bit_vector(9 downto 0); LEDR : out bit_vector(9 downto 0));\nend entity;\narchitecture rtl of DE1_SoC is\nbegin\n  LEDR <= SW;\nend architecture;\n';
const TB = 'entity DE1_SoC_tb is\nend entity DE1_SoC_tb;\narchitecture sim of DE1_SoC_tb is\nbegin\nend architecture;\n';

describe('isPortlessTop', () => {
  test('a VHDL testbench file: its entity has no ports', () => {
    expect(isPortlessTop(analysed('vhdl/DE1_SoC_tb.vhd', TB), null)).toBe(true);
  });

  test('a board design is not', () => {
    expect(isPortlessTop(analysed('vhdl/DE1_SoC.vhdl', DESIGN), null)).toBe(false);
  });

  test("without a named unit the backend runs the file's first entity", () => {
    expect(isPortlessTop(analysed('vhdl/both.vhd', DESIGN + TB), null)).toBe(false);
    expect(isPortlessTop(analysed('vhdl/both.vhd', TB + DESIGN), null)).toBe(true);
  });

  test('a named unit decides, in any case of its name', () => {
    expect(isPortlessTop(analysed('vhdl/both.vhd', DESIGN + TB), 'de1_soc_tb')).toBe(true);
    expect(isPortlessTop(analysed('vhdl/both.vhd', TB + DESIGN), 'DE1_SoC')).toBe(false);
    expect(isPortlessTop(analysed('vhdl/both.vhd', TB), 'missing')).toBe(false);
  });

  test("Verilog: the file's only module, or the named one; two modules and no name stay unknown", () => {
    const tb = 'module tb;\nreg a;\ninitial begin #1 $finish; end\nendmodule\n';
    const design = 'module top (input a, output y);\nassign y = a;\nendmodule\n';
    expect(isPortlessTop(analysed('verilog/tb.v', tb), null)).toBe(true);
    expect(isPortlessTop(analysed('verilog/both.v', design + tb), null)).toBe(false);
    expect(isPortlessTop(analysed('verilog/both.v', design + tb), 'tb')).toBe(true);
  });

  test('no analysis: not certain', () => {
    expect(isPortlessTop(undefined, null)).toBe(false);
  });
});
