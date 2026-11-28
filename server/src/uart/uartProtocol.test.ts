// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The RS232 terminal's frames of protocol 9 (docs/impl_rs232_terminal.md § 6). */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decodeClientFrame, decodeServerFrame, encodeClientFrame, encodeServerFrame, type ServerFrame } from '../protocol.js';
import { decodeUartItem, encodeUartItem, type UartItem } from './uartItems.js';

describe('UART-SEND', () => {
  test('carries the run, the send number and the bytes', () => {
    assert.deepEqual(decodeClientFrame('UART-SEND 3 1 48690d0A'), { verb: 'UART-SEND', run: 3, id: 1, bytes: [0x48, 0x69, 0x0d, 0x0a] });
  });

  test('round-trips, upper-case hex on the wire', () => {
    const frame = { verb: 'UART-SEND', run: 7, id: 42, bytes: [0, 255, 0x55] } as const;
    assert.equal(encodeClientFrame(frame), 'UART-SEND 7 42 00FF55');
    assert.deepEqual(decodeClientFrame(encodeClientFrame(frame)), frame);
  });

  test('takes 1024 bytes, not 1025', () => {
    assert.ok(!('message' in decodeClientFrame(`UART-SEND 1 1 ${'41'.repeat(1024)}`)));
    assert.ok('message' in decodeClientFrame(`UART-SEND 1 1 ${'41'.repeat(1025)}`));
  });

  test('refuses an odd hex, a bad digit, no bytes, a zero or missing number', () => {
    for (const inline of ['1 1 414', '1 1 4G', '1 1', '0 1 41', '1 0 41', '1 41', 'x 1 41', '1 1 41 42', `${'9'.repeat(16)} 1 41`]) {
      assert.ok('message' in decodeClientFrame(`UART-SEND ${inline}`), inline);
    }
  });
});

describe('the server frames', () => {
  const frames: ServerFrame[] = [
    { verb: 'UART-PINS', run: 4, rx: 'on', tx: 'absent' },
    { verb: 'UART-PINS', run: 5, rx: 'unused', tx: 'unused' },
    { verb: 'UART-SENT', id: 12, count: 3 },
    { verb: 'UART-REFUSED', id: 13, reason: 'busy' },
    { verb: 'UART-RECV', items: [{ kind: 'byte', value: 0x48 }, { kind: 'framing', value: 0 }, { kind: 'unknown' }, { kind: 'lost', count: 2 }, { kind: 'idle' }, { kind: 'full' }] },
  ];

  test('round-trip', () => {
    for (const frame of frames) assert.deepEqual(decodeServerFrame(encodeServerFrame(frame)), frame);
  });

  test('are written as the plan shows them', () => {
    assert.deepEqual(frames.map(encodeServerFrame), [
      'UART-PINS 4 on absent',
      'UART-PINS 5 unused unused',
      'UART-SENT 12 3',
      'UART-REFUSED 13 busy',
      'UART-RECV 48 F00 X L2 IDLE FULL',
    ]);
  });

  test('refuse what is malformed', () => {
    for (const text of ['UART-PINS 1 on', 'UART-PINS 1 on off', 'UART-PINS x on on', 'UART-SENT 1', 'UART-REFUSED 1 full', 'UART-RECV 4', 'UART-RECV 48  49', 'UART-RECV f48']) {
      assert.ok('message' in decodeServerFrame(text), text);
    }
  });

  test('UART-RECV takes 4096 items, not 4097', () => {
    assert.ok(!('message' in decodeServerFrame(`UART-RECV ${Array(4096).fill('41').join(' ')}`)));
    assert.ok('message' in decodeServerFrame(`UART-RECV ${Array(4097).fill('41').join(' ')}`));
  });
});

describe('a received item', () => {
  test('is told apart by its form alone', () => {
    const items: UartItem[] = [
      { kind: 'byte', value: 0 },
      { kind: 'byte', value: 0xf8 },
      { kind: 'framing', value: 0xff },
      { kind: 'unknown' },
      { kind: 'lost', count: 1234 },
      { kind: 'idle' },
      { kind: 'full' },
    ];
    assert.deepEqual(items.map(encodeUartItem), ['00', 'F8', 'FFF', 'X', 'L1234', 'IDLE', 'FULL']);
    assert.deepEqual(items.map(encodeUartItem).map(decodeUartItem), items);
  });

  test('a word that is no item is none', () => {
    for (const word of ['', 'f8', 'G8', 'FF8F', 'L0', 'L', 'x', 'idle', '100']) assert.equal(decodeUartItem(word), undefined, word);
  });
});
