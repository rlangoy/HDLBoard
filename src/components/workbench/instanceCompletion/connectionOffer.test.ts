// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { moduleConnectionOffer } from './connectionOffer';
import { inModule, itemsAfter, placeIn } from './place.testSupport';

const offerFor = (items: string, declarations?: string, others?: Readonly<Record<string, string>>) =>
  moduleConnectionOffer(placeIn(inModule(items, declarations), others));
const choices = (items: string, declarations?: string) => offerFor(items, declarations)?.options.map(({ label }) => label);
const note = (items: string, declarations?: string) => offerFor(items, declarations)?.note;

const SWITCHES = Array.from({ length: 10 }, (_, index) => `SW[${index}]`);
const LEDS = Array.from({ length: 10 }, (_, index) => `LEDR[${index}]`);

describe('an input can be connected', () => {
  test('to whole names, then bits, then fixed values', () => {
    expect(choices('half_adder u1 (.a(|));', 'reg r; wire w;')).toEqual(['clk', 'r', 'w', ...SWITCHES, "1'b0", "1'b1"]);
  });

  test('to groups of a longer vector', () => {
    expect(choices('counter u1 (.nibble(|));', 'reg [3:0] r;')).toEqual(['r', 'SW[3:0]', 'SW[7:4]', "4'd0"]);
  });

  test('to a vector that counts upwards, in its own direction', () => {
    expect(choices('counter u1 (.nibble(|));', 'wire [0:7] up;')).toContain('up[0:3]');
  });

  test('to the one called as the port first', () => {
    expect(choices('half_adder u1 (.b(|));', 'wire a, b;')?.slice(0, 2)).toEqual(['b', 'clk']);
  });

  test('to a constant of its width', () => {
    expect(choices('counter u1 (.nibble(|));', "localparam A = 4'd2, B = 2; localparam [3:0] C = 2; localparam integer D = 4'd2;")?.slice(0, 3)).toEqual(['A', 'C', 'SW[3:0]']);
  });

  test.each([
    ['an array of words', 'reg [3:0] mem [0:7];'],
    ['a real', 'real r;'],
    ['a function', 'function reg [3:0] f; input x; f = x; endfunction'],
    ['one of another block', 'generate if (1) begin : B wire [3:0] hidden; end endgenerate'],
    ['one of the block just in front of it', 'if (1) begin : B wire [3:0] hidden; end'],
    ['one of a function', 'function f; input [3:0] arg; f = 0; endfunction'],
    ['one declared in a comment', '// wire [3:0] old;'],
  ])('not to %s', (_what, declarations) => {
    expect(choices('counter u1 (.nibble(|));', declarations)).toEqual(['SW[3:0]', 'SW[7:4]', "4'd0"]);
  });

  test("to the whole of the module's own `output reg`, which it may read", () => {
    const text = 'module top (output reg [3:0] count, output [3:0] LEDR);\ncounter u1 (.nibble(|));\nendmodule';
    expect(moduleConnectionOffer(placeIn(text))?.options.map(({ label }) => label)).toEqual(['count', "4'd0"]);
  });

  test('not to one declared further down', () => {
    expect(choices('counter u1 (.nibble(|));\nwire [3:0] late;')).not.toContain('late');
  });

  test('in a generate block to its own names too', () => {
    expect(choices('generate if (1) begin : B wire [3:0] mine; counter u1 (.nibble(|)); end endgenerate')?.[0]).toBe('mine');
  });
});

describe('an output can be connected', () => {
  test('to nets, never to a reg or an input', () => {
    expect(choices('half_adder u1 (.sum(|));', 'reg r; wire w;')).toEqual(['w', ...LEDS]);
  });

  test('never to an output declared as a reg in a line of its own', () => {
    const text = 'module top (q);\noutput q;\nreg q;\nwire w;\nhalf_adder u1 (.sum(|));\nendmodule';
    expect(moduleConnectionOffer(placeIn(text))?.options.map(({ label }) => label)).toEqual(['w']);
  });

  test.each([
    ['a wire', '.sum(w), .cout(|)', ['v', 'LEDR[0]']],
    ['one bit', '.sum(LEDR[0]), .cout(|)', ['w', 'v', 'LEDR[1]']],
    ['extra parentheses', '.sum((w)), .cout(|)', ['v', 'LEDR[0]']],
    ['a concatenation', '.sum({w, v}), .cout(|)', ['LEDR[0]']],
    ['a concatenation with brackets in an index', '.sum({LEDR[(FIRST+1):0], w}), .cout(|)', ['v', 'LEDR[2]']],
    ['a constant in the index', '.sum(LEDR[FIRST]), .cout(|)', ['w', 'v', 'LEDR[1]']],
    ['an index that is not known', '.sum(LEDR[i]), .cout(|)', ['w', 'v']],
    ['behind a connection without its dot', '.sum(|), b(clk), .cout(w)', ['v', 'LEDR[0]']],
    ['without its own dot', '.sum(|), cout(w)', ['v', 'LEDR[0]']],
    ['behind a semicolon typed for a comma', '.sum(|);\n.cout(w)', ['v', 'LEDR[0]']],
    ['without its opening bracket', '.sum(|), .cout w)', ['v', 'LEDR[0]']],
    ['without its bracket', '.sum(|), .cout(w\n', ['v', 'LEDR[0]']],
    ['inside another', '.sum(|), .b(clk.cout(w)', ['v', 'LEDR[0]']],
    ['but to the value of the next', '.sum(|), .cout(\n.a(w)', ['w', 'v', 'LEDR[0]']],
  ])('not to what another output of the instance drives: %s', (_what, connections, upToFirstBit) => {
    const offered = choices(`half_adder u1 (${connections});`, 'wire w, v; localparam FIRST = 0;') ?? [];
    const firstBit = offered.findIndex((text) => text.includes('['));
    expect(firstBit < 0 ? offered : offered.slice(0, firstBit + 1)).toEqual(upToFirstBit);
  });

  test('to the bits behind the one that is taken, when no other group is free', () => {
    const others = { 'p.v': 'module pair (output flag, spare, output [7:0] data); endmodule' };
    const offered = (connections: string) => offerFor(`pair u1 (${connections});`, '', others)?.options.map(({ label }) => label);
    expect(offered('.flag(LEDR[0]), .data(|)')).toEqual(['LEDR[8:1]']);
    expect(offered('.flag(LEDR[0]), .spare(LEDR[1]), .data(|)')).toEqual(['LEDR[9:2]']);
    expect(offered('.flag(LEDR[9]), .data(|)')).toEqual(['LEDR[7:0]']);
    expect(offered('.flag(LEDR[4]), .data(|)')).toEqual([]);
    const onBus = offerFor('pair u1 (.flag(bus[0]), .spare(bus[9]), .data(|));', 'wire [10:2] bus;', others);
    expect(onBus?.options.map(({ label }) => label).filter((text) => text.startsWith('bus'))).toEqual([]);
  });

  test('not to the bits that an output shares with an inout', () => {
    expect(choices('counter u1 (.q(LEDR[7:0]), .io(|));')).toEqual(['LEDR[8]', 'LEDR[9]']);
  });

  test('to a wire that another inout is on: a bus', () => {
    const others = { 'a.v': 'module pins (inout x, inout y); endmodule' };
    expect(offerFor('pins u1 (.x(w), .y(|));', 'wire w;', others)?.options[0].label).toBe('w');
  });

  test('to what an input of the instance reads', () => {
    expect(choices('half_adder u1 (.a(w), .cout(|));', 'wire w;')).toContain('w');
  });

  test('not to a supply', () => {
    expect(choices('half_adder u1 (.sum(|));', 'supply0 gnd;')).not.toContain('gnd');
  });
});

describe('the width of a port', () => {
  const widthOf = (items: string, declarations?: string) => offerFor(items, declarations)?.title;

  test.each([
    ['its default', 'counter u1 (.q(|));', 8],
    ['its default when left empty', 'counter #(.WIDTH()) u1 (.q(|));', 8],
    ['a number', 'counter #(.WIDTH(4)) u1 (.q(|));', 4],
    ['a constant', 'counter #(.WIDTH(N)) u1 (.q(|));', 5],
    ['a number by position', 'counter #(4) u1 (.q(|));', 4],
    ['a calculation by position', 'counter #((N + 1), 2) u1 (.q(|));', 6],
    ['a calculation', 'counter #(.WIDTH(2*N - 1)) u1 (.q(|));', 9],
  ])('follows its parameter: %s', (_what, items, bits) => {
    expect(widthOf(items, 'localparam N = 5;')).toBe(`\`output [WIDTH-1:0] q\`, ${bits} bits`);
  });

  test('is not told when the parameter is not known', () => {
    expect(widthOf('counter #(.WIDTH(UNKNOWN)) u1 (.q(|));')).toBe('`output [WIDTH-1:0] q`');
  });

  test.each(['.STEP(1), WIDTH(4)', 'STEP(2)', 'STEP = 2', '.STEP 2', '.WIDHT(4)', '4 2'])('is not told when the parameters have a mistake: %s', (parameters) => {
    expect(widthOf(`counter #(${parameters}) u1 (.q(|));`)).toBe('`output [WIDTH-1:0] q`');
  });

  test('is not told when the number has too few bits for its value', () => {
    expect(widthOf("counter #(.WIDTH(3'd8)) u1 (.q(|));")).toBe('`output [WIDTH-1:0] q`');
    expect(widthOf("counter #(.WIDTH(4'd8)) u1 (.q(|));")).toBe('`output [WIDTH-1:0] q`, 8 bits');
  });

  test('is not told when a defparam sets a parameter', () => {
    expect(widthOf('counter u1 (.q(|));\ndefparam u1.WIDTH = 4;')).toBe('`output [WIDTH-1:0] q`');
    expect(widthOf('counter u1 (.q(|));\ndefparam u2.WIDTH = 4;')).toBe('`output [WIDTH-1:0] q`, 8 bits');
  });

  test('not known may be that of any vector', () => {
    expect(choices('counter #(.WIDTH(UNKNOWN)) u1 (.q(|));', 'wire w; wire [2:0] v;')).toEqual(['LEDR', 'v']);
  });

  test.each([
    ['in the module', 'sums u1 (.d(|));', ''],
    ['in the instance', "wide #(.N(4'd9 + 4'd9)) u1 (.d(|));", ''],
    ['in a constant set to the parameter', 'wide #(.N(K)) u1 (.d(|));', "localparam K = 4'd9 + 4'd9;"],
  ])('is not told after a sum of numbers that all have a size, %s', (_where, items, declarations) => {
    const others = { 'a.v': "module sums #(parameter N = 2'd3 + 2'd1) (input [N:0] d); endmodule module wide #(parameter N = 2) (input [N:0] d); endmodule" };
    expect(offerFor(items, declarations, others)?.title).toBe('`input [N:0] d`');
  });

  test('is told for the bits that count to a number with a size', () => {
    const others = { 'a.v': "module rom #(parameter DEPTH = 5'd16) (input [$clog2(DEPTH)-1:0] d); endmodule" };
    expect(offerFor('rom u1 (.d(|));', '', others)?.title).toBe('`input [$clog2(DEPTH)-1:0] d`, 4 bits');
  });

  test('is told after a sum with a plain number', () => {
    const others = { 'a.v': "module sums #(parameter N = 4'd9) (input [N-1:0] d); endmodule" };
    expect(offerFor('sums u1 (.d(|));', '', others)?.title).toBe('`input [N-1:0] d`, 9 bits');
  });

  test('follows a parameter that follows another', () => {
    const others = { 'bus.v': 'module bus #(parameter W = 4, D = 2*W) (input [D-1:0] d); endmodule' };
    expect(offerFor('bus #(.W(3)) u1 (.d(|));', '', others)?.title).toBe('`input [D-1:0] d`, 6 bits');
  });

  test('of signals follows the constants of their module', () => {
    expect(choices('counter u1 (.nibble(|));', 'parameter N = 4; wire [N-1:0] w;')).toContain('w');
  });
});

describe('a parameter can be set', () => {
  test('to constants, never to signals', () => {
    expect(choices('counter #(.WIDTH(|)) u1 ();', 'localparam N = 4; parameter P = 2; reg r;')).toEqual(['N', 'P']);
  });

  test('to constants with a type', () => {
    expect(choices('counter #(.WIDTH(|)) u1 ();', 'localparam integer N = 4; parameter integer P = 2;')).toEqual(['N', 'P']);
  });

  test('not to a genvar, which has a value only in its loop', () => {
    expect(choices('counter #(.WIDTH(|)) u1 ();', 'genvar i; localparam N = 4;')).toEqual(['N']);
  });

  test('or keeps its default', () => {
    expect(note('counter #(.WIDTH(|)) u1 ();')).toBe('Left empty, `WIDTH` keeps its default, `8`.');
  });
});

describe('the note', () => {
  test.each([
    ['an input must be connected', 'half_adder u1 (.a(|));', 'An input must be connected. Left empty, `a` has no value (`z`).'],
    ['an output need not be', 'half_adder u1 (.sum(|));', '`sum` may be left empty when nothing uses it.'],
    ['a name that is not declared', 'half_adder u1 (.sum(sumx|));', '`sumx` is not declared above. Verilog may then make a wire of 1 bit of it: check the spelling, or declare it first.'],
    ['an output on a reg', 'half_adder u1 (.sum(r|));', '`r` is a `reg`. What `sum` drives must be a `wire`.'],
    ['an output on an input', 'half_adder u1 (.sum(clk|));', '`clk` is an input of this module, so `sum` must not drive it.'],
    ['a vector on one bit, with its bits to choose from', 'half_adder u1 (.a(SW|));', '`SW` is `input [9:0]`, 10 bits, but `a` has 1 bit.'],
    ['another width', 'counter u1 (.nibble(two|));', '`two` is `wire [1:0]`, 2 bits, but `nibble` has 4 bits.'],
  ])('%s', (_what, items, expected) => expect(note(items, 'reg r; wire [1:0] two;')).toBe(expected));

  test('tells when another output drives the signal already', () => {
    expect(note('half_adder u1 (.sum(w), .cout(w|));', 'wire w;')).toBe('`w` gets its value from `sum` already. Connect `cout` to another wire.');
  });

  test('tells the width of a wire with some bits driven', () => {
    expect(note('half_adder u1 (.sum(w[0]), .cout(w|));', 'wire [1:0] w;')).toBe('`w` is `wire [1:0]`, 2 bits, but `cout` has 1 bit.');
  });

  test('tells which bits are driven when the width is right', () => {
    const others = { 'a.v': 'module two (output x, output [1:0] y); endmodule' };
    expect(offerFor('two u1 (.x(w[0]), .y(w|));', 'wire [1:0] w;', others)?.note).toBe('`w[0]` gets its value from `x` already. Connect `y` to another wire.');
  });

  test('tells what is wrong with a signal called as the port when nothing fits', () => {
    const text = 'module tb;\nreg q;\ncounter u1 (.q(|));\nendmodule';
    expect(moduleConnectionOffer(placeIn(text))?.note).toBe('`q` is a `reg`. What `q` drives must be a `wire`.');
  });

  test('tells another name to declare when that of the port is used further down', () => {
    const text = 'module tb;\ncounter u1 (.q(|));\nwire [7:0] q;\nendmodule';
    expect(moduleConnectionOffer(placeIn(text))?.note).toContain('Declare `wire [7:0] q_wire;` above');
    expect(moduleConnectionOffer(placeIn(text.replace('tb;', 'tb; wire q_wire;')))?.note).toContain('Declare `wire [7:0] q_wire2;` above');
  });

  test('tells what to declare when nothing fits', () => {
    const text = 'module tb;\ncounter u1 (.nibble(), .q(|));\nendmodule';
    expect(moduleConnectionOffer(placeIn(text))?.note).toBe('No signal here fits `q`. Declare `wire [7:0] q;` above the instance first.');
  });
});

describe('the popup stays closed', () => {
  test.each([
    ['on a name that fits', 'half_adder u1 (.a(clk|));'],
    ['in a number', "half_adder u1 (.a(1'|));"],
    ['in an expression', 'half_adder u1 (.a(clk & |));'],
    ['in the middle of a name', 'half_adder u1 (.a(cl|k));'],
    ['while a name may still be one that does not fit', 'counter u1 (.nibble(cl|));'],
    ['in front of a string on a line without its bracket', 'counter #(\n.STEP(|"2"\n) u1 (.clk(clk));'],
    ['in front of a string without its bracket', 'half_adder u1 (.a(|"A", .b(clk));'],
    ['in a comment', 'half_adder u1 (.a(/* | */));'],
    ['for a port the module does not have', 'half_adder u1 (.x(|));'],
    ['between the connections', 'half_adder u1 (.a(clk), |);'],
    ['for the module itself', 'top u1 (.clk(|));'],
    ['for a module in two files', 'half_adder u1 (.a(|));'],
  ])('%s', (what, items) => {
    const twice = { 'a.v': 'module half_adder (input a); endmodule', 'b.v': 'module half_adder (input a); endmodule' };
    expect(offerFor(items, '', what.includes('two files') ? twice : undefined)).toBeUndefined();
  });
});

test('a space in the value leaves the popup the same one, with the choice made in it', () => {
  expect(offerFor('half_adder u1 (.a( |));')?.name).toBe(offerFor('half_adder u1 (.a(|));')?.name);
});

describe('choosing', () => {
  const chosen = (items: string, declarations?: string) => itemsAfter(placeIn(inModule(items, declarations)), offerFor(items, declarations));

  test.each([
    ['writes the name and goes to the next empty value', 'half_adder u1 (.a(|), .b(), .sum());', 'half_adder u1 (.a(clk), .b(|), .sum());'],
    ['goes past the end after the last', 'half_adder u1 (.a(|));', 'half_adder u1 (.a(clk));|'],
    ['writes the name as declared', 'half_adder u1 (.a(CL|));', 'half_adder u1 (.a(clk));|'],
    ['takes the white space', 'half_adder u1 (.a( | ));', 'half_adder u1 (.a(clk));|'],
    ['keeps a comment', 'half_adder u1 (.a(| /* in */ ));', 'half_adder u1 (.a(clk /* in */ ));|'],
    ['writes a bracket and a comma that are missing', 'half_adder u1 (\n.a (|\n.b ()\n);', 'half_adder u1 (\n.a (clk),\n.b (|)\n);'],
    ['writes the bracket in front of the comma', 'half_adder u1 (\n.a (|,\n.b ()\n);', 'half_adder u1 (\n.a (clk),\n.b (|)\n);'],
    ['writes a comma that is missing', 'half_adder u1 (.a(|) .b());', 'half_adder u1 (.a(clk), .b(|));'],
    ['writes a comma that is missing after a comment', 'half_adder u1 (.a(cl| /* in */ )\n.b());', 'half_adder u1 (.a(clk /* in */ ),\n.b(|));'],
    ['writes the last bracket', 'half_adder u1 (\n.a (|\n);', 'half_adder u1 (\n.a (clk)\n);|'],
  ])('%s', (_what, items, expected) => expect(chosen(items)).toBe(expected));
});
