// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import {
  clampSelection, cleared, dropsData, MAX_UNDO_STEPS, NO_HISTORY, overwritten, pasteOf, recorded, redone, resized, selectedHex, undone,
} from './byteEdits';

const bytes = Uint8Array.of(1, 2, 3, 4);

describe('edits', () => {
  test('overwrite in place and leave the original alone', () => {
    expect([...overwritten(bytes, 1, [9, 8])]).toEqual([1, 9, 8, 4]);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
  });
  test('clear the selection, whichever way it was made', () => expect([...cleared(bytes, { anchor: 2, cursor: 1 })]).toEqual([1, 0, 0, 4]));
  test('resize adds 00 or cuts the end', () => {
    expect([...resized(bytes, 6)]).toEqual([1, 2, 3, 4, 0, 0]);
    expect([...resized(bytes, 2)]).toEqual([1, 2]);
  });
  test('only bytes that are not 00 count as dropped', () => {
    expect(dropsData(Uint8Array.of(1, 0, 0), 1)).toBe(false);
    expect(dropsData(bytes, 3)).toBe(true);
    expect(dropsData(bytes, 8)).toBe(false);
  });
  test('a selection past the end moves inside', () => {
    expect(clampSelection({ anchor: 9, cursor: 2 }, 4)).toEqual({ anchor: 3, cursor: 2 });
    expect(clampSelection({ anchor: 9, cursor: 2 }, 0)).toEqual({ anchor: 0, cursor: 0 });
  });
});

describe('copy and paste', () => {
  test('copies hex text that pastes back', () => {
    const text = selectedHex(bytes, { anchor: 3, cursor: 1 });
    expect(text).toBe('02 03 04');
    expect(pasteOf(text, 0, 4)).toEqual({ ok: true, values: [2, 3, 4] });
  });
  test('goes in whole or not at all', () => {
    expect(pasteOf('41 42', 3, 4)).toMatchObject({ ok: false, reason: expect.stringContaining('do not fit') });
    expect(pasteOf('hello', 0, 4)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Nothing was pasted/) });
  });
});

describe('undo and redo', () => {
  const snapshot = (value: number) => ({ bytes: Uint8Array.of(value), cursor: value });

  test('go back and forth', () => {
    const back = undone(recorded(NO_HISTORY, snapshot(1)), snapshot(2));
    expect(back?.restored).toEqual(snapshot(1));
    expect(redone(back?.history ?? NO_HISTORY, snapshot(1))?.restored).toEqual(snapshot(2));
  });
  test('have nothing to do at either end', () => {
    expect(undone(NO_HISTORY, snapshot(1))).toBeUndefined();
    expect(redone(NO_HISTORY, snapshot(1))).toBeUndefined();
  });
  test('a new edit ends redo, and the oldest steps are let go', () => {
    const back = undone(recorded(NO_HISTORY, snapshot(1)), snapshot(2));
    expect(recorded(back?.history ?? NO_HISTORY, snapshot(3)).future).toEqual([]);
    let history = NO_HISTORY;
    for (let step = 0; step <= MAX_UNDO_STEPS; step++) history = recorded(history, snapshot(step));
    expect(history.past).toHaveLength(MAX_UNDO_STEPS);
    expect(history.past[0]).toEqual(snapshot(1));
  });
});
