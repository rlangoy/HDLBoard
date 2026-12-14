// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { applyOffer } from '../codeCompletion/applyOffer.testSupport';
import type { CodePlace, CompletionOffer } from '../codeCompletion/completionOffer';
import type { VhdlFile } from '../files';

const CARET = '|';

export const HALF_ADDER = `module half_adder (input a, b, output sum, cout);
    assign sum = a ^ b;
    assign cout = a & b;
endmodule
`;

export const COUNTER = `module counter #(
    parameter WIDTH = 8,
    parameter STEP = 1
) (
    input clk,
    input [3:0] nibble,
    output reg [WIDTH-1:0] q,
    inout io
);
endmodule
`;

const file = (name: string, content: string): VhdlFile => ({ id: name, name, folder: 'verilog', content });

/** The place the `|` in `marked` shows, in a project with the modules to instantiate. */
export function placeIn(marked: string, others: Readonly<Record<string, string>> = { 'half_adder.v': HALF_ADDER, 'counter.v': COUNTER }): CodePlace {
  const caret = marked.indexOf(CARET);
  const text = marked.replace(CARET, '');
  return { text, caret, fileId: 'top.v', files: [file('top.v', text), ...Object.entries(others).map(([name, content]) => file(name, content))] };
}

const HEADER = `module top (input clk, input [9:0] SW, output [9:0] LEDR, output reg [6:0] HEX0);
`;

/** `items` in a module with board-like ports, after `declarations`. */
export function inModule(items: string, declarations = ''): string {
  return `${HEADER}${declarations}\n// items\n${items}\nendmodule\n`;
}

/** The items of `inModule`, with the caret as `|`, after option `index` is written. */
export function itemsAfter(place: CodePlace, offer: CompletionOffer | undefined, index = 0): string {
  const { text, caret } = applyOffer(place, offer, index);
  const marked = `${text.slice(0, caret)}${CARET}${text.slice(caret)}`;
  return marked.slice(marked.indexOf('// items\n') + '// items\n'.length, marked.lastIndexOf('\nendmodule'));
}
