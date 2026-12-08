// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { createFileIds, freeFileSeq } from './fileIds';

describe('freeFileSeq', () => {
  test('the next id is past every file-N in use', () => {
    // The files of the dev app where pwmSignal_tb.vhd got `file-1`, the id of keyUartTx.vhdl.
    const open = ['de1_soc', 'file-1', 'file-2', 'file-3', 'file-4', 'de1_soc_v'];
    expect(freeFileSeq(open, 1)).toBe(5);
  });

  test('a counter already past every id stays where it is', () => {
    expect(freeFileSeq(['file-2'], 9)).toBe(9);
  });

  test('ids of another shape count for nothing', () => {
    expect(freeFileSeq(['de1_soc', 'file-x', 'file-', 'myfile-7'], 1)).toBe(1);
  });
});

describe('createFileIds', () => {
  test('each id once, in order', () => {
    const ids = createFileIds();
    expect([ids.next(), ids.next(), ids.next()]).toEqual(['file-1', 'file-2', 'file-3']);
  });

  test("a stored workspace's ids are never handed out again", () => {
    const ids = createFileIds();
    ids.reserve(['de1_soc', 'file-7', 'file-3']);
    expect(ids.next()).toBe('file-8');
  });

  test('reserving lower ids does not move the counter back', () => {
    const ids = createFileIds();
    ids.reserve(['file-5']);
    ids.reserve(['file-2']);
    expect(ids.next()).toBe('file-6');
  });
});
