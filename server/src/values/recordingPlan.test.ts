// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { recordingPlan, waveLineKey, type SurveyResult } from './recordingPlan.js';

/** A board run's survey of 1 ms: the testbench's clock, the design's 50 MHz clock, a slow counter, generates. */
const SURVEY: SurveyResult = {
  waveLines: ['$ version 1.1', '', '# Signals in entities :', '/hdl_board_tb/clk_sig', '/hdl_board_tb/uut/clock_50', '/hdl_board_tb/uut/antall', '/hdl_board_tb/uut/gen/g', '/hdl_board_tb/uut/gen/g', '/hdl_board_tb/uut/r'],
  changes: new Map([
    ['clk_sig', 100_000],
    ['uut.clock_50', 100_000],
    ['uut.antall', 3],
    ['uut.gen(0).g', 10],
    ['uut.gen(1).g', 10],
  ]),
  surveyedMs: 1,
};

describe('the signals a replay records', () => {
  test('a long board run leaves its clock out, and keeps the rest of the design', () => {
    assert.deepEqual(recordingPlan(SURVEY, { root: 'uut', durationMs: 900 }), {
      waveOptions: '$ version 1.1\n/hdl_board_tb/uut/antall\n/hdl_board_tb/uut/gen/g\n/hdl_board_tb/uut/r\n',
      fast: ['uut.clock_50'],
    });
  });

  test('a short one records everything in the design', () => {
    assert.deepEqual(recordingPlan(SURVEY, { root: 'uut', durationMs: 40 }).fast, []);
  });

  test('a generate is left out in all its iterations, as the wave option file names them together', () => {
    const plan = recordingPlan(SURVEY, { root: 'uut', durationMs: 900, budget: 1000 });
    assert.deepEqual(plan, { waveOptions: '$ version 1.1\n/hdl_board_tb/uut/r\n', fast: ['uut.clock_50', 'uut.antall', 'uut.gen(0).g', 'uut.gen(1).g'] });
  });

  test('a testbench run records the whole testbench', () => {
    const plan = recordingPlan({ ...SURVEY, waveLines: ['/count_tb/count', '/count_tb/dut/x'], changes: new Map([['count', 3]]) }, { root: '', durationMs: 1 });
    assert.equal(plan.waveOptions, '$ version 1.1\n/count_tb/count\n/count_tb/dut/x\n');
  });

  test('a wave option line as a path below the testbench', () => {
    assert.deepEqual(['/tb/uut/Gen/x', '# Signals', '/tb'].map(waveLineKey), ['uut.gen.x', undefined, undefined]);
  });
});
