// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The session's side of the waveform (docs/waveform_viewer_spec.md § 7.4, § 7.5) with a
 * fake engine: which frames a run sends, when the file is offered, and when it goes.
 */

import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { PrepareRequest, RunPlan, SimEngine } from '../engines/types.js';
import type { ServerFrame } from '../protocol.js';
import type { BatchResult } from '../runtime.js';
import { Session } from '../session.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const verbs = (frames: readonly ServerFrame[]) => frames.map((frame) => frame.verb);
const FILES = [{ name: 'tb.vhdl', content: '' }];

interface FakeRun {
  readonly dir: string;
  readonly waveFile: string | undefined;
  finish(result: Partial<BatchResult>): void;
  /** A line of the simulator's output. */
  print(line: string): void;
  killed: boolean;
}

/** An engine that plans a batch run (with a waveform when asked) and lets the test end it. */
function waveEngine(content = 'wave data') {
  const runs: FakeRun[] = [];
  const requests: PrepareRequest[] = [];
  const engine: SimEngine = {
    language: 'vhdl',
    prepare: async (request) => {
      requests.push(request);
      const plan: RunPlan = {
        mode: 'batch',
        dir: request.dir,
        runTarget: 'tb',
        timing: { pollIntervalNs: 1, minDwellNs: 1 },
        pacing: 'stdin',
        messages: [],
        ...(request.wave === undefined ? {} : { wave: { format: request.wave.vhdlFormat } }),
      };
      return { ok: true, plan };
    },
    startBoardRun: () => assert.fail('batch runs only'),
    startBatchRun: (plan, { waveFile, onOutput }) => {
      if (waveFile !== undefined) writeFileSync(join(plan.dir, waveFile), content);
      let settleRun!: (result: BatchResult) => void;
      const done = new Promise<BatchResult>((resolve) => (settleRun = resolve));
      const run: FakeRun = {
        dir: plan.dir,
        waveFile,
        killed: false,
        finish: (result) => settleRun({ code: 0, timedOut: false, stderr: '', ...result }),
        print: (line) => onOutput(line),
      };
      runs.push(run);
      return {
        kill: () => {
          run.killed = true;
          run.finish({ code: null });
        },
        done,
      };
    },
  };
  return { engine, runs, requests };
}

function session(options: ConstructorParameters<typeof Session>[2] = {}) {
  const frames: ServerFrame[] = [];
  const chunks: Buffer[] = [];
  const fake = waveEngine();
  const s = new Session((frame) => frames.push(frame), () => fake.engine, { sendBinary: (c) => chunks.push(c), vhdlWaveFormat: 'ghw', ...options });
  return { s, frames, chunks, ...fake };
}

describe('recording a waveform', () => {
  test('off by default: no WAVE frames, nothing asked of the engine (NFR-5)', async () => {
    const { s, frames, runs, requests } = session();
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({});
    await settle();
    s.destroy();
    assert.equal(requests[0].wave, undefined);
    assert.equal(runs[0].waveFile, undefined);
    assert.deepEqual(verbs(frames), ['READY', 'DONE']);
  });

  test('on: WAVE-READY before DONE, then the file on WAVE-GET', async () => {
    const { s, frames, chunks, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    assert.equal(runs[0].waveFile, 'wave-1.ghw');
    runs[0].finish({});
    await settle();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'DONE']);
    assert.deepEqual(frames[1], { verb: 'WAVE-READY', run: 1, format: 'ghw', bytes: 9, status: 'complete' });

    await s.handleWaveGet(1);
    s.destroy();
    assert.deepEqual(verbs(frames).slice(3), ['WAVE-BEGIN', 'WAVE-END']);
    assert.equal(gunzipSync(Buffer.concat(chunks)).toString(), 'wave data');
  });

  test("WAVE-READY names the run's latest time when its output named one (impl_testbench_run_fixes § 3)", async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].print('tb.vhd:12:5:@100ms:(report note): checking');
    runs[0].print('simulation finished @300ms');
    runs[0].finish({});
    await settle();
    assert.deepEqual(frames.find((f) => f.verb === 'WAVE-READY'), { verb: 'WAVE-READY', run: 1, format: 'ghw', bytes: 9, status: 'complete', endFs: 300e12 });

    // The next run starts again from nothing: a run whose output names no time offers none.
    await s.handleRun(FILES, 'tb.vhdl');
    runs[1].print('plain output');
    runs[1].finish({});
    await settle();
    s.destroy();
    assert.deepEqual(frames.filter((f) => f.verb === 'WAVE-READY').at(-1), { verb: 'WAVE-READY', run: 2, format: 'ghw', bytes: 9, status: 'complete' });
  });

  test('a VCD keeps its own end: no end time is offered with it', async () => {
    const { s, frames, runs } = session({ vhdlWaveFormat: 'vcd' });
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].print('simulation finished @300ms');
    runs[0].finish({});
    await settle();
    s.destroy();
    assert.deepEqual(frames.find((f) => f.verb === 'WAVE-READY'), { verb: 'WAVE-READY', run: 1, format: 'vcd', bytes: 9, status: 'complete' });
  });

  test("a replaced run's late output does not reach the next run's end time", async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].print('simulation finished @9ms'); // the first run, killed, still printing
    runs[1].print('simulation finished @2ms');
    runs[1].finish({});
    await settle();
    s.destroy();
    const offers = frames.filter((f) => f.verb === 'WAVE-READY');
    assert.deepEqual(offers, [{ verb: 'WAVE-READY', run: 2, format: 'ghw', bytes: 9, status: 'complete', endFs: 2e12 }]);
  });

  test('Reset starts the end time over: only the restarted run’s own lines count', async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].print('simulation finished @5ms');
    s.handleReset();
    runs[0].print('simulation finished @9ms'); // the run Reset killed, still printing
    runs[1].print('tb.vhd:3:1:@1ms:(report note): restarted');
    runs[1].finish({});
    await settle();
    s.destroy();
    const offers = frames.filter((f) => f.verb === 'WAVE-READY');
    assert.equal(offers.length, 1);
    assert.equal((offers[0] as { endFs?: number }).endFs, 1e12);
  });

  test('Stop offers the time seen before it, and nothing the dying run prints after', async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].print('tb.vhd:3:1:@1ms:(report note): one');
    s.handleStop();
    runs[0].print('simulation finished @9ms');
    await settle();
    s.destroy();
    assert.deepEqual(frames.find((f) => f.verb === 'WAVE-READY'), { verb: 'WAVE-READY', run: 1, format: 'ghw', bytes: 9, status: 'stopped', endFs: 1e12 });
  });

  /** A session whose run 1 has finished and offers its waveform. */
  async function withRecordedWave(check: (recorded: ReturnType<typeof session>) => Promise<void>) {
    const recorded = session();
    try {
      recorded.s.handleWave(true);
      await recorded.s.handleRun(FILES, 'tb.vhdl');
      recorded.runs[0].finish({});
      await settle();
      await check(recorded);
    } finally {
      recorded.s.destroy();
    }
  }
  const transfersStarted = (frames: ServerFrame[]) => frames.filter((f) => f.verb === 'WAVE-BEGIN').length;

  // The page gave up on the first (a new view, then Download): the second must not join it halfway.
  test('a second request for a waveform being sent gets it whole, with its own WAVE-BEGIN', () =>
    withRecordedWave(async ({ s, frames }) => {
      await Promise.all([s.handleWaveGet(1), s.handleWaveGet(1)]);
      assert.equal(transfersStarted(frames), 2);
    }));

  test('the second transfer begins only once the first has ended: their frames never mix', () =>
    withRecordedWave(async ({ s, frames }) => {
      await Promise.all([s.handleWaveGet(1), s.handleWaveGet(1)]);
      assert.deepEqual(verbs(frames).filter((verb) => verb.startsWith('WAVE-') && verb !== 'WAVE-READY'), ['WAVE-BEGIN', 'WAVE-END', 'WAVE-BEGIN', 'WAVE-END']);
    }));

  test('a request after the transfer ended sends it again', () =>
    withRecordedWave(async ({ s, frames }) => {
      await s.handleWaveGet(1);
      await s.handleWaveGet(1);
      assert.equal(transfersStarted(frames), 2);
    }));

  test('a failing testbench still offers its waveform as complete', async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({ code: 1, stderr: 'assertion failure' });
    await settle();
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'ERROR']);
    assert.equal((frames[1] as { status: string }).status, 'complete');
  });

  test('Stop offers what was recorded, as stopped', async () => {
    const { s, frames } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    s.handleStop();
    await settle();
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'DONE']);
    assert.equal((frames[1] as { status: string }).status, 'stopped');
  });

  test('WAVE-GET before the run ends, or for an older run, is WAVE-NONE', async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    await s.handleWaveGet(1);
    runs[0].finish({});
    await settle();
    await s.handleRun(FILES, 'tb.vhdl');
    runs[1].finish({});
    await settle();
    await s.handleWaveGet(1);
    s.destroy();
    assert.deepEqual(frames[1], { verb: 'WAVE-NONE', run: 1 });
    assert.deepEqual(frames[frames.length - 1], { verb: 'WAVE-NONE', run: 1 });
  });

  test('the next run deletes the old file and names its own', async () => {
    const { s, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({});
    await settle();
    const first = join(runs[0].dir, runs[0].waveFile ?? assert.fail('the first run recorded no waveform'));
    assert.ok(existsSync(first));
    await s.handleRun(FILES, 'tb.vhdl');
    assert.equal(existsSync(first), false);
    assert.equal(runs[1].waveFile, 'wave-2.ghw');
    s.destroy();
  });

  test('the size guard stops a run whose waveform is too large and says why', async () => {
    const { s, frames, runs } = session({ maxWaveBytes: 4, waveCheckMs: 5 });
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    await wait(40);
    await settle();
    s.destroy();
    assert.equal(runs[0].killed, true);
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'DONE']);
    assert.equal((frames[1] as { status: string }).status, 'size-limit');
    assert.match((frames[2] as { text: string }).text, /too large/);
    assert.deepEqual(frames[3], { verb: 'DONE', reason: 'stopped' });
  });

  test('a timed-out run offers its waveform as timeout', async () => {
    const { s, frames, runs } = session();
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({ code: null, timedOut: true });
    await settle();
    s.destroy();
    assert.equal((frames[1] as { status: string }).status, 'timeout');
  });
});
