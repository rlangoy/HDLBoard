// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { formatIntelHex, readIntelHex } from './intelHex';

const END = ':00000001FF';
const bytesOf = (text: string) => {
  const reading = readIntelHex(text);
  return reading.ok ? [...reading.bytes] : reading;
};

describe('readIntelHex', () => {
  test('reads the well-known example record', () => {
    expect(bytesOf(`:0300300002337A1E\r\n${END}\r\n`)).toEqual([...Array.from({ length: 0x30 }, () => 0), 0x02, 0x33, 0x7a]);
  });
  test('an address left out is 00, and records may come in any order', () => {
    expect(bytesOf(`:01000200AA53\n:01000000BB44\n${END}`)).toEqual([0xbb, 0, 0xaa]);
  });
  test('a base address of zero and a start address change nothing', () => {
    expect(bytesOf(`:020000040000FA\n:0400000500000000F7\n:01000000BB44\n${END}`)).toEqual([0xbb]);
  });

  test.each([
    [':01000000BB44', 'end record'],
    [`:01000000BB44\n${END}\n:01000200AA53`, 'after the end record'],
    [':01000000BB44\n:01000000AA55', 'already has another byte'],
    [':01000000BB45', 'checksum'],
    [':02000000BB43', 'length'],
    [':zz', 'not an Intel HEX record'],
    [':020000040001F9\n:01000000BB44', 'past the 65536 bytes'],
    [':00000006FA', 'not known'],
  ])('refuses %j', (text, reason) => {
    expect(readIntelHex(text)).toMatchObject({ ok: false, line: text.split('\n').length, reason: expect.stringContaining(reason) });
  });
});

describe('formatIntelHex', () => {
  test('writes 16 bytes to a record, with checksums and an end record', () => {
    expect(formatIntelHex(Uint8Array.of(0xbb))).toBe(`:01000000BB44\n${END}\n`);
    expect(formatIntelHex(new Uint8Array(17)).split('\n')).toHaveLength(4);
  });
  test('reads back the same, up to 64 KiB', () => {
    const bytes = Uint8Array.from({ length: 65_536 }, (_, at) => (at * 7) % 251);
    const reading = readIntelHex(formatIntelHex(bytes));
    expect(reading.ok && Buffer.from(reading.bytes).equals(Buffer.from(bytes))).toBe(true);
  });
});
