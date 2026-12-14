// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { instanceOffer } from './instanceOffer';
import { inModule, itemsAfter, placeIn } from './place.testSupport';

const offerFor = (items: string, others?: Readonly<Record<string, string>>) => instanceOffer(placeIn(inModule(items), others));
const labels = (items: string) => offerFor(items)?.options.map(({ label }) => label);
const written = (items: string, index = 0) => itemsAfter(placeIn(inModule(items)), offerFor(items), index);

const PORTS = `(
        .a    (|),
        .b    (),
        .sum  (),
        .cout ()
    );`;

describe('the ports', () => {
  test.each(['half_adder u1|', 'half_adder u1 |', 'half_adder u1 (|', 'half_adder u1 (|)', 'half_adder u1 (|);', 'half_adder u1|;', 'half_adder u1 (\n        |\n    );'])(
    'are written after %j',
    (typed) => expect(written(`    ${typed}`)).toBe(`    half_adder u1 ${PORTS}`),
  );

  test.each(['half_adder|', 'half_adder |'])('with a name for the instance after %j', (typed) => {
    expect(written(`    ${typed}`)).toBe(`    half_adder u1 ${PORTS}`);
  });

  test('with the next free name', () => {
    expect(written('    half_adder u1 (.a(1));\n    half_adder|')).toContain('    half_adder u2 (');
  });

  test('in front of another instance, whose brackets are its own', () => {
    expect(written('    half_adder u1 (|\n    half_adder u2 (.a(clk));')).toBe(`    half_adder u1 ${PORTS}\n    half_adder u2 (.a(clk));`);
  });

  test('in a generate block', () => {
    expect(labels('generate if (1) begin : pair\n    half_adder|\nend endgenerate')).toEqual(['Ports of half_adder']);
  });

  test('of a module in the same file', () => {
    const text = `module child (input x); endmodule\n${inModule('child|')}`;
    expect(instanceOffer(placeIn(text, {}))?.options[0].label).toBe('Ports of child');
  });

  test('of an old-style module, in the order of its header', () => {
    const others = { 'old.v': 'module old (y, a); input [1:0] a; output y; endmodule' };
    expect(itemsAfter(placeIn(inModule('old|'), others), offerFor('old|', others))).toBe('old u1 (\n    .y (|),\n    .a ()\n);');
  });

  test('indented with tabs where the line is', () => {
    expect(written('\thalf_adder|')).toContain('\n\t\t.a    (|),\n');
  });
});

describe('nothing is written', () => {
  test.each([
    ['in an always block', 'always @(posedge clk) begin\n    half_adder|\nend'],
    ['in an initial block after an else', 'initial begin if (clk) begin end else begin\n    half_adder|\nend end'],
    ['in a function', 'function f; input x; begin half_adder| end endfunction'],
    ['in a comment', '// half_adder|'],
    ['in a block comment', '/* half_adder| */'],
    ['after a comment', 'half_adder u1 // here|'],
    ['over connections', 'half_adder u1 (|.a(clk));'],
    ['over connections on the next line', 'half_adder u1 (|\n    .a(clk));'],
    ['in front of connections without their bracket', 'half_adder u1|\n    .a(clk));'],
    ['in parameters in front of connections without their bracket', 'counter #(|) u\n    .clk(clk)\n);'],
    ['in empty brackets in front of connections', 'half_adder u1 (|)\n    .a(clk)\n);'],
    ['in empty brackets and a semicolon in front of connections', 'half_adder u1 (|);\n    .a(clk)\n);'],
    ['in front of connections by position without their bracket', 'half_adder u1|\n    clk, clk, s, c);'],
    ['with a semicolon in front of connections by position', 'half_adder u1|;\n    clk, clk, s, c);'],
    ['in a list closed too early', 'half_adder u1 (|), clk, s, c);'],
    ['in front of the rest of a list by position', 'half_adder u1 (|\n    , clk, s, c);'],
    ['in front of a word of the language as its name', 'counter #(|) instance (.clk(clk));'],
    ['in front of a name on the next line', 'half_adder|\n    u1;'],
    ['in front of connections after a stray semicolon', 'half_adder u1 (|;\n    .a(clk));'],
    ['in front of parameters without their bracket', 'counter #|\n    .WIDTH(4)) u1 (.clk(clk));'],
    ['over connections by position', 'half_adder u1 (|\n    clk, clk);'],
    ['over a string by position', 'half_adder u1 (|"A");'],
    ['over a branch that is not active', 'half_adder u1 (|\n`ifdef DEBUG\n.a(clk)\n`endif\n);'],
    ['over a line for the compiler', 'counter\n`ifdef DEBUG\n`endif\n#(|) u1 ();'],
    ['in a loop of an initial block', 'integer i;\ninitial for (i = 0; i < 4; i = i + 1) begin\nhalf_adder|\nend'],
    ['after parameters without their bracket', 'counter #(.WIDTH(4) u1|;'],
    ['over a comment', 'half_adder u1 (| /* later */ );'],
    ['in front of the name', 'half_adder| u1 (.a(clk));'],
    ['for a module with another case', 'Half_Adder|'],
    ['for the module itself', 'top|'],
    ['for a longer name', 'half_adder_x|'],
    ['for a module that is not in the project', 'missing|'],
    ['on the right of an assignment', 'assign LEDR = half_adder|'],
  ])('%s', (_where, items) => expect(offerFor(items)).toBeUndefined());

  test('outside a module', () => {
    expect(instanceOffer(placeIn('half_adder|'))).toBeUndefined();
  });

  test('in the header of a module', () => {
    expect(instanceOffer(placeIn('module top (\n    half_adder|\n);\nendmodule'))).toBeUndefined();
  });
});

describe('the parameters', () => {
  const BOTH = `    counter #(
        .WIDTH (|),
        .STEP  ()
    ) u1 (
        .clk    (),
        .nibble (),
        .q      (),
        .io     ()
    );`;

  test('are a second choice', () => {
    expect(labels('counter u1|')).toEqual(['Ports of counter', 'Parameters and ports of counter']);
  });

  test.each(['counter|', 'counter u1|', 'counter u1 (|', 'counter u1 (|);'])('are written in front of the name from %j', (typed) => {
    expect(written(`    ${typed}`, 1)).toBe(BOTH);
  });

  test.each(['counter #|', 'counter #(|', 'counter #(|)', 'counter #(|) u1', 'counter #(|) u1;'])('are the only choice from %j', (typed) => {
    expect(written(`    ${typed}`)).toBe(BOTH);
  });

  test('alone, where the ports are connected', () => {
    expect(written('    counter #(|) u1 (.clk(clk));')).toBe('    counter #(\n        .WIDTH (|),\n        .STEP  ()\n    ) u1 (.clk(clk));');
  });

  test('give a name to an instance without one', () => {
    expect(written('    counter #(|) (.clk(clk));')).toBe('    counter #(\n        .WIDTH (|),\n        .STEP  ()\n    ) u1 (.clk(clk));');
  });

  test('keep the name on the next line', () => {
    expect(written('    counter #(|)\n        u7;')).toBe(BOTH.replace('u1', 'u7'));
    expect(written('    counter #(|)\n        u7')).toBe(BOTH.replace('u1', 'u7'));
  });

  test('set by hand are kept', () => {
    expect(labels('counter #(.WIDTH(4)) u1 (|')).toEqual(['Ports of counter']);
  });

  test('set by position are kept', () => {
    expect(written('    counter #(4) u1 (|')).toContain('    counter #(4) u1 (\n');
  });

  test('with a string are kept', () => {
    const others = { 'rom.v': 'module rom #(parameter FILE = "") (input a); endmodule' };
    expect(itemsAfter(placeIn(inModule('rom #(.FILE("x")) u1 (|'), others), offerFor('rom #(.FILE("x")) u1 (|', others))).toBe('rom #(.FILE("x")) u1 (\n    .a (|)\n);');
  });

  test('not after a delay', () => {
    expect(offerFor('counter #|5 u1 (clk);')).toBeUndefined();
  });
});

test('a module without ports, such as a testbench, is not offered', () => {
  expect(offerFor('timer #(|)', { 'a.v': 'module timer #(parameter T = 1) (); endmodule' })).toBeUndefined();
});

test('a module in two files is offered from each', () => {
  const others = { 'a.v': 'module twin (input x); endmodule', 'b.v': 'module twin (input y); endmodule' };
  expect(offerFor('twin|', others)?.options.map(({ detail }) => detail)).toEqual(['a.v', 'b.v']);
});
