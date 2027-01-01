// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The SPI memory's frames of protocol 12 (docs/impl_spi_memory.md § 4). */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decodeClientFrame, decodeServerFrame, encodeClientFrame, encodeServerFrame, type ServerFrame } from '../protocol.js';
import { decodeSpiBody } from './spiFrame.js';

const PINS = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
const body = (fields: Record<string, unknown> = {}) => JSON.stringify({ enabled: true, ...PINS, bytes: '4869', ...fields });

describe('the SPI frame', () => {
  test('carries the pins and the bytes, and round-trips', () => {
    const frame = decodeClientFrame(`SPI\n${body()}`);
    assert.deepEqual(frame, { verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes: new Uint8Array([0x48, 0x69]) } } });
    assert.ok(!('message' in frame));
    assert.equal(encodeClientFrame(frame), `SPI\n${body()}`);
  });

  test('off needs no more, and may name the pins for a hint', () => {
    assert.deepEqual(decodeSpiBody('{"enabled":false}'), { ok: true, settings: { enabled: false } });
    assert.deepEqual(decodeSpiBody(JSON.stringify({ enabled: false, ...PINS })), { ok: true, settings: { enabled: false, hint: PINS } });
  });

  test('takes every byte of the chip, not one more', () => {
    assert.ok(decodeSpiBody(body({ bytes: 'FF'.repeat(65_536) })).ok);
    assert.ok(!decodeSpiBody(body({ bytes: 'FF'.repeat(65_537) })).ok);
  });

  const refused: Array<[string, string, RegExp]> = [
    ['no JSON', 'x', /not valid JSON/],
    ['a list', '[]', /must be an object/],
    ['an unknown field', body({ size: 1 }), /unknown field "size"/],
    ['no enabled', '{}', /enabled must be true or false/],
    ['no pins', '{"enabled":true,"bytes":""}', /are required when enabled/],
    ['a pin missing', body({ miso: undefined }), /must all be names/],
    ['a name that is not an identifier', body({ cs: 'x; --' }), /not a plain identifier/],
    ['two pins the same', body({ miso: 'spi_mosi' }), /two pins are the same/],
    ['no bytes', body({ bytes: undefined }), /must be hex digits/],
    ['half a byte', body({ bytes: '486' }), /must be hex digits/],
    ['a body too long', body({ bytes: '00'.repeat(66_000) }), /longer than 132000 characters/],
  ];
  for (const [what, text, reason] of refused) {
    test(`refuses ${what}`, () => {
      const decoded = decodeSpiBody(text);
      assert.ok(!decoded.ok);
      assert.match(decoded.reason, reason);
    });
  }
});

describe('the server frames', () => {
  const frames: Array<[string, ServerFrame]> = [
    ['SPI-PINS 4 on absent on on', { verb: 'SPI-PINS', run: 4, cs: 'on', sck: 'absent', mosi: 'on', miso: 'on' }],
    ['SPI-DATA 0002=21 FFFF=00', { verb: 'SPI-DATA', items: [{ address: 2, value: 0x21 }, { address: 0xffff, value: 0 }] }],
    ['SPI-STATE 1 0 2 65535 24 65536 7 0 1 0 0 0', { verb: 'SPI-STATE', numbers: [1, 0, 2, 65535, 24, 65536, 7, 0, 1, 0, 0, 0] }],
  ];
  for (const [text, frame] of frames) {
    test(`${text} round-trips`, () => {
      assert.equal(encodeServerFrame(frame), text);
      assert.deepEqual(decodeServerFrame(text), frame);
    });
  }

  for (const text of [
    'SPI-PINS 1 on on on', 'SPI-PINS 1 on on on on on', 'SPI-PINS 1 on bad on on on', 'SPI-PINS x on on on on',
    'SPI-DATA 2=21', 'SPI-DATA 0002=2', 'SPI-DATA ', 'SPI-STATE 1 0 2', 'SPI-STATE 3 0 0 0 0 0 0 0 0 0 0 0', 'SPI-STATE 1 0 0 65536 0 0 0 0 0 0 0 0',
  ]) {
    test(`refuses ${text}`, () => assert.ok('message' in decodeServerFrame(text)));
  }

  test('SPI-DATA takes 4096 bytes, not 4097', () => {
    assert.ok(!('message' in decodeServerFrame(`SPI-DATA ${Array(4096).fill('0000=01').join(' ')}`)));
    assert.ok('message' in decodeServerFrame(`SPI-DATA ${Array(4097).fill('0000=01').join(' ')}`));
  });
});
