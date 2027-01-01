// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The session's SPI memory (docs/impl_spi_memory.md § 6), with an engine that runs nothing: the
 * test writes the log and the state as the testbench would, and ends the run as a simulator would.
 */

import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { BoardFiles, PrepareRequest, RunPlan, SimEngine } from './engines/types.js';
import type { ServerFrame } from './protocol.js';
import type { RunHandle } from './runtime.js';
import { RUN_REFUSED_FOR_SPI, Session, SPI_INCOMPLETE_MESSAGE } from './session.js';
import { decodeSpiBody } from './spi/spiFrame.js';
import { decodeUartBody } from './uart/uartFrame.js';

const FILES = [{ name: 'top.vhdl', content: '' }];
const PINS = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
const on = (fields: Record<string, string> = {}) => decodeSpiBody(JSON.stringify({ enabled: true, ...PINS, bytes: '48', ...fields }));
const FOUND = { cs: true, sck: true, mosi: true, miso: true };
/** Longer than a few output polls (20 ms). */
const POLLS_MS = 120;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface FakeRun {
  readonly files: BoardFiles;
  /** The seed's text when the run started: it must be there before the simulator is. */
  readonly seed: string | undefined;
  exit(code: number): void;
}

/** The engine's plan: a board run finds the memory's pins, and a testbench (batch) run has none, unless `spi` says so. */
function fakeEngine(mode: 'board' | 'batch' = 'board', spi: RunPlan['spi'] = mode === 'board' ? FOUND : undefined) {
  const runs: FakeRun[] = [];
  const requests: PrepareRequest[] = [];
  let dir = '';
  const engine: SimEngine = {
    language: 'vhdl',
    prepare: (request) => {
      requests.push(request);
      dir = request.dir;
      const plan: RunPlan = { mode, dir, runTarget: 'tb', timing: { pollIntervalNs: 1000, minDwellNs: 0 }, pacing: 'stdin', messages: [], spi };
      return Promise.resolve({ ok: true, plan });
    },
    startBoardRun: (_plan, files): RunHandle => {
      let onExit: (code: number | null, stderr: string, signal: NodeJS.Signals | null) => void = () => {};
      const seed = files.spi === undefined ? undefined : readFileSync(join(dir, files.spi.seed), 'utf8');
      runs.push({ files, seed, exit: (code) => onExit(code, '', null) });
      return { kill: () => {}, onExit: (cb) => (onExit = cb), onOutput: () => {}, grantPacing: () => {} };
    },
    startBatchRun: () => ({ kill: () => true, done: new Promise(() => {}) }),
  };
  return { engine, runs, requests, path: (name: string) => join(dir, name) };
}

function sessionWith(engine: SimEngine) {
  const frames: ServerFrame[] = [];
  const session = new Session((frame) => frames.push(frame), () => engine, { memoryCapMb: undefined });
  return { session, frames, verbs: () => frames.map((frame) => frame.verb) };
}

/** A running session with the memory on, and its run's files. */
async function startedSession(fake = fakeEngine()) {
  const running = sessionWith(fake.engine);
  running.session.handleSpi(on());
  await running.session.handleRun(FILES, 'top.vhdl');
  const files = fake.runs[0]?.files.spi;
  assert.ok(files);
  return { ...running, ...fake, files };
}

describe('the session memory', () => {
  test('the bytes are there before the simulator starts, and SPI-PINS comes just before READY', async () => {
    const { session, verbs, frames, runs } = await startedSession();
    session.destroy();
    assert.equal(runs[0]?.seed, '0 72\n');
    assert.deepEqual(verbs().slice(-2), ['SPI-PINS', 'READY']);
    assert.deepEqual(frames.at(-2), { verb: 'SPI-PINS', run: 1, cs: 'on', sck: 'on', mosi: 'on', miso: 'on' });
  });

  test('a missing pin is named, and the run goes on without the memory', async () => {
    const fake = fakeEngine('board', { ...FOUND, miso: false });
    const { session, frames } = sessionWith(fake.engine);
    session.handleSpi(on());
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    assert.deepEqual(frames.slice(-2), [{ verb: 'SPI-PINS', run: 1, cs: 'on', sck: 'on', mosi: 'on', miso: 'absent' }, { verb: 'READY' }]);
    assert.equal(fake.runs[0]?.files.spi, undefined);
  });

  test('a testbench with the pins shows what it writes while it runs', async () => {
    const fake = fakeEngine('batch', FOUND);
    const bench = sessionWith(fake.engine);
    bench.session.handleSpi(on());
    await bench.session.handleRun(FILES, 'top.vhdl');
    appendFileSync(fake.path('spi-log-1.txt'), '5 33\n.\n');
    await wait(POLLS_MS);
    bench.session.destroy();
    assert.deepEqual(bench.frames.at(-1), { verb: 'SPI-DATA', items: [{ address: 5, value: 33 }] });
  });

  test('a testbench run uses no pins', async () => {
    const batch = sessionWith(fakeEngine('batch').engine);
    batch.session.handleSpi(on());
    await batch.session.handleRun(FILES, 'top.vhdl');
    batch.session.destroy();
    assert.deepEqual(batch.frames.at(-2), { verb: 'SPI-PINS', run: 1, cs: 'unused', sck: 'unused', mosi: 'unused', miso: 'unused' });
  });

  test('with the memory off there is no SPI-PINS', async () => {
    const off = sessionWith(fakeEngine('board', undefined).engine);
    await off.session.handleRun(FILES, 'top.vhdl');
    off.session.destroy();
    assert.ok(!off.verbs().includes('SPI-PINS'));
  });

  test('the prepare request carries the pins, or with the memory off only the hint names', async () => {
    const { engine, requests } = fakeEngine();
    const { session } = sessionWith(engine);
    session.handleSpi(on());
    await session.handleRun(FILES, 'top.vhdl');
    session.handleSpi(decodeSpiBody(JSON.stringify({ enabled: false, ...PINS })));
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    assert.deepEqual(requests.map(({ spi, spiHint }) => ({ spi, spiHint })), [{ spi: PINS, spiHint: undefined }, { spi: undefined, spiHint: PINS }]);
  });

  const refusals: Array<[string, ReturnType<typeof on>, RegExp]> = [
    ['an invalid frame', decodeSpiBody('{"enabled":true}'), /are required when enabled/],
    ["a board port's name", on({ cs: 'sw' }), /"sw" is one of the board's own port names/],
    ["a terminal pin's name", on({ miso: 'uart_rxd' }), /"uart_rxd" is one of the RS232 terminal's pins/],
  ];
  for (const [what, spi, reason] of refusals) {
    test(`refuses a run after ${what}`, async () => {
      const { engine, requests } = fakeEngine();
      const { session, frames } = sessionWith(engine);
      session.handleUart(decodeUartBody('{"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}'));
      session.handleSpi(spi);
      await session.handleRun(FILES, 'top.vhdl');
      session.destroy();
      const [error, done] = frames;
      assert.ok(error?.verb === 'ERROR' && error.text.startsWith(RUN_REFUSED_FOR_SPI));
      assert.match(error.text, reason);
      assert.deepEqual(done, { verb: 'DONE', reason: 'refused' });
      assert.equal(requests.length, 0);
    });
  }

  test('changed bytes and the state are shown while the run goes on', async () => {
    const { session, frames, files, path } = await startedSession();
    appendFileSync(path(files.log), '2 33\r\n.\r\n');
    writeFileSync(path(files.state), '1 0 2 2 24 1 0 0 0 0 0 0 0\r\n');
    await wait(POLLS_MS);
    session.destroy();
    assert.deepEqual(frames.slice(-2), [
      { verb: 'SPI-DATA', items: [{ address: 2, value: 33 }] },
      { verb: 'SPI-STATE', numbers: [1, 0, 2, 2, 24, 1, 0, 0, 0, 0, 0, 0] },
    ]);
  });

  test('a run that ends by itself shows its last bytes before DONE', async () => {
    const { session, verbs, files, path, runs } = await startedSession();
    appendFileSync(path(files.log), '2 33\n.\n');
    runs[0]?.exit(0);
    session.destroy();
    assert.deepEqual(verbs().slice(-2), ['SPI-DATA', 'DONE']);
  });

  test('Stop shows what is there, and says when it is not everything', async () => {
    const { session, frames, files, path } = await startedSession();
    appendFileSync(path(files.log), '2 33\n.\n3 4');
    writeFileSync(path(files.state), '1 0 2 2 24 1 0 0 0 0 0 0 1\n');
    session.handleStop();
    session.destroy();
    assert.deepEqual(frames.slice(-4).map((frame) => (frame.verb === 'LOG' ? frame.text : frame.verb)), ['SPI-DATA', 'SPI-STATE', SPI_INCOMPLETE_MESSAGE, 'DONE']);
  });

  test('the next run starts with the bytes of its own frame, and the last run leaves no files', async () => {
    const { session, runs, files, path } = await startedSession();
    appendFileSync(path(files.log), '2 33\n.\n');
    session.handleStop();
    assert.equal(existsSync(path(files.seed)), true, 'kept until the next start, for a replay');
    session.handleSpi(on({ bytes: '0099' }));
    await session.handleRun(FILES, 'top.vhdl');
    const [log, seed] = [existsSync(path(files.log)), existsSync(path(files.seed))];
    session.destroy();
    assert.equal(runs[1]?.seed, '1 153\n');
    assert.deepEqual([log, seed], [false, false]);
  });

  test('a reset starts again with the bytes the run began with', async () => {
    const { session, runs, files, path } = await startedSession();
    appendFileSync(path(files.log), '2 33\n.\n');
    session.handleSpi(on({ bytes: '0099' }));
    session.handleReset();
    session.destroy();
    assert.deepEqual(runs.map(({ seed }) => seed), ['0 72\n', '0 72\n']);
    assert.notEqual(runs[1]?.files.spi?.seed, files.seed, 'a killed simulator cannot write into the new run');
  });

  test('two sessions keep their bytes apart', async () => {
    const [first, second] = [await startedSession(), await startedSession()];
    appendFileSync(first.path(first.files.log), '2 33\n.\n');
    await wait(POLLS_MS);
    first.session.destroy();
    second.session.destroy();
    assert.ok(first.verbs().includes('SPI-DATA'));
    assert.ok(!second.verbs().includes('SPI-DATA'));
  });
});
