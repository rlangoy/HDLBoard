// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { describe, test } from 'node:test';
import type { RunPlan, SimEngine } from '../engines/types.js';
import type { ServerFrame } from '../protocol.js';
import { SynthSlots } from '../synthCheck.js';
import { lastInputFs, SessionValues, type FailedRun } from './sessionValues.js';
import { exitedAsARun, judge, stoppedTheSame, type PassResult, type StoppedRun } from './valuesRun.js';
import { VcdLastValues } from './vcdLastValues.js';
import { VALUES_BUSY_TEXT, VALUES_UART_TEXT } from './valuesText.js';

const REPORT = { line: 'top.vhd:12:9:@28005us:(assertion failure): antall out of range', shown: true, stops: true };

/** An engine whose replay is never started by these tests: they end before it would be. */
function engine(): SimEngine & { launched: number } {
  const fake = { language: 'vhdl', launched: 0, startValuesRun: () => { fake.launched++; throw new Error('not in this test'); } };
  return fake as unknown as SimEngine & { launched: number };
}

const PLAN = { mode: 'batch', dir: '.', runTarget: 'tb' } as RunPlan;

function session(slots = new SynthSlots(2)) {
  const sent: ServerFrame[] = [];
  const values = new SessionValues({ send: (frame) => sent.push(frame), timeoutMs: 1000, slots });
  values.enabled = true;
  const verbs = () => sent.map((frame) => (frame.verb === 'LOG' ? `LOG ${frame.text}` : frame.verb));
  return { values, verbs };
}

const failed = (overrides: Partial<FailedRun> = {}): FailedRun => ({ engine: engine(), plan: PLAN, report: REPORT, hadUartInput: false, ...overrides });

describe('a session and the values at a runtime error', () => {
  test('a run that read RS232 input is announced, then said to have none', async () => {
    const { values, verbs } = session();
    values.start(failed({ hadUartInput: true }));
    await nextTurn();
    assert.deepEqual(verbs(), ['VALUES-PENDING', `LOG ${VALUES_UART_TEXT}`, 'VALUES-NONE']);
  });

  test('with every replay slot taken, the server is busy', async () => {
    const { values, verbs } = session(new SynthSlots(0));
    values.start(failed());
    await nextTurn();
    assert.deepEqual(verbs(), ['VALUES-PENDING', `LOG ${VALUES_BUSY_TEXT}`, 'VALUES-NONE']);
  });

  test('a run that stops before the replay starts, never starts it', async () => {
    const { values, verbs } = session();
    const run = failed();
    values.start(run);
    values.cancel();
    await nextTurn();
    assert.deepEqual({ sent: verbs(), launched: (run.engine as SimEngine & { launched: number }).launched }, { sent: ['VALUES-PENDING'], launched: 0 });
  });

  test('a Stop or Reset during the replay ends it with VALUES-NONE, once', async () => {
    const { values, verbs } = session();
    values.start(failed());
    values.withdraw();
    values.withdraw();
    await nextTurn();
    assert.deepEqual(verbs(), ['VALUES-PENDING', 'VALUES-NONE']);
  });

  test('a Stop or Reset with no replay under way says nothing', () => {
    const { values, verbs } = session();
    values.withdraw();
    assert.deepEqual(verbs(), []);
  });

  for (const [name, change] of [
    ['an older client', (values: SessionValues) => { values.enabled = false; }],
    ['a closed session', (values: SessionValues) => values.close()],
  ] as const) {
    test(`${name} gets nothing`, async () => {
      const { values, verbs } = session();
      change(values);
      values.start(failed());
      await nextTurn();
      assert.deepEqual(verbs(), []);
    });
  }

  for (const [name, report] of [
    ['a crash', null],
    ['a report that lets the run go on', { ...REPORT, stops: false }],
  ] as const) {
    test(`${name} is not replayed`, async () => {
      const { values, verbs } = session();
      values.start(failed({ report }));
      await nextTurn();
      assert.deepEqual(verbs(), []);
    });
  }
});

describe('whether a pass of the replay ended as a run does', () => {
  const exit = (code: number | null, signal: NodeJS.Signals | null = null, stderr = '') => ({ code, signal, stderr });

  test('at its stop time, or on its own report', () => {
    assert.deepEqual([exitedAsARun(exit(0), null), exitedAsARun(exit(1), REPORT)], [true, true]);
  });

  test('not with an error and no report, nor killed, nor crashed after its report', () => {
    const crashes = [exitedAsARun(exit(1), null), exitedAsARun(exit(null, 'SIGKILL'), REPORT), exitedAsARun(exit(0xc0000005), REPORT), exitedAsARun(exit(1, null, 'Segmentation fault'), REPORT)];
    assert.deepEqual(crashes, [false, false, false, false]);
  });
});

describe('the values of the replay', () => {
  function pass(exitedCleanly: boolean): PassResult {
    const vcd = new VcdLastValues();
    vcd.push(['$scope module tb $end', '$var integer 32 ! count $end', '$upscope $end', '$enddefinitions $end', '#0', 'b11 !', '#30', ''].join('\n'));
    return { timedOut: false, exitedCleanly, drained: true, vcd, output: { report: REPORT, lines: [] } as unknown as PassResult['output'] };
  }
  const run: StoppedRun = { engine: engine(), plan: PLAN, report: REPORT };

  test('are kept when it stopped as the run did', () => {
    assert.equal(judge(run, pass(true), []).ok, true);
  });

  test('are not, when it crashed after the same report', () => {
    assert.deepEqual(judge(run, pass(false), []), { ok: false, failure: 'failed' });
  });
});

describe('the last logged input', () => {
  test('is the last whole line, in fs', () => {
    assert.equal(lastInputFs('0 0 1111\n27 500 1110\n'), 27_000_500_000_000n);
  });

  test('is none in an empty or missing log', () => {
    assert.deepEqual([lastInputFs(''), lastInputFs(undefined)], [undefined, undefined]);
  });
});

describe('whether the replay stopped as the run did', () => {
  const board = (heartbeatMs: number, lastInput?: bigint): StoppedRun => ({ engine: engine(), plan: { ...PLAN, mode: 'board' }, report: REPORT, heartbeatMs, lastInputFs: lastInput });
  const MS = 1_000_000_000_000n;

  test('a testbench with the same report did', () => {
    assert.equal(stoppedTheSame({ engine: engine(), plan: PLAN, report: REPORT }, REPORT, undefined), true);
  });

  test('a report that differs only in the program that wrote it is the same', () => {
    const run = { engine: engine(), plan: PLAN, report: { ...REPORT, line: 'C:\\s\\hdl_board_tb.exe:error: bound check failure' } };
    assert.equal(stoppedTheSame(run, { ...REPORT, line: 'ghdl:error: bound check failure' }, undefined), true);
  });

  test('another report did not', () => {
    assert.equal(stoppedTheSame({ engine: engine(), plan: PLAN, report: REPORT }, { ...REPORT, line: 'tb.vhd:1:1:@0ms:(report failure): other' }, undefined), false);
  });

  test('a board run stops after its last input and at or after its last heartbeat', () => {
    const run = board(28, 27n * MS);
    assert.deepEqual(
      [stoppedTheSame(run, REPORT, 28n * MS + 5n), stoppedTheSame(run, REPORT, 26n * MS), stoppedTheSame(board(30), REPORT, 28n * MS), stoppedTheSame(run, REPORT, undefined)],
      [true, false, false, false],
    );
  });
});
