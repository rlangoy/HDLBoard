// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { fixtureBytes, fixtureText } from './fixtures.testSupport';
import { parseGhw } from './ghwParser';
import type { RunWaveStatus } from './model';
import { NothingHappened } from './NothingHappened';
import { endedAtOnce, NO_CHANGE_NOTE, nothingChanged, testLanguage } from './quietRun';
import { VcdParser } from './vcdParser';
import { notesFor } from './WaveNotes';
import { INITIAL_WAVE_STATE, withRunEnd } from './waveState';

/** GHDL's recording of a testbench that only calls `std.env.finish`. */
const ghdl = (status: RunWaveStatus = 'complete') => parseGhw(fixtureBytes('ends_at_once.ghw'), status);
const vcd = (text: string) => {
  const parser = new VcdParser();
  parser.push(text);
  return parser.finish('complete');
};
/** Icarus's recording of `initial $finish;`. */
const icarus = () => vcd(fixtureText('icarus_ends_at_once.vcd'));
const busy = () => vcd(fixtureText('icarus_counter.vcd'));
const WAITED_FS = 100_000_000;

describe('a testbench that ends at 0 ns', () => {
  test('is recognised in a GHDL recording', () => {
    expect(endedAtOnce(ghdl(), {})).toBe(true);
  });

  test('is recognised in an Icarus recording', () => {
    expect(endedAtOnce(icarus(), {})).toBe(true);
  });

  test('a run with time in it is drawn', () => {
    expect(endedAtOnce(busy(), {})).toBe(false);
  });

  test('a check that failed at 0 ns is drawn, with its error', () => {
    expect(endedAtOnce(ghdl(), { firstError: { fs: 0, text: 'f is wrong' } })).toBe(false);
  });

  test('a run that was stopped keeps its own note', () => {
    expect(endedAtOnce(ghdl('timeout'), {})).toBe(false);
  });

  test('the advice is in the testbench’s language', () => {
    expect(renderToStaticMarkup(createElement(NothingHappened, { language: 'verilog' }))).toContain('#10;');
  });
});

describe('a run in which no signal changes', () => {
  test('is recognised when time passed', () => {
    expect(nothingChanged(withRunEnd(ghdl(), WAITED_FS))).toBe(true);
  });

  test('a run with changes is not one', () => {
    expect(nothingChanged(busy())).toBe(false);
  });

  test('gets a note above its flat traces', () => {
    expect(notesFor(INITIAL_WAVE_STATE, withRunEnd(ghdl(), WAITED_FS))).toEqual([NO_CHANGE_NOTE]);
  });
});

describe('the testbench’s language', () => {
  test('comes from its file, also when GHDL wrote a VCD', () => {
    expect(testLanguage(icarus(), 'inv_tb.vhd')).toBe('vhdl');
  });

  test('comes from the format when the file is not known', () => {
    expect(testLanguage(icarus(), undefined)).toBe('verilog');
  });
});
