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
    ['CRLF, blank lines, one digit, lower case', '\r\n41\r\n\r\n 42 \r\n'],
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

  test('reads up to the largest memory and no further', () => {
    const full = '00\n'.repeat(MAX_MEMORY_BYTES);
    expect(readHex(full).kind).toBe('bytes');
    expect(readHex(`${full}00`)).toMatchObject({ kind: 'unreadable', line: MAX_MEMORY_BYTES + 1 });
  });
});

test('formatHex writes two capital digits per line, and reads back the same', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, at) => at);
  expect(formatHex(bytes.subarray(9, 11))).toBe('09\n0A\n');
  expect(bytesOf(formatHex(bytes))).toEqual([...bytes]);
});

describe('memoryTextForRun', () => {
  test('puts one byte on each line, as load_hex reads them', () => expect(memoryTextForRun('41 42\r\n\r\nf')).toBe('41\n42\n0F\n'));
  test('leaves what only $readmemh understands', () => expect(memoryTextForRun('@10 41 // x')).toBe('@10 41 // x'));
});
