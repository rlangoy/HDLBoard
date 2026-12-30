// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { expect, test } from 'vitest';
import { describeByte, parseAddress, parseSize } from './byteValue';

test('describeByte spells the byte out', () => {
  expect(describeByte(0x41)).toBe("0x41 = 65 = 0100 0001 = 'A'");
  expect(describeByte(0x2e)).toContain("'.'");
  expect(describeByte(0)).toBe('0x00 = 0 = 0000 0000');
});

test('an address is hex, inside the memory', () => {
  expect([parseAddress('10', 256), parseAddress('0xff', 256), parseAddress('100', 256), parseAddress('x', 256)]).toEqual([16, 255, undefined, undefined]);
});

test('a size is a whole number a memory can have', () => {
  expect(['1', '256', '0x100', '65536', '0', '65537', '1.5', '-1', ''].map(parseSize)).toEqual([1, 256, 256, 65536, undefined, undefined, undefined, undefined, undefined]);
});
