// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One run's terminal on the backend side (docs/impl_rs232_terminal.md § 7.2), against real files:
 * the test writes the acknowledgement and the log as the testbench would.
 */

import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { UartRun, uartFileNames } from './uartRun.js';

const BOTH_ON = { rx: 'on', tx: 'on' } as const;

describe('a run of the terminal', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hdl-uart-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const queueText = (run: UartRun) => readFileSync(join(dir, run.files.queue), 'utf8');
  const ack = (run: UartRun, text: string) => writeFileSync(join(dir, run.files.ack), text);
  const log = (run: UartRun, text: string) => appendFileSync(join(dir, run.files.log), text);

  test('names its files by its run number', () => {
    assert.deepEqual(uartFileNames(3), { queue: 'uart-in-3.txt', queueTemp: 'uart-in-3.txt.tmp', ack: 'uart-ack-3.txt', log: 'uart-rx-3.txt' });
    assert.deepEqual(new UartRun(dir, 3, BOTH_ON).paths.map((path) => path.slice(dir.length + 1)), ['uart-in-3.txt', 'uart-in-3.txt.tmp', 'uart-ack-3.txt', 'uart-rx-3.txt']);
    assert.deepEqual(new UartRun(dir, 3, { rx: 'absent', tx: 'on' }).paths.map((path) => path.slice(dir.length + 1)), ['uart-rx-3.txt']);
  });

  test('a run whose pins have no model reads no log and owns no file: a testbench may write one of that name', () => {
    const run = new UartRun(dir, 1, { rx: 'unused', tx: 'unused' });
    log(run, 'R 65\n');
    assert.deepEqual(run.poll(), []);
    assert.deepEqual(run.finalRead(), { frames: [], incomplete: false });
    assert.deepEqual(run.paths, []);
  });

  test('a send is queued at once, numbered from 1, and acknowledged byte by byte', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    assert.equal(run.send(10, [72, 105, 10]), 'ok');
    assert.equal(queueText(run), '1 72\n2 105\n3 10\n');
    assert.deepEqual(run.poll(), []);
    ack(run, '2\r\n');
    assert.deepEqual(run.poll(), [{ verb: 'UART-SENT', id: 10, count: 2 }]);
    assert.equal(queueText(run), '3 10\n');
    ack(run, '3\n');
    assert.deepEqual(run.poll(), [{ verb: 'UART-SENT', id: 10, count: 3 }]);
    assert.equal(queueText(run), '');
    // The next send goes on counting.
    assert.equal(run.send(11, [65]), 'ok');
    assert.equal(queueText(run), '4 65\n');
  });

  test('one send at a time; none without an Rx model', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    assert.equal(run.send(1, [65]), 'ok');
    assert.equal(run.send(2, [66]), 'busy');
    assert.equal(new UartRun(dir, 2, { rx: 'absent', tx: 'on' }).send(1, [65]), 'idle');
    assert.equal(new UartRun(dir, 3, { rx: 'unused', tx: 'unused' }).send(1, [65]), 'idle');
  });

  test('a torn or stale acknowledgement changes nothing', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    run.send(1, [1, 2, 3]);
    for (const text of ['', '2', '9\n', 'x\n']) {
      ack(run, text);
      assert.deepEqual(run.poll(), [], JSON.stringify(text));
    }
    ack(run, '1\n');
    assert.deepEqual(run.poll(), [{ verb: 'UART-SENT', id: 1, count: 1 }]);
    assert.deepEqual(run.poll(), [], 'the same number again is no news');
  });

  test('a queue that cannot be renamed into place is written again at the next poll', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    // A folder where the queue goes: every rename onto it fails.
    mkdirSync(join(dir, run.files.queue));
    assert.equal(run.send(1, [65, 66]), 'ok');
    run.poll();
    rmSync(join(dir, run.files.queue), { recursive: true });
    run.poll();
    assert.equal(queueText(run), '1 65\n2 66\n');
  });

  test('the queue\'s temporary file is made new: whatever was left at its path is replaced', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    writeFileSync(join(dir, run.files.queueTemp), 'left over by someone else, and long\n');
    assert.equal(run.send(1, [65]), 'ok');
    assert.equal(queueText(run), '1 65\n');
    assert.equal(existsSync(join(dir, run.files.queueTemp)), false);
  });

  test('the log becomes UART-RECV frames, read from where the last poll stopped', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    assert.deepEqual(run.poll(), [], 'no log yet');
    log(run, 'I\r\nR 72\r\nR 1');
    assert.deepEqual(run.poll(), [{ verb: 'UART-RECV', items: [{ kind: 'idle' }, { kind: 'byte', value: 72 }] }]);
    log(run, '05\r\nF 0\nU\n');
    assert.deepEqual(run.poll(), [{ verb: 'UART-RECV', items: [{ kind: 'byte', value: 105 }, { kind: 'framing', value: 0 }, { kind: 'unknown' }] }]);
  });

  test('a poll reads at most 64 KiB; items are split at 4096 per frame', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    log(run, 'R 65\n'.repeat(20_000)); // 100 000 bytes
    const first = run.poll();
    const firstItems = first.flatMap((frame) => (frame.verb === 'UART-RECV' ? frame.items : []));
    assert.equal(firstItems.length, Math.floor(65_536 / 5));
    assert.ok(first.every((frame) => frame.verb === 'UART-RECV' && frame.items.length <= 4096));
    const rest = run.poll().flatMap((frame) => (frame.verb === 'UART-RECV' ? frame.items : []));
    assert.equal(firstItems.length + rest.length, 20_000);
  });

  test('the last read: the acknowledgement, then what is left of the log, and whether all of it was shown', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    run.send(5, [1, 2]);
    ack(run, '2\n');
    log(run, 'R 1\n');
    assert.deepEqual(run.finalRead(), {
      frames: [{ verb: 'UART-SENT', id: 5, count: 2 }, { verb: 'UART-RECV', items: [{ kind: 'byte', value: 1 }] }],
      incomplete: false,
    });
  });

  test('the last read says so when it cannot show everything', () => {
    const cut = new UartRun(dir, 1, BOTH_ON);
    log(cut, 'R 65\n'.repeat(60_000)); // 300 000 bytes, past 256 KiB
    assert.equal(cut.finalRead().incomplete, true);
    const unfinished = new UartRun(dir, 2, BOTH_ON);
    log(unfinished, 'R 65\nR 6');
    assert.equal(unfinished.finalRead().incomplete, true);
    const empty = new UartRun(dir, 3, BOTH_ON);
    assert.deepEqual(empty.finalRead(), { frames: [], incomplete: false });
    assert.equal(existsSync(join(dir, empty.files.log)), false);
  });

  test('counts lines that are not log lines', () => {
    const run = new UartRun(dir, 1, BOTH_ON);
    log(run, 'R 65\nnot a log line\n');
    run.poll();
    assert.equal(run.malformedLines, 1);
  });
});
