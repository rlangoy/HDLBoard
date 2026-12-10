// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { analyzeFile } from '../tbDetect';
import type { FileAnalysis } from '../tbDetect/types';

/** Rune's report (docs/impl_testbench_unit_choice.md § 1): two entities, the second built from the first. */
export const INV_VHD = `library ieee;
use ieee.std_logic_1164.all;

entity inv is
    port (
        a : in  std_logic;
        f : out std_logic
    );
end entity;

architecture rtl of inv is
begin
    f <= not a;
end architecture;


entity invters is
    port (
        a1,a2,a3 : in  std_logic;
        f1,f2,f3 : out std_logic
    );
end entity;

architecture rtl of invters  is
 component inv
     port (a : in  std_logic;
           f : out std_logic);
 end component;
begin

U1: inv port map ( a => a1, f =>f1);
U2: inv port map ( a => a2, f =>f2);
U3: inv port map ( a => a3, f =>f3);

end architecture;
`;

/** A design and its testbench in one file: only the design is worth a testbench. */
export const MIXED_VHD = `entity buf is
  port (a : in bit; y : out bit);
end entity;
architecture rtl of buf is
begin
  y <= a;
end architecture;

entity buf_tb is
end entity;
architecture sim of buf_tb is
  signal a, y : bit;
begin
  dut: entity work.buf port map (a => a, y => y);
  process begin
    a <= '1';
    wait for 10 ns;
    assert y = '1' report "bad" severity error;
    wait;
  end process;
end architecture;
`;

/** Two modules; Verilog names keep their case. */
export const TWO_MODULES_V = `module half (input a, output y);
  assign y = a;
endmodule

module Half (input b, output z);
  assign z = ~b;
endmodule
`;

/** A portless checker, then the one module with ports, which the detector also reads as a testbench. */
export const CHECKER_THEN_MODEL_V = `module checker;
  initial begin
    $display("start");
    #10 $finish;
  end
endmodule

module sim_model (input a, output reg y);
  initial begin
    y = 0;
    #5 $display("model up");
  end
  always @(a) #1 y = a;
endmodule
`;

/** The detector's reading of `content`, as Create testbench gets it; the file's id is its name unless given. */
export function analysisOf(name: string, content: string, id = name): FileAnalysis {
  const folder = name.endsWith('.v') ? 'verilog' : 'vhdl';
  const analysis = analyzeFile({ id, name, folder, content }, new Set());
  if (analysis === undefined) throw new Error(`${name} could not be analysed`);
  return analysis;
}
