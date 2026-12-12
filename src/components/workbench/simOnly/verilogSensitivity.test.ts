// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { EMPTY_OVERRIDES } from '../tbDetect/types';
import { findingDiagnostics } from './findingDiagnostics';
import { checkOf, source, viewOf } from './simOnly.testSupport';

/** A module with the declarations and blocks of `body`. */
const module = (body: string): string =>
  `module t(input a, b, c, clk, input [1:0] s, input [3:0] v, output reg y, output reg z);\n${body}\nendmodule\n`;

const findingsIn = (body: string) => checkOf([source('t.v', module(body))]).findings;
/** The missing signals of each list, as `line: names`. */
const missingIn = (body: string): string[] =>
  findingsIn(body).flatMap((f) => (f.sensitivity ? [`${f.line}: ${f.sensitivity.missing.join(' ')}`] : []));

const warningsIn = (body: string) => {
  const files = [source('t.v', module(body))];
  return findingDiagnostics(checkOf(files).findings, { analysis: viewOf(files).raw, overrides: EMPTY_OVERRIDES, files });
};

describe('a signal the block uses and its list lacks', () => {
  test.each([
    ['in a value', 'always @(a) y = a & b;', '2: b'],
    ['in a condition', 'always @(a or b) if (c) y = a; else y = b;', '2: c'],
    ['in a case selector', 'always @(a, b) case (s) 0: y = a; default: y = b; endcase', '2: s'],
    ['in a case branch only', 'always @(s) case (s) 0: y = a; default: y = b; endcase', '2: a b'],
    ['as an index', 'always @(v) y = v[s];', '2: s'],
    ['in a nonblocking assignment', 'always @(a) y <= a ^ c;', '2: c'],
    ['in a concatenation that is assigned', 'always @(a) {y, z} = {a, b};', '2: b'],
    ['in a begin with a name', 'always @(a) begin : mix\n  y = a;\n  z = b;\nend', '2: b'],
    ['a wire of the module', 'wire w;\nassign w = b & c;\nalways @(a) y = a | w;', '4: w'],
    ['a register of another block', 'reg r;\nalways @(posedge clk) r <= b;\nalways @(a) y = a | r;', '4: r'],
  ])('%s', (_label, body, missing) => {
    expect(missingIn(body)).toEqual([missing]);
  });
});

describe('a list that lacks nothing', () => {
  test.each([
    ['every signal listed', 'always @(a or b) y = a & b;'],
    ['a star', 'always @(*) y = a & b;'],
    ['a star without parentheses', 'always @* y = a & b;'],
    ['always_comb', 'always_comb y = a & b;'],
    ['a clocked block', 'always @(posedge clk) y <= a & b;'],
    ['one bit listed', 'always @(v[0] or a) y = v[0] & a;'],
    ['a value the block computes first', 'reg tmp;\nalways @(a or b) begin tmp = a & b; y = ~tmp; end'],
    ['a value computed in a case branch', 'reg tmp;\nalways @(s or a) begin case (s) 0: tmp = a; default: tmp = 0; endcase y = tmp; end'],
    ['a loop variable', 'integer i;\nalways @(v) begin y = 0; for (i = 0; i < 4; i = i + 1) y = y ^ v[i]; end'],
    ['a parameter', 'parameter P = 1;\nlocalparam L = 2;\nalways @(a) y = a ? P : L;'],
    ['digits that look like a name', "always @(v) y = v == 4'hb;"],
    ['a constant wire', "wire k;\nassign k = 1'b1;\nalways @(a) y = a & k;"],
    ['a wire declared with a constant', "wire k = 1'b1;\nalways @(a) y = a & k;"],
    ['a register only set in initial', 'reg k;\ninitial k = 1;\nalways @(a) y = a & k;'],
    ['an array of words', 'reg [3:0] rom [0:3];\ninitial $readmemh("rom.hex", rom);\nalways @(s) {y, z} = rom[s];'],
    ['a function call', 'function inv(input x); inv = ~x; endfunction\nalways @(a) y = inv(a);'],
    ['a printed value', 'always @(a) begin y = a; $display("%b", b); end'],
    ['a clocked block in the other arm of a generate', 'parameter P = 1;\ngenerate if (P == 1) always @(a) y = a;\nelse always @(posedge clk) y = a; endgenerate'],
    ['a comment', 'always @(a) y = a; // not b'],
    ['nothing assigned', 'always @(a) $display("%b", b);'],
  ])('%s', (_label, body) => {
    expect(missingIn(body)).toEqual([]);
  });
});

describe('one mistake, one message', () => {
  test('a clock without its posedge asks for the edge only', () => {
    expect(warningsIn('always @(clk) y <= a;').map((w) => w.advice?.headline)).toEqual([
      '`clk` needs `posedge`: without it, this block runs at both edges of the clock.',
    ]);
  });

  test('a counter without a clock asks for one only', () => {
    expect(missingIn('always @(a) y <= y ^ b;')).toEqual([]);
  });
});

describe('the message', () => {
  test('names the signal and the fix', () => {
    expect(warningsIn('always @(a) y = a & b;')[0].advice?.headline).toBe('`b` is used here but missing in `@( … )`: write `always @(*)`.');
  });

  test('names several signals', () => {
    expect(warningsIn('always @(a) y = a & b & c;')[0].advice?.headline).toBe('`b` and `c` are used here but missing in `@( … )`: write `always @(*)`.');
  });

  test('counts the rest of a long list', () => {
    expect(warningsIn('always @(a) y = a & b & c & s[0] & v[0];')[0].advice?.headline).toContain('`b`, `c`, `s` and 1 more');
  });

  test('explains what the simulator does', () => {
    expect(warningsIn('always @(a) y = a & b;')[0].message).toContain('when it changes, `y` keeps its old value.');
  });

  test('keeps the design on the board', () => {
    expect(checkOf([source('t.v', module('always @(a) y = a & b;'))]).groups.byFile.get('t.v')).toBe('rtl');
  });
});

test('a clock without its posedge is found when only case branches assign', () => {
  expect(findingsIn('always @(clk) case (s) 0: y <= a; default: y <= b; endcase').map((f) => f.register?.kind)).toEqual(['missing-edge']);
});
