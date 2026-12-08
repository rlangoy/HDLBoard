// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What a testbench template needs to know about the design it tests: its name, its
 * generics or parameters, and its ports, as the design declares them. Pure data.
 */

/** Which way a port goes, seen from the design: `buffer` reads as `out`. */
export type PortMode = 'in' | 'out' | 'inout';

export interface DesignPort {
  /** As written. */
  readonly name: string;
  readonly mode: PortMode;
  /**
   * VHDL: the subtype as written (`std_logic_vector(7 downto 0)`).
   * Verilog: what stands between the net type and the name (`signed [7:0]`), or ''.
   */
  readonly type: string;
}

/** A VHDL generic or a Verilog parameter: the testbench declares it as a constant and passes it on. */
export interface DesignParameter {
  readonly name: string;
  /** VHDL: the generic's subtype. Verilog: what stands between `parameter` and the name, or ''. */
  readonly type: string;
  readonly value: string;
  /** The design gives no default, so `value` is only a stand-in the student should replace. */
  readonly standIn: boolean;
}

export interface DesignInterface {
  /** The entity or module name, as written. */
  readonly name: string;
  readonly parameters: readonly DesignParameter[];
  readonly ports: readonly DesignPort[];
  /** VHDL: the library and use clauses the design's types need, one per line. Verilog: none. */
  readonly context: readonly string[];
}
