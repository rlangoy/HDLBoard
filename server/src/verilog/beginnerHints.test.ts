// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_BOARD_IO } from '../engines/boardPorts.js';
import { boardRunPortHints, misspelledPortHints, moduleDeclarationHint, type TopOnBoard } from './beginnerHints.js';
import type { Port } from './ports.js';

const input = (name: string): Port => ({ name, width: 10, direction: 'input' });
const output = (name: string): Port => ({ name, width: 10, direction: 'output' });

/** `module demo` with one port per line, from line 2 on. */
function topWith(ports: readonly Port[], connected: ReadonlySet<string> = new Set()): TopOnBoard {
  const content = ['module demo (', ...ports.map((port) => `  ${port.direction} ${port.name},`), ');', 'endmodule'].join('\n');
  return { ports, board: DEFAULT_BOARD_IO, connected, file: { name: 'demo.v', content }, module: 'demo' };
}

describe('misspelledPortHints', () => {
  test('names the unused board input, and the line of the port', () => {
    assert.deepEqual(misspelledPortHints(topWith([output('LEDR'), input('SWW')])), [
      'Warning: `SWW` (demo.v, line 3) is not a board input — did you mean `SW`? The board does not drive this input, so its value is unknown.',
    ]);
  });

  test('names the unused board output', () => {
    assert.match(misspelledPortHints(topWith([output('LED')]))[0], /`LED` \(demo\.v, line 2\).*`LEDR`\? The board does not show this output\./);
  });

  test('finds a missing active-low suffix', () => {
    assert.match(misspelledPortHints(topWith([input('KEY')]))[0], /did you mean `KEY_N`/);
  });

  test('does not guess a board pin for a selector', () => {
    assert.deepEqual(misspelledPortHints(topWith([input('sel')])), []);
  });

  test('does not suggest a pin already declared with another case', () => {
    assert.deepEqual(misspelledPortHints(topWith([input('SWW'), input('sw')])), []);
  });

  test('leaves the serial pins alone', () => {
    assert.deepEqual(misspelledPortHints(topWith([input('SWW')], new Set(['SWW']))), []);
  });

  test('leaves a one-letter name alone', () => {
    assert.deepEqual(misspelledPortHints(topWith([input('s')])), []);
  });
});

describe('boardRunPortHints', () => {
  test('names the board clock for an unconnected clock', () => {
    assert.deepEqual(boardRunPortHints(topWith([input('clk')])), [
      "Warning: `clk` (demo.v, line 2) is not a board input. The board does not drive this input, so its value is unknown. The board's clock is named `CLOCK_50`.",
    ]);
  });

  test('lists the board inputs for another unconnected input', () => {
    assert.match(boardRunPortHints(topWith([input('reset')]))[0], /The board's inputs are `CLOCK_50`, .*`SW`/);
  });

  test('says nothing about an output of the design itself', () => {
    assert.deepEqual(boardRunPortHints(topWith([output('carry')])), []);
  });

  test('says nothing about a design with board ports only', () => {
    assert.deepEqual(boardRunPortHints(topWith([input('SW'), output('LEDR')])), []);
  });
});

describe('moduleDeclarationHint', () => {
  test('locates an uppercase module keyword', () => {
    assert.match(moduleDeclarationHint('Module demo();', 'demo.v') ?? '', /^demo\.v:1: error: .*"Module".*"module"/);
  });

  test('gives a commented typo no correction', () => {
    assert.equal(moduleDeclarationHint('/*\nmodul demo();\n*/', 'demo.v'), undefined);
  });

  test('explains a module name that starts with a digit', () => {
    assert.match(moduleDeclarationHint('\nmodule 4bit (input a);', 'demo.v') ?? '', /^demo\.v:2: error: `4bit` is not a valid module name/);
  });

  test('recognizes VHDL in a Verilog file', () => {
    assert.match(moduleDeclarationHint('entity demo is\nend;', 'demo.v') ?? '', /^demo\.v:1: error: This is VHDL code/);
  });

  test('has nothing to say about a file of macros', () => {
    assert.equal(moduleDeclarationHint('`define WIDTH 8\n', 'demo.v'), undefined);
  });
});
