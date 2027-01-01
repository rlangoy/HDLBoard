// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Reading the terminal models' acknowledgement and log (docs/impl_rs232_terminal.md § 3). */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LogLines } from '../runFiles.js';
import { parseAck, parseLogLine } from './uartLog.js';

describe('the acknowledgement', () => {
  test('is one complete record, LF or CRLF, moving forward', () => {
    assert.equal(parseAck('3\n', 0, 5), 3);
    assert.equal(parseAck('3\r\n', 2, 5), 3);
    assert.equal(parseAck('2147483647\n', 0, 2147483647), 2147483647);
  });

  test('a write caught half-way, an old number or one never queued is not one', () => {
    for (const [text, last, highest] of [['', 0, 5], ['3', 0, 5], ['3\n4\n', 0, 5], ['0\n', 0, 5], ['03\n', 0, 5], ['3\n', 3, 5], ['6\n', 0, 5], [' 3\n', 0, 5]] as const) {
      assert.equal(parseAck(text, last, highest), undefined, JSON.stringify(text));
    }
  });
});

describe('a log line', () => {
  test('each kind', () => {
    assert.deepEqual(['R 72', 'R 0', 'R 255', 'F 0', 'U', 'I', 'O', 'L 3'].map(parseLogLine), [
      { kind: 'byte', value: 72 },
      { kind: 'byte', value: 0 },
      { kind: 'byte', value: 255 },
      { kind: 'framing', value: 0 },
      { kind: 'unknown' },
      { kind: 'idle' },
      { kind: 'full' },
      { kind: 'lost', count: 3 },
    ]);
  });

  test('anything else is none', () => {
    for (const line of ['R 256', 'R -1', 'R 072', 'R', 'R  7', 'r 7', 'T 3', 'L 0', 'UU', '', 'R 7 ']) assert.equal(parseLogLine(line), undefined, line);
  });
});

describe('the log, read piece by piece', () => {
  test('a line split across reads waits for its rest; CRLF too', () => {
    const lines = new LogLines(parseLogLine);
    assert.deepEqual(lines.feed('I\r\nR 7'), { items: [{ kind: 'idle' }], malformed: 0 });
    assert.equal(lines.unfinished, true);
    assert.deepEqual(lines.feed('2\r'), { items: [], malformed: 0 });
    assert.deepEqual(lines.feed('\nR 105\n'), { items: [{ kind: 'byte', value: 72 }, { kind: 'byte', value: 105 }], malformed: 0 });
    assert.equal(lines.unfinished, false);
  });

  test('a line that is no log line is dropped and counted', () => {
    const lines = new LogLines(parseLogLine);
    assert.deepEqual(lines.feed('R 72\nhello from a design\nR 73\n'), { items: [{ kind: 'byte', value: 72 }, { kind: 'byte', value: 73 }], malformed: 1 });
  });

  test('an unfinished line over 64 bytes is dropped through its next line end', () => {
    const lines = new LogLines(parseLogLine);
    const long = 'x'.repeat(65);
    assert.deepEqual(lines.feed(long), { items: [], malformed: 1 });
    assert.equal(lines.unfinished, true);
    // Its tail looks like an event; it must not pass for one.
    assert.deepEqual(lines.feed('R 7'), { items: [], malformed: 0 });
    assert.deepEqual(lines.feed('2\nR 73\n'), { items: [{ kind: 'byte', value: 73 }], malformed: 0 });
    assert.equal(lines.unfinished, false);
  });
});
