// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { bytesPerRowIn, startsGroup } from './rowLayout';

describe('bytesPerRowIn', () => {
  test('16 bytes when they just fit', () => expect(bytesPerRowIn(702)).toBe(16));
  test('8 bytes when they do not', () => expect(bytesPerRowIn(701)).toBe(8));
  test('8 bytes before the width is known', () => expect(bytesPerRowIn(0)).toBe(8));
});

test('the one gap in a row is before 08', () => {
  const columns = Array.from({ length: 16 }, (_, column) => column);
  expect(columns.filter(startsGroup)).toEqual([8]);
});
