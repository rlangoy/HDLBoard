// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The session's side of the waveform (docs/waveform_viewer_spec.md § 7.4, § 7.5) with a
 * fake engine: which frames a run sends, when the file is offered, and when it goes.
 */

import assert from 'node:assert/strict';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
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
  /** The simulator writes `bytes` more of its waveform. */
  grow(bytes: number): void;
  /** The process has exited, but its end is not delivered yet: a kill now comes too late. */
  exited: boolean;
  /**
   * How the process ends when killed; a simulator may handle SIGTERM and exit cleanly. Null:
   * it is still exiting, and its end comes when the test calls `finish`.
   */
  onKill: Partial<BatchResult> | null;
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
        exited: false,
        onKill: { code: null },
        finish: (result) => settleRun({ code: 0, timedOut: false, stderr: '', ...result }),
        print: (line) => onOutput(line),
        grow: (bytes) => {
          if (waveFile !== undefined) appendFileSync(join(plan.dir, waveFile), 'x'.repeat(bytes));
        },
      };
      runs.push(run);
      return {
        kill: () => {
          if (run.exited) return false;
          run.killed = true;
          if (run.onKill !== null) run.finish(run.onKill);
          return true;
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
    assert.match((frames[2] as { text: string }).text, /passed the 4 bytes limit, so the simulation was stopped there/);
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

/** The frames of one kind, as the test reads them. */
const framesOf = <V extends ServerFrame['verb']>(frames: readonly ServerFrame[], verb: V) =>
  frames.filter((f): f is Extract<ServerFrame, { verb: V }> => f.verb === verb);
const NO_TICK = 60_000;

describe('the waveform limit (docs/impl_wave_limit_slider.md)', () => {
  /**
   * One recorded run whose 9-byte waveform is checked against `limit`, with the guard never
   * ticking, for a client that said `hello` (null: no HELLO).
   */
  async function endedRun(limit: number, result: Partial<BatchResult> = {}, hello: string | null = '11') {
    const recorded = session({ maxWaveBytes: limit, waveCheckMs: NO_TICK });
    if (hello !== null) recorded.s.handleHello(hello);
    recorded.s.handleWave(true);
    await recorded.s.handleRun(FILES, 'tb.vhdl');
    recorded.runs[0].finish(result);
    await settle();
    recorded.s.destroy();
    return recorded;
  }

  test('a run that ends between two checks, over its limit, is marked size-limit and still completed', async () => {
    const { frames } = await endedRun(8);
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'DONE']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'size-limit');
    assert.equal(framesOf(frames, 'LOG')[0].text, 'The waveform passed the 8 bytes limit and is marked as too large.');
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'completed' });
  });

  test('a client older than protocol 11 gets such a run as complete, which it does not read as stopped', async () => {
    for (const hello of [null, '10']) {
      const { frames } = await endedRun(8, {}, hello);
      assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'complete', `HELLO ${hello}`);
      assert.match(framesOf(frames, 'LOG')[0].text, /marked as too large/);
      assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'completed' });
    }
  });

  test('a client older than protocol 11 keeps its own outcome for a run that timed out over the limit', async () => {
    const { frames } = await endedRun(8, { code: null, timedOut: true }, '10');
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'timeout');
  });

  test('a waveform exactly at its limit is complete', async () => {
    const { frames } = await endedRun(9);
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'DONE']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'complete');
  });

  test('a timeout over the limit keeps its error, after the note', async () => {
    const { frames } = await endedRun(8, { code: null, timedOut: true });
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'ERROR']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'size-limit');
    assert.match(framesOf(frames, 'ERROR')[0].text, /Simulation exceeded/);
  });

  test('a failing run over the limit keeps its runtime error', async () => {
    const { frames } = await endedRun(8, { code: 1, stderr: 'assertion failure' });
    assert.deepEqual(verbs(frames).slice(0, 3), ['READY', 'WAVE-READY', 'LOG']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'size-limit');
    assert.equal(framesOf(frames, 'ERROR')[0].stage, 'runtime');
    assert.equal(framesOf(frames, 'DONE').length, 0);
  });

  /** A run the guard catches over a 4-byte limit within a few ticks; `prepare` sets up the fake first. */
  async function guardedRun(prepare: (run: FakeRun) => void) {
    const recorded = session({ maxWaveBytes: 4, waveCheckMs: 5 });
    recorded.s.handleHello('11');
    recorded.s.handleWave(true);
    await recorded.s.handleRun(FILES, 'tb.vhdl');
    prepare(recorded.runs[0]);
    await wait(40);
    await settle();
    return recorded;
  }

  test('the guard stops a run even when the simulator then exits cleanly (vvp catches SIGTERM)', async () => {
    const { s, frames } = await guardedRun((run) => (run.onKill = { code: 0 }));
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'DONE']);
    assert.match(framesOf(frames, 'LOG')[0].text, /so the simulation was stopped there/);
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'stopped' });
  });

  test('a guard kill followed by an error exit is the guard’s stop, not a runtime error', async () => {
    const { s, frames } = await guardedRun((run) => (run.onKill = { code: 1, stderr: 'killed' }));
    s.destroy();
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'stopped' });
    assert.equal(framesOf(frames, 'ERROR').length, 0);
  });

  test('a kill after the process exited decides nothing: the run keeps its own outcome', async () => {
    const { s, frames, runs } = await guardedRun((run) => (run.exited = true));
    assert.equal(runs[0].killed, false);
    runs[0].finish({});
    await settle();
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'DONE']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'size-limit');
    assert.match(framesOf(frames, 'LOG')[0].text, /marked as too large/);
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'completed' });
  });

  test('a timeout before the guard’s tick keeps its own error', async () => {
    const { s, frames, runs } = await guardedRun((run) => (run.exited = true));
    runs[0].finish({ code: null, timedOut: true });
    await settle();
    s.destroy();
    assert.match(framesOf(frames, 'ERROR')[0].text, /Simulation exceeded/);
    assert.equal(framesOf(frames, 'DONE').length, 0);
  });

  test('Stop over the limit stays stopped', async () => {
    const { s, frames } = session({ maxWaveBytes: 4, waveCheckMs: NO_TICK });
    s.handleWave(true);
    await s.handleRun(FILES, 'tb.vhdl');
    s.handleStop();
    await settle();
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'DONE']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'stopped');
  });

  test('Stop after the guard’s kill, before the simulator exits, keeps the guard’s outcome', async () => {
    const { s, frames, runs } = await guardedRun((run) => (run.onKill = null));
    assert.equal(runs[0].killed, true);
    assert.deepEqual(verbs(frames), ['READY']);
    s.handleStop();
    runs[0].finish({ code: 0 });
    await settle();
    s.destroy();
    assert.deepEqual(verbs(frames), ['READY', 'WAVE-READY', 'LOG', 'DONE']);
    assert.equal(framesOf(frames, 'WAVE-READY')[0].status, 'size-limit');
    assert.match(framesOf(frames, 'LOG')[0].text, /passed the 4 bytes limit, so the simulation was stopped there/);
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'stopped' });
  });

  test('a guarded run that ended leaves no guard outcome for the next run’s Stop', async () => {
    const { s, frames, runs } = await guardedRun(() => undefined);
    runs[0].finish({ code: 0 });
    await settle();
    await s.handleRun(FILES, 'tb.vhdl');
    s.handleStop();
    await settle();
    s.destroy();
    assert.equal(framesOf(frames, 'WAVE-READY').at(-1)?.status, 'stopped');
  });

  /** The limit `WAVE-READY` names for a version-11 client after one run with `options` and `request`. */
  async function limitOfRun(options: ConstructorParameters<typeof Session>[2], request?: number) {
    const { s, frames, runs } = session({ waveCheckMs: NO_TICK, ...options });
    s.handleHello('11');
    s.handleWave(true);
    if (request !== undefined) s.handleWaveLimit({ ok: true, bytes: request });
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({});
    await settle();
    s.destroy();
    return framesOf(frames, 'WAVE-READY')[0].limit;
  }

  test('a request is honoured up to the allowed ceiling, and clamped to it', async () => {
    assert.equal(await limitOfRun({ maxWaveBytes: 16, maxWaveRequestBytes: 128 }, 64), 64);
    assert.equal(await limitOfRun({ maxWaveBytes: 16, maxWaveRequestBytes: 128 }, 500), 128);
  });

  test('a backend without a ceiling honours no request above its server limit', async () => {
    assert.equal(await limitOfRun({ maxWaveBytes: 16 }, 500), 16);
    assert.equal(await limitOfRun({ maxWaveBytes: 16 }, 10), 10);
  });

  test('without a request, a run gets the server limit, never above the ceiling', async () => {
    assert.equal(await limitOfRun({ maxWaveBytes: 16, maxWaveRequestBytes: 128 }), 16);
    assert.equal(await limitOfRun({ maxWaveBytes: 512, maxWaveRequestBytes: 128 }), 128);
  });

  test('an invalid WAVE-LIMIT is refused at once and clears the request', async () => {
    const { s, frames, runs } = session({ maxWaveBytes: 16, maxWaveRequestBytes: 128, waveCheckMs: NO_TICK });
    s.handleHello('11');
    s.handleWave(true);
    s.handleWaveLimit({ ok: true, bytes: 64 });
    s.handleWaveLimit({ ok: false, reason: 'WAVE-LIMIT requires a positive whole number of bytes, got: "x"' });
    assert.deepEqual(frames.at(-1), { verb: 'ERROR', stage: 'protocol', text: 'WAVE-LIMIT requires a positive whole number of bytes, got: "x"' });
    await s.handleRun(FILES, 'tb.vhdl');
    runs[0].finish({});
    await settle();
    s.destroy();
    assert.equal(framesOf(frames, 'WAVE-READY')[0].limit, 16);
  });

  test('a WAVE-LIMIT sent while a run compiles is for the next run only', async () => {
    const { s, frames, runs } = session({ maxWaveBytes: 16, maxWaveRequestBytes: 128, waveCheckMs: NO_TICK });
    s.handleHello('11');
    s.handleWave(true);
    s.handleWaveLimit({ ok: true, bytes: 32 });
    const compiling = s.handleRun(FILES, 'tb.vhdl');
    s.handleWaveLimit({ ok: true, bytes: 64 });
    await compiling;
    runs[0].finish({});
    await settle();
    await s.handleRun(FILES, 'tb.vhdl');
    runs[1].finish({});
    await settle();
    s.destroy();
    assert.deepEqual(framesOf(frames, 'WAVE-READY').map((f) => f.limit), [32, 64]);
  });

  test('Reset keeps the run’s limit, even after a new request', async () => {
    const { s, frames, runs } = session({ maxWaveBytes: 16, maxWaveRequestBytes: 128, waveCheckMs: NO_TICK });
    s.handleHello('11');
    s.handleWave(true);
    s.handleWaveLimit({ ok: true, bytes: 32 });
    await s.handleRun(FILES, 'tb.vhdl');
    s.handleWaveLimit({ ok: true, bytes: 64 });
    s.handleReset();
    runs[1].finish({});
    await settle();
    s.destroy();
    assert.deepEqual(framesOf(frames, 'WAVE-READY').map((f) => f.limit), [32]);
  });

  test('the guard checks against the run’s own limit', async () => {
    const { s, frames, runs } = session({ maxWaveBytes: 4, maxWaveRequestBytes: 128, waveCheckMs: 5 });
    s.handleWave(true);
    s.handleWaveLimit({ ok: true, bytes: 64 });
    await s.handleRun(FILES, 'tb.vhdl');
    await wait(30);
    assert.equal(runs[0].killed, false);
    runs[0].grow(100);
    await wait(40);
    await settle();
    s.destroy();
    assert.equal(runs[0].killed, true);
    assert.match(framesOf(frames, 'LOG')[0].text, /passed the 64 bytes limit/);
  });

  test('only a client that said HELLO 11 or later gets the limit in WAVE-READY', async () => {
    for (const [hello, expected] of [[undefined, undefined], ['10', undefined], ['11', 16]] as const) {
      const { s, frames, runs } = session({ maxWaveBytes: 16, waveCheckMs: NO_TICK });
      if (hello !== undefined) s.handleHello(hello);
      s.handleWave(true);
      await s.handleRun(FILES, 'tb.vhdl');
      runs[0].finish({});
      await settle();
      s.destroy();
      assert.equal(framesOf(frames, 'WAVE-READY')[0].limit, expected, `HELLO ${hello}`);
    }
  });
});
