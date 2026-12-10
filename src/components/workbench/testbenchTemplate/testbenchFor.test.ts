// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { analyzeFile } from '../tbDetect';
import { analysisOf, CHECKER_THEN_MODEL_V, INV_VHD, MIXED_VHD } from '../testbenchCreation/fixtures.testSupport';
import { freeTestbenchFileName, testbenchFor } from '.';

const AND_GATE_VHDL = `library ieee;
use ieee.std_logic_1164.all;

entity and_gate is
    port (
        a : in  std_logic;
        b : in  std_logic;
        y : out std_logic
    );
end entity and_gate;

architecture rtl of and_gate is
begin
    y <= a and b;
end architecture rtl;
`;

const AND_GATE_VERILOG = `module and_gate (
    input  wire a,
    input  wire b,
    output wire y
);
    assign y = a & b;
endmodule
`;

/** The design file as Create testbench hands it over: name and the detector's reading. */
function designFile(name: string, content: string) {
  const folder = name.endsWith('.v') ? 'verilog' : 'vhdl';
  return { fileName: name, analysis: analyzeFile({ id: name, name, folder, content }, new Set()) };
}

describe('testbenchFor', () => {
  test('wires a VHDL testbench to every port of the design', () => {
    expect(testbenchFor('and_gate_tb.vhd', 'vhdl', designFile('and_gate.vhd', AND_GATE_VHDL))).toBe(`library ieee;
use ieee.std_logic_1164.all;

entity and_gate_tb is
end entity and_gate_tb;

architecture sim of and_gate_tb is

    -- A signal for each port of and_gate, with the port's name and type.
    -- The test below drives the inputs and checks the outputs.
    signal a : std_logic := '0';
    signal b : std_logic := '0';
    signal y : std_logic;

    -- Add your own constants and signals here, such as a clock period.

begin

    -- Unit Under Test: each port connected to the signal of the same name
    uut : entity work.and_gate
        port map (
            a => a,
            b => b,
            y => y
        );

    -- Test stimulus and verification
    process
    begin
        -- Add your test code here: give the inputs values, wait for the design
        -- to respond, and check the outputs with assert. For example:
        --     a <= '1';
        --     wait for 10 ns;
        --     assert y = '1' report "y is wrong" severity error;

        std.env.finish; -- Ends the simulation: keep it last.
        wait;
    end process;

end architecture sim;
`);
  });

  test('wires a Verilog testbench to every port of the design', () => {
    expect(testbenchFor('and_gate_tb.v', 'verilog', designFile('and_gate.v', AND_GATE_VERILOG))).toBe(`\`timescale 1ns / 1ps

module and_gate_tb;

    // A signal for each port of and_gate, with the port's name and width.
    // The test below drives the inputs (reg) and checks the outputs (wire).
    reg a = 0;
    reg b = 0;
    wire y;

    // Add your own parameters and signals here, such as a clock.

    // Unit Under Test: each port connected to the signal of the same name
    and_gate uut (
        .a(a),
        .b(b),
        .y(y)
    );

    // Test stimulus and verification
    initial begin
        // Add your test code here: give the inputs values, wait for the design
        // to respond, and check the outputs. For example:
        //     a = 1;
        //     #10;
        //     if (y !== 1) $display("y is wrong");

        $finish; // Ends the simulation: keep it last.
    end

endmodule
`);
  });

  test('declares VHDL generics as constants and maps them', () => {
    const counter = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
entity counter is
    generic (WIDTH : positive := 4; STEP : natural);
    port (clk : in std_logic; count : out unsigned(WIDTH - 1 downto 0));
end entity;
architecture rtl of counter is begin end architecture;
`;
    const created = testbenchFor('counter_tb.vhd', 'vhdl', designFile('counter.vhd', counter));
    expect(created).toContain('use ieee.numeric_std.all;');
    expect(created).toContain('    constant WIDTH : positive := 4;\n');
    expect(created).toContain('    constant STEP : natural := 1; -- No default in the design: set the value to test with.\n');
    expect(created).toContain('    signal count : unsigned(WIDTH - 1 downto 0);\n');
    expect(created).toContain('        generic map (\n            WIDTH => WIDTH,\n            STEP => STEP\n        )\n        port map (');
  });

  test('passes Verilog parameters on with #( )', () => {
    const adder = 'module adder #(parameter W = 8) (input [W-1:0] a, output [W:0] s); assign s = a; endmodule';
    const created = testbenchFor('adder_tb.v', 'verilog', designFile('adder.v', adder));
    expect(created).toContain('    localparam W = 8;\n');
    expect(created).toContain('    reg [W-1:0] a = 0;\n    wire [W:0] s;\n');
    expect(created).toContain('    adder #(\n        .W(W)\n    ) uut (\n        .a(a),\n        .s(s)\n    );');
  });

  test('says where the test goes without an example when no one-bit input and output are there', () => {
    const wide = 'entity w is port (d : in std_logic_vector(3 downto 0); q : out std_logic_vector(3 downto 0)); end;';
    const created = testbenchFor('w_tb.vhd', 'vhdl', designFile('w.vhd', wide));
    expect(created).toContain("    signal d : std_logic_vector(3 downto 0) := (others => '0');\n");
    expect(created).toContain('-- to respond (wait for 10 ns;), and check the outputs with assert.\n');
  });

  test('leaves an input without a starting value when a constraint may rule zero out', () => {
    const source = "entity e is port (a : in bit range '1' to '1'; q : out bit); end;";
    expect(testbenchFor('e_tb.vhd', 'vhdl', designFile('e.vhd', source))).toContain("    signal a : bit range '1' to '1';\n");
  });

  test("starts a standard library's type at zero, but not another library's of the same name", () => {
    const source = 'entity e is port (a : in ieee.std_logic_1164.std_logic; b : in work.pkg.bit; q : out bit); end;';
    const created = testbenchFor('e_tb.vhd', 'vhdl', designFile('e.vhd', source));
    expect(created).toContain("    signal a : ieee.std_logic_1164.std_logic := '0';\n    signal b : work.pkg.bit;\n");
  });

  test('names the instance otherwise when a port is called uut, ignoring case in VHDL', () => {
    const source = 'entity e is port (UUT : in bit; q : out bit); end;';
    expect(testbenchFor('e_tb.vhd', 'vhdl', designFile('e.vhd', source))).toContain('    dut : entity work.e\n');
  });

  test('instantiates a design without ports or generics on its own', () => {
    expect(testbenchFor('top_tb.vhd', 'vhdl', designFile('top.vhd', 'entity top is end;'))).toContain('    uut : entity work.top;\n');
  });

  test('tests the design unit of a file that also holds a testbench', () => {
    const mixed = `entity mixed_tb is end;\narchitecture sim of mixed_tb is begin process begin wait for 1 ns; std.env.finish; end process; end;\n${AND_GATE_VHDL}`;
    expect(testbenchFor('x_tb.vhd', 'vhdl', designFile('mixed.vhd', mixed))).toContain('entity work.and_gate\n');
  });

  test('falls back to the empty testbench in the other language', () => {
    const created = testbenchFor('and_gate_tb.v', 'verilog', designFile('and_gate.vhd', AND_GATE_VHDL));
    expect(created).toContain('// and_gate dut (');
  });

  test('falls back to the empty testbench when the design cannot be read', () => {
    const created = testbenchFor('m_tb.v', 'verilog', designFile('m.v', '`define W 8\nmodule m(input [`W-1:0] a); endmodule'));
    expect(created).toContain('// m dut (');
  });

  test('falls back to the file name when the detector has no reading of the file', () => {
    expect(testbenchFor('notes_tb.vhd', 'vhdl', { fileName: 'notes.vhd', analysis: undefined })).toContain('-- dut : entity work.notes');
  });
});

describe('freeTestbenchFileName', () => {
  test("is <stem>_tb in the design's language when that name is free", () => {
    expect(freeTestbenchFileName({ name: 'and_gate.vhdl', folder: 'vhdl' }, ['and_gate.vhdl'])).toBe('and_gate_tb.vhd');
    expect(freeTestbenchFileName({ name: 'adder.v', folder: 'verilog' }, ['adder.v'])).toBe('adder_tb.v');
  });

  test('leaves the choice to the student when the name is taken, whatever its case', () => {
    expect(freeTestbenchFileName({ name: 'and_gate.vhd', folder: 'vhdl' }, ['and_gate.vhd', 'AND_GATE_TB.vhd'])).toBeUndefined();
  });

  test('leaves the choice to the student when the name is no legal identifier', () => {
    expect(freeTestbenchFileName({ name: 'my-gate.vhd', folder: 'vhdl' }, ['my-gate.vhd'])).toBeUndefined();
  });
});

describe('testbenchFor a file of several designs', () => {
  const inv = { fileName: 'inv.vhd', analysis: analysisOf('inv.vhd', INV_VHD) };

  test('wires the unit the student chose', () => {
    expect(testbenchFor('invters_tb.vhd', 'vhdl', { ...inv, unitName: 'invters' })).toContain('uut : entity work.invters');
  });

  test('maps every port of the chosen unit', () => {
    const text = testbenchFor('invters_tb.vhd', 'vhdl', { ...inv, unitName: 'invters' });
    expect(text.match(/\b(\w+) => \1\b/g)).toEqual(['a1 => a1', 'a2 => a2', 'a3 => a3', 'f1 => f1', 'f2 => f2', 'f3 => f3']);
  });

  test('finds the chosen unit in any case', () => {
    expect(testbenchFor('invters_tb.vhd', 'vhdl', { ...inv, unitName: 'INVTERS' })).toContain('uut : entity work.invters');
  });

  test('wires the one unit with ports when nobody chose and the detector sees no design', () => {
    const design = { fileName: 'm.v', analysis: analysisOf('m.v', CHECKER_THEN_MODEL_V) };
    expect(testbenchFor('m_tb.v', 'verilog', design)).toContain('sim_model uut (');
  });

  test('wires the first design when nobody chose', () => {
    expect(testbenchFor('inv_tb.vhd', 'vhdl', inv)).toContain('uut : entity work.inv\n');
  });

  test('a chosen unit that is gone gives the empty testbench naming it, not another unit', () => {
    expect(testbenchFor('gone_tb.vhd', 'vhdl', { ...inv, unitName: 'gone' })).not.toContain('entity work.inv');
  });

  test('wires a chosen unit the file still declares though it is no longer offered', () => {
    const mixed = { fileName: 'buf.vhd', analysis: analysisOf('buf.vhd', MIXED_VHD), unitName: 'buf_tb' };
    expect(testbenchFor('buf_tb_tb.vhd', 'vhdl', mixed)).toContain('uut : entity work.buf_tb');
  });

  test('the empty testbench names the unit that is gone', () => {
    expect(testbenchFor('gone_tb.vhd', 'vhdl', { ...inv, unitName: 'gone' })).toContain('gone');
  });
});

describe('freeTestbenchFileName for a chosen unit', () => {
  test('is <unit>_tb', () => {
    expect(freeTestbenchFileName({ name: 'inv.vhd', folder: 'vhdl' }, ['inv.vhd', 'inv_tb.vhd'], 'invters')).toBe('invters_tb.vhd');
  });

  test('is undefined when <unit>_tb is taken, in any case', () => {
    expect(freeTestbenchFileName({ name: 'inv.vhd', folder: 'vhdl' }, ['inv.vhd', 'INVTERS_TB.vhd'], 'invters')).toBeUndefined();
  });
});
