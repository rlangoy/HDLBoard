// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** One run's SPI memory files (docs/impl_spi_memory.md § 2, § 6), written here as the testbench would. */

import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { ServerFrame } from '../protocol.js';
import { SPI_FINAL_READ_BYTES, SPI_MEMORY_BYTES } from './spiLimits.js';
import { SpiRun, type SpiRunPins } from './spiRun.js';
import { parseStateFile } from './spiState.js';

const ON: SpiRunPins = { cs: 'on', sck: 'on', mosi: 'on', miso: 'on' };
const IDLE = '1 0 0 0 0 0 0 0 0 0 0 0';

const dataOf = (frames: readonly ServerFrame[]) => frames.flatMap((frame) => (frame.verb === 'SPI-DATA' ? frame.items.map(({ address, value }) => `${address}=${value}`) : []));
const statesOf = (frames: readonly ServerFrame[]) => frames.flatMap((frame) => (frame.verb === 'SPI-STATE' ? [frame.numbers.join(' ')] : []));

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'spi-run-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const start = (pins = ON, bytes = new Uint8Array()) => new SpiRun({ dir, run: 3, pins, bytes });
const log = (text: string) => appendFileSync(join(dir, 'spi-log-3.txt'), text);
const state = (text: string) => writeFileSync(join(dir, 'spi-state-3.txt'), text);

describe('the starting bytes', () => {
  test('are one line for each byte that is not 0', () => {
    start(ON, new Uint8Array([0x48, 0, 0x69]));
    assert.equal(readFileSync(join(dir, 'spi-seed-3.txt'), 'utf8'), '0 72\n2 105\n');
  });

  test('are an empty file for an empty memory', () => {
    start();
    assert.equal(readFileSync(join(dir, 'spi-seed-3.txt'), 'utf8'), '');
  });

  test('are not written when a pin is missing, and that run has no files', () => {
    const run = start({ ...ON, miso: 'absent' });
    assert.equal(existsSync(join(dir, 'spi-seed-3.txt')), false);
    assert.deepEqual(run.paths, []);
    log('0 1\n.\n');
    assert.deepEqual(run.poll(), []);
  });

  test('that cannot be written do not throw: the testbench stops the run', () => {
    mkdirSync(join(dir, 'spi-seed-3.txt'));
    assert.doesNotThrow(() => start());
  });
});

describe('the log', () => {
  test('of this run begins empty, whatever an earlier testbench left under its name', () => {
    log('0 1\n.\n');
    assert.deepEqual(dataOf(start().poll()), []);
  });

  test('is shown in whole groups only, however it is cut', () => {
    const run = start();
    log('0 1\r\n1 2\r\n');
    assert.deepEqual(dataOf(run.poll()), []);
    log('.\r\n2 3\r\n.');
    assert.deepEqual(dataOf(run.poll()), ['0=1', '1=2']);
    log('\r\n');
    assert.deepEqual(dataOf(run.poll()), ['2=3']);
  });

  test('a long group is split into frames of 4096 bytes', () => {
    const run = start();
    log(`${Array.from({ length: 5000 }, (_, address) => `${address} 7`).join('\n')}\n.\n`);
    assert.deepEqual(run.poll().map((frame) => (frame.verb === 'SPI-DATA' ? frame.items.length : 0)), [4096, 904]);
  });

  test('drops and counts what is not a log line', () => {
    const run = start();
    log('65536 1\n0 256\nhello\n0 5\n.\n');
    assert.deepEqual(dataOf(run.poll()), ['0=5']);
    assert.equal(run.malformedLines, 3);
  });
});

describe('the state', () => {
  test('is sent when it changes', () => {
    const run = start();
    state(`${IDLE} 0\n`);
    assert.deepEqual(statesOf(run.poll()), [IDLE]);
    assert.deepEqual(statesOf(run.poll()), []);
    state('1 1 3 0 24 1 0 0 0 0 0 0 0\r\n');
    assert.deepEqual(statesOf(run.poll()), ['1 1 3 0 24 1 0 0 0 0 0 0']);
  });

  test('a half-written or wrong record is not one', () => {
    for (const text of ['', `${IDLE} 0`, `${IDLE}\n`, `${IDLE} 0 0\n`, '1 0 0 0 25 0 0 0 0 0 0 0 0\n', '1 0 0 0 0 0 8 0 0 0 0 0 0\n', '1  0 0 0 0 0 0 0 0 0 0 0 0\n']) {
      assert.equal(parseStateFile(text), undefined, JSON.stringify(text));
    }
  });
});

describe('the state of a command', () => {
  const WRITE = '2 0 2 0 24 1 0 0 0 0 0 0';

  test('waits until its bytes are read', () => {
    const run = start();
    log('0 1\n.\n'.repeat(15_000));
    state(`${WRITE} 0\n`);
    assert.deepEqual(statesOf(run.poll()), []);
    assert.deepEqual(statesOf(run.poll()), [WRITE]);
  });

  test('waits while the testbench could not write its bytes', () => {
    const run = start();
    state(`${WRITE} 1\n`);
    assert.deepEqual(run.poll(), []);
  });

  test('comes with the last read, whatever is missing', () => {
    const run = start();
    state(`${WRITE} 1\n`);
    assert.deepEqual(statesOf(run.finalRead().frames), [WRITE]);
  });

  test('waits while the log will not open', () => {
    const run = start();
    mkdirSync(join(dir, 'spi-log-3.txt'));
    state(`${WRITE} 0\n`);
    assert.deepEqual(run.poll(), []);
  });
});

describe('the last read', () => {
  test('drops a group cut short without a word', () => {
    const run = start();
    log('0 1\n.\n1 2\n2 ');
    state(`${IDLE} 0\n`);
    const { frames, incomplete } = run.finalRead();
    assert.deepEqual(dataOf(frames), ['0=1']);
    assert.equal(incomplete, false);
  });

  test('says when changes never reached the log', () => {
    const run = start();
    state(`${IDLE} 2\n`);
    assert.equal(run.finalRead().incomplete, true);
  });

  test('says when more of the log is left than it may read', () => {
    const run = start();
    const group = '0 1\n.\n';
    log(group.repeat(SPI_FINAL_READ_BYTES / group.length + 1));
    assert.equal(run.finalRead().incomplete, true);
  });

  test('has room for a write of the whole memory, one byte to a command', () => {
    const run = start();
    log(Array.from({ length: SPI_MEMORY_BYTES }, (_, address) => `${address} 255\n.\n`).join(''));
    assert.equal(run.finalRead().incomplete, false);
  });

  test('a log that will not open is incomplete', () => {
    const run = start();
    mkdirSync(join(dir, 'spi-log-3.txt'));
    assert.equal(run.finalRead().incomplete, true);
  });
});
