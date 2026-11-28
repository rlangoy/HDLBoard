// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The `UART` frame's body (docs/impl_rs232_terminal.md § 6.1): the terminal on or off, and its pins. */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decodeClientFrame, encodeClientFrame } from '../protocol.js';
import { decodeUartBody, encodeUartBody, UART_OFF } from './uartFrame.js';

const ON = { enabled: true, pins: { rx: 'UART_RXD', tx: 'UART_TXD' } } as const;

describe('a UART body that is too long', () => {
  test('is refused unread, and the reason does not quote it', () => {
    const decoded = decodeUartBody(`{"enabled":true,"rx":"${'a'.repeat(600)}","tx":"UART_TXD"}`);
    assert.deepEqual(decoded, { ok: false, reason: 'UART: the body is longer than 512 characters' });
  });
});

describe('the UART frame body', () => {
  test('on, with both pins', () => {
    assert.deepEqual(decodeUartBody('{"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}'), { ok: true, settings: ON });
  });

  test('off, bare, or with the names for the extra-port hint', () => {
    assert.deepEqual(decodeUartBody('{"enabled":false}'), { ok: true, settings: UART_OFF });
    assert.deepEqual(decodeUartBody('{"enabled":false,"rx":"RsRx","tx":"RsTx"}'), {
      ok: true,
      settings: { enabled: false, hint: { rx: 'RsRx', tx: 'RsTx' } },
    });
  });

  test('round-trips through encode and decode', () => {
    for (const settings of [ON, UART_OFF, { enabled: false, hint: { rx: 'a', tx: 'b' } }] as const) {
      assert.deepEqual(decodeUartBody(encodeUartBody(settings)), { ok: true, settings });
    }
  });

  test('refuses what could not be a terminal, each with a reason', () => {
    const reasons = [
      '{"enabled":true}',
      '{"enabled":true,"rx":"UART_RXD"}',
      '{"enabled":"yes","rx":"a","tx":"b"}',
      '{"enabled":true,"rx":"a;b","tx":"c"}',
      '{"enabled":true,"rx":"uart","tx":"UART"}',
      '{"enabled":true,"rx":"rst","tx":"tx"}',
      `{"enabled":true,"rx":"${'a'.repeat(33)}","tx":"tx"}`,
      '{"enabled":true,"rx":"a","tx":"b","baud":9600}',
      '[true]',
      'not json',
    ].map(decodeUartBody);
    for (const decoded of reasons) {
      assert.equal(decoded.ok, false);
      if (!decoded.ok) assert.match(decoded.reason, /^UART: /);
    }
  });
});

describe('the UART frame', () => {
  test('decodes to its verb, valid or not, like BOARD', () => {
    assert.deepEqual(decodeClientFrame('UART\n{"enabled":false}'), { verb: 'UART', uart: { ok: true, settings: UART_OFF } });
    assert.deepEqual(decodeClientFrame('UART on\n{"enabled":false}'), { verb: 'UART', uart: { ok: false, reason: 'UART takes no inline arguments' } });
  });

  test('round-trips', () => {
    const frame = { verb: 'UART', uart: { ok: true, settings: ON } } as const;
    assert.deepEqual(decodeClientFrame(encodeClientFrame(frame)), frame);
  });
});
