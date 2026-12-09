// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The session's RS232 terminal (docs/impl_rs232_terminal.md § 6.3, § 7.2), with an engine that
 * runs nothing: the test writes the acknowledgement and the log as the testbench would, and ends
 * the run as a simulator would.
 */

import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { BoardFiles, PrepareRequest, RunPlan, SimEngine } from './engines/types.js';
import type { ServerFrame } from './protocol.js';
import type { RunHandle } from './runtime.js';
import { RUN_REFUSED_FOR_UART, Session, UART_INCOMPLETE_MESSAGE } from './session.js';
import { decodeUartBody } from './uart/uartFrame.js';

const FILES = [{ name: 'top.vhdl', content: '' }];
const ON = decodeUartBody('{"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}');
/** Longer than a few output polls (20 ms). */
const POLLS_MS = 120;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface FakeRun {
  readonly files: BoardFiles;
  exit(code: number): void;
}

/** An engine whose runs are board runs with both pins (or a batch run), recorded for the test to drive. */
function fakeEngine(mode: 'board' | 'batch' = 'board', uart: RunPlan['uart'] = { rx: true, tx: true }) {
  const runs: FakeRun[] = [];
  const requests: PrepareRequest[] = [];
  let dir = '';
  const handle = (files: BoardFiles): RunHandle => {
    let onExit: (code: number | null, stderr: string, signal: NodeJS.Signals | null) => void = () => {};
    runs.push({ files, exit: (code) => onExit(code, '', null) });
    return { kill: () => {}, onExit: (cb) => (onExit = cb), onOutput: () => {}, grantPacing: () => {} };
  };
  const engine: SimEngine = {
    language: 'vhdl',
    prepare: (request) => {
      requests.push(request);
      dir = request.dir;
      const plan: RunPlan = { mode, dir: request.dir, runTarget: 'tb', timing: { pollIntervalNs: 1000, minDwellNs: 0 }, pacing: 'stdin', messages: [] };
      return Promise.resolve({ ok: true, plan: mode === 'board' && uart !== undefined ? { ...plan, uart } : plan });
    },
    startBoardRun: (_plan, files) => handle(files),
    startBatchRun: () => {
      let resolve: (value: { code: number; timedOut: boolean; stderr: string }) => void = () => {};
      const done = new Promise<{ code: number; timedOut: boolean; stderr: string }>((r) => (resolve = r));
      runs.push({ files: { input: '', output: '', heartbeat: '' }, exit: (code) => resolve({ code, timedOut: false, stderr: '' }) });
      return { kill: () => true, done };
    },
  };
  return { engine, runs, requests, dir: () => dir };
}

function sessionWith(engine: SimEngine) {
  const frames: ServerFrame[] = [];
  const session = new Session((frame) => frames.push(frame), () => engine, { memoryCapMb: undefined });
  return { session, frames };
}

const verbs = (frames: readonly ServerFrame[]) => frames.map((frame) => frame.verb);
const pinsOf = (frames: readonly ServerFrame[]) => frames.find((frame): frame is Extract<ServerFrame, { verb: 'UART-PINS' }> => frame.verb === 'UART-PINS');

describe('the session terminal', () => {
  test('UART-PINS comes just before READY, with the run number and the pins the plan found', async () => {
    const { engine } = fakeEngine('board', { rx: false, tx: true });
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    assert.deepEqual(verbs(frames).slice(-2), ['UART-PINS', 'READY']);
    assert.deepEqual(pinsOf(frames), { verb: 'UART-PINS', run: 1, rx: 'absent', tx: 'on' });
  });

  test('a batch run with the terminal on says unused unused; with it off there is no UART-PINS', async () => {
    const batch = fakeEngine('batch');
    const on = sessionWith(batch.engine);
    on.session.handleUart(ON);
    await on.session.handleRun(FILES, 'top.vhdl');
    on.session.destroy();
    assert.deepEqual(pinsOf(on.frames), { verb: 'UART-PINS', run: 1, rx: 'unused', tx: 'unused' });

    const board = fakeEngine();
    const off = sessionWith(board.engine);
    await off.session.handleRun(FILES, 'top.vhdl');
    off.session.destroy();
    assert.equal(pinsOf(off.frames), undefined);
    assert.equal(board.runs[0]?.files.uart, undefined, 'no terminal files for a run with the terminal off');
    assert.equal(board.requests[0]?.uart, undefined);
  });

  test('every start counts, the terminal on or not: the run number counts the session\'s starts', async () => {
    const { engine } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    await session.handleRun(FILES, 'top.vhdl');
    session.handleStop();
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    assert.equal(pinsOf(frames)?.run, 2);
  });

  test('the prepare request carries the pins, or with the terminal off only the hint names', async () => {
    const { engine, requests } = fakeEngine();
    const { session } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    session.handleUart(decodeUartBody('{"enabled":false,"rx":"RsRx","tx":"RsTx"}'));
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    assert.deepEqual(requests.map(({ uart, uartHint }) => ({ uart, uartHint })), [
      { uart: { rx: 'UART_RXD', tx: 'UART_TXD' }, uartHint: undefined },
      { uart: undefined, uartHint: { rx: 'RsRx', tx: 'RsTx' } },
    ]);
  });

  test('refuses a run after an invalid UART frame, and one whose pin is a board port', async () => {
    const { engine, requests } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(decodeUartBody('{"enabled":true}'));
    await session.handleRun(FILES, 'top.vhdl');
    session.handleUart(decodeUartBody('{"enabled":true,"rx":"sw","tx":"UART_TXD"}'));
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    const errors = frames.flatMap((frame) => (frame.verb === 'ERROR' ? [frame.text] : []));
    assert.equal(errors.length, 2);
    assert.ok(errors.every((text) => text.startsWith(RUN_REFUSED_FOR_UART)));
    assert.match(errors[1] ?? '', /"sw" is one of the board's own port names/);
    assert.equal(requests.length, 0);
  });

  test('a send is queued, acknowledged and logged, though the board state never changes', async () => {
    const { engine, runs, dir } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const files = runs[0]?.files.uart;
    assert.ok(files);
    const run = pinsOf(frames)?.run ?? 0;
    session.handleUartSend(run, 1, [0x48, 0x69]);
    assert.equal(readFileSync(join(dir(), files.queue), 'utf8'), '1 72\n2 105\n');
    writeFileSync(join(dir(), files.ack), '2\r\n');
    appendFileSync(join(dir(), files.log), 'I\r\nR 72\r\nR 105\r\n');
    await wait(POLLS_MS);
    session.destroy();
    assert.deepEqual(frames.filter((frame) => frame.verb === 'UART-SENT' || frame.verb === 'UART-RECV'), [
      { verb: 'UART-SENT', id: 1, count: 2 },
      { verb: 'UART-RECV', items: [{ kind: 'idle' }, { kind: 'byte', value: 72 }, { kind: 'byte', value: 105 }] },
    ]);
  });

  test('refuses a send for another run, or while one goes out; an id must grow, refused or not', async () => {
    const { engine } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const run = pinsOf(frames)?.run ?? 0;
    session.handleUartSend(run + 1, 1, [1]);
    session.handleUartSend(run, 2, [1]);
    session.handleUartSend(run, 3, [2]);
    session.handleUartSend(run, 3, [2]);
    session.destroy();
    const answers = frames.filter((frame) => frame.verb === 'UART-REFUSED' || frame.verb === 'ERROR');
    assert.deepEqual(answers.map((frame) => (frame.verb === 'UART-REFUSED' ? `${frame.id} ${frame.reason}` : frame.verb)), ['1 idle', '3 busy', 'ERROR']);
  });

  test('a run that ends by itself sends its last log before DONE', async () => {
    const { engine, runs, dir } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const run = runs[0];
    assert.ok(run?.files.uart);
    appendFileSync(join(dir(), run.files.uart.log), 'R 90\n');
    run.exit(0);
    session.destroy();
    assert.deepEqual(verbs(frames).slice(-2), ['UART-RECV', 'DONE']);
  });

  test('Stop reads what is there first, and says when it could not show everything', async () => {
    const { engine, runs, dir } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const files = runs[0]?.files.uart;
    assert.ok(files);
    appendFileSync(join(dir(), files.log), 'R 65\nR 6');
    session.handleStop();
    session.destroy();
    assert.deepEqual(frames.slice(-3), [
      { verb: 'UART-RECV', items: [{ kind: 'byte', value: 65 }] },
      { verb: 'LOG', text: UART_INCOMPLETE_MESSAGE },
      { verb: 'DONE', reason: 'stopped' },
    ]);
  });

  test('a new start removes the earlier run\'s files by their paths, and never a student\'s file', async () => {
    const { engine, runs, dir } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const first = runs[0]?.files.uart;
    assert.ok(first);
    session.handleUartSend(pinsOf(frames)?.run ?? 0, 1, [1]);
    appendFileSync(join(dir(), first.log), 'R 1\n');
    writeFileSync(join(dir(), 'uart-rx.v'), 'module x; endmodule\n');
    session.handleReset();
    // RESET's own start removes the files of the run it retired, unless a process still holds them; the next start tries again.
    await session.handleRun(FILES, 'top.vhdl');
    session.destroy();
    for (const name of [first.queue, first.ack, first.log]) assert.equal(existsSync(join(dir(), name)), false, name);
    assert.equal(existsSync(join(dir(), 'uart-rx.v')), true);
    assert.deepEqual(frames.filter((frame) => frame.verb === 'UART-PINS').map((frame) => (frame.verb === 'UART-PINS' ? frame.run : 0)), [1, 2, 3]);
  });

  test('nothing is read or sent once the session is gone', async () => {
    const { engine, runs, dir } = fakeEngine();
    const { session, frames } = sessionWith(engine);
    session.handleUart(ON);
    await session.handleRun(FILES, 'top.vhdl');
    const files = runs[0]?.files.uart;
    assert.ok(files);
    appendFileSync(join(dir(), files.log), 'R 65\n');
    const before = frames.length;
    session.destroy();
    await wait(POLLS_MS);
    assert.equal(frames.length, before);
  });
});
