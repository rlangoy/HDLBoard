// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { readVerilogInterface } from './verilogInterface';

const ANSI = `// An and gate
module and_gate (
    input  wire a, b, // the inputs
    output reg  y = 1'b0
);
    always @* y = a & b;
endmodule
`;

const PARAMETERIZED = `module adder #(parameter WIDTH = 8, SIGNED_OUT = 0, parameter [7:0] NAME = "ab") (
    input  signed [WIDTH-1:0] a, b,
    output [WIDTH:0] sum
);
    assign sum = a + b;
endmodule
`;

const VERILOG_1995 = `module mux (sel, a, b, y);
    parameter W = 4;
    input sel;
    input [W-1:0] a, b;
    output [W-1:0] y;
    reg [W-1:0] y;

    function [W-1:0] pick;
        input s;
        input [W-1:0] x0, x1;
        pick = s ? x1 : x0;
    endfunction

    always @* y = pick(sel, a, b);
endmodule
`;

describe('readVerilogInterface', () => {
  test('reads an ANSI header: a bare name shares the type of the port before it, an initial value is no part of the name', () => {
    expect(readVerilogInterface(ANSI, 'and_gate')?.ports).toEqual([
      { name: 'a', mode: 'in', type: '' },
      { name: 'b', mode: 'in', type: '' },
      { name: 'y', mode: 'out', type: '' },
    ]);
  });

  test('keeps signed and the range, expressions included', () => {
    expect(readVerilogInterface(PARAMETERIZED, 'adder')?.ports).toEqual([
      { name: 'a', mode: 'in', type: 'signed [WIDTH-1:0]' },
      { name: 'b', mode: 'in', type: 'signed [WIDTH-1:0]' },
      { name: 'sum', mode: 'out', type: '[WIDTH:0]' },
    ]);
  });

  test('reads the parameter list, strings included', () => {
    expect(readVerilogInterface(PARAMETERIZED, 'adder')?.parameters).toEqual([
      { name: 'WIDTH', type: '', value: '8', standIn: false },
      { name: 'SIGNED_OUT', type: '', value: '0', standIn: false },
      { name: 'NAME', type: '[7:0]', value: '"ab"', standIn: false },
    ]);
  });

  test('reads a Verilog-1995 header from the body, in header order, leaving function arguments out', () => {
    expect(readVerilogInterface(VERILOG_1995, 'mux')?.ports).toEqual([
      { name: 'sel', mode: 'in', type: '' },
      { name: 'a', mode: 'in', type: '[W-1:0]' },
      { name: 'b', mode: 'in', type: '[W-1:0]' },
      { name: 'y', mode: 'out', type: '[W-1:0]' },
    ]);
  });

  test('reads parameters from the body when the module has no parameter list', () => {
    expect(readVerilogInterface(VERILOG_1995, 'mux')?.parameters).toEqual([{ name: 'W', type: '', value: '4', standIn: false }]);
  });

  test('reads a module without ports', () => {
    expect(readVerilogInterface('module top; endmodule', 'top')).toEqual({ name: 'top', parameters: [], ports: [], context: [] });
    expect(readVerilogInterface('module top(); endmodule', 'top')?.ports).toEqual([]);
  });

  test('reads the named module of a file with several', () => {
    expect(readVerilogInterface(`${ANSI}\nmodule other(output q); endmodule`, 'other')?.ports).toEqual([{ name: 'q', mode: 'out', type: '' }]);
  });

  test('gives up on a macro, which the testbench would not define', () => {
    expect(readVerilogInterface('`define W 8\nmodule m(input [`W-1:0] a); endmodule', 'm')).toBeUndefined();
  });

  test('gives up on a range that names something other than a parameter', () => {
    expect(readVerilogInterface('module m(input [N-1:0] a); localparam N = 4; endmodule', 'm')).toBeUndefined();
  });

  test('accepts a based number and a system function in a range', () => {
    expect(readVerilogInterface("module m #(parameter D = 8) (input [$clog2(D)-1:0] a, input [8'd3:0] b); endmodule", 'm')?.ports).toHaveLength(2);
  });

  test('gives up on an unpacked array or a port the body never declares', () => {
    expect(readVerilogInterface('module m(input a [0:3]); endmodule', 'm')).toBeUndefined();
    expect(readVerilogInterface('module m(a, b); input a; endmodule', 'm')).toBeUndefined();
  });

  test('finds the module by its whole name, $ included, and its whole endmodule', () => {
    const source = 'module foo$bar(input wrong); endmodule\nmodule foo(input right); wire endmodule_flag, endmodule$x; parameter N = 4; endmodule';
    expect(readVerilogInterface(source, 'foo')).toEqual({ name: 'foo', parameters: [{ name: 'N', type: '', value: '4', standIn: false }], ports: [{ name: 'right', mode: 'in', type: '' }], context: [] });
  });

  test("leaves a function's or task's own parameters out", () => {
    const source = 'module m; parameter W = 2; function integer f; parameter N = 1; begin f = N; end endfunction task t; parameter K = 3; begin end endtask endmodule';
    expect(readVerilogInterface(source, 'm')?.parameters.map((parameter) => parameter.name)).toEqual(['W']);
  });

  test('keeps the spaces inside a string default', () => {
    expect(readVerilogInterface('module m #(parameter S = "a  b") (input x); endmodule', 'm')?.parameters[0].value).toBe('"a  b"');
  });

  test('accepts a redeclaration that keeps the port type, and gives up on one that changes it', () => {
    expect(readVerilogInterface('module m(y); output [3:0] y; reg [3:0] y; endmodule', 'm')?.ports).toEqual([{ name: 'y', mode: 'out', type: '[3:0]' }]);
    expect(readVerilogInterface('module m(a); input a; wire [7:0] a; endmodule', 'm')).toBeUndefined();
  });

  test('gives up on a parameter whose value names something the testbench would not declare', () => {
    expect(readVerilogInterface('module m; localparam BASE = 8; parameter N = BASE; endmodule', 'm')).toBeUndefined();
    expect(readVerilogInterface('module m #(parameter A = 2, B = A * 2) (); endmodule', 'm')?.parameters).toHaveLength(2);
  });

  test('gives up when the module is not in the source', () => {
    expect(readVerilogInterface(ANSI, 'or_gate')).toBeUndefined();
  });
});
