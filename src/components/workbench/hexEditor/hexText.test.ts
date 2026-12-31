// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { formatHex, MAX_MEMORY_BYTES, memoryTextForRun, readHex } from './hexText';

const bytesOf = (text: string) => {
  const reading = readHex(text);
  return reading.kind === 'bytes' ? [...reading.bytes] : reading;
};

describe('readHex', () => {
  test.each([
    ['one byte per line', '41\n42\n'],
    ['several on a line', '41 42'],
    ['CRLF and blank lines', '\r\n41\r\n\r\n 42 \r\n'],
  ])('%s', (_name, text) => expect(bytesOf(text)).toEqual([0x41, 0x42]));

  test('a single digit and small letters are bytes too', () => expect(bytesOf('a\nff')).toEqual([0x0a, 0xff]));
  test('an empty file has no bytes', () => expect(bytesOf('')).toEqual([]));
  test('Intel HEX is named as such', () => expect(readHex('\n:00000001FF').kind).toBe('intel'));

  test.each([
    ['41 // start', 1, 'comments'],
    ['41\n@10 42', 2, '@address'],
    ['41\n42\n1234', 3, 'more than two hex digits'],
    ['4G', 1, 'not a hex byte'],
  ])('names the first line that is not bytes: %j', (text, line, reason) => {
    expect(readHex(text)).toMatchObject({ kind: 'unreadable', line, reason: expect.stringContaining(reason) });
  });

  const largest = '00\n'.repeat(MAX_MEMORY_BYTES);
  test('reads the largest memory', () => expect(readHex(largest).kind).toBe('bytes'));
  test('reads no larger one', () => expect(readHex(`${largest}00`)).toMatchObject({ kind: 'unreadable', line: MAX_MEMORY_BYTES + 1 }));
});

describe('formatHex', () => {
  test('writes two capital digits per line', () => expect(formatHex(Uint8Array.of(9, 10))).toBe('09\n0A\n'));
  test('writes what reads back the same', () => {
    const everyByte = Array.from({ length: 256 }, (_, value) => value);
    expect(bytesOf(formatHex(Uint8Array.from(everyByte)))).toEqual(everyByte);
  });
});

describe('memoryTextForRun', () => {
  test('puts one byte on each line, as load_hex reads them', () => expect(memoryTextForRun('41 42\r\n\r\nf')).toBe('41\n42\n0F\n'));
  test.each([
    ['an empty first line', '\n41\n42\n'],
    ['a byte order mark, which Icarus refuses', '\ufeff41\n42\n'],
  ])('starts with the first byte, without %s', (_name, text) => expect(memoryTextForRun(text)).toBe('41\n42\n'));
  test('leaves what only $readmemh understands', () => expect(memoryTextForRun('@10 41 // x')).toBe('@10 41 // x'));
});
