// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import {
  clampSelection, cleared, dropsData, MAX_UNDO_STEPS, NO_HISTORY, overwritten, pasteOf, recorded, redone, resized, selectedHex, undone,
} from './byteEdits';

const bytes = Uint8Array.of(1, 2, 3, 4);

describe('edits', () => {
  test('overwrite in place', () => expect([...overwritten(bytes, 1, [9, 8])]).toEqual([1, 9, 8, 4]));
  test('leave the original alone', () => {
    const original = Uint8Array.of(1, 2);
    overwritten(original, 0, [9]);
    expect([...original]).toEqual([1, 2]);
  });
  test('clear the selection, whichever way it was made', () => expect([...cleared(bytes, { anchor: 2, cursor: 1 })]).toEqual([1, 0, 0, 4]));
  test('a larger size adds 00', () => expect([...resized(bytes, 6)]).toEqual([1, 2, 3, 4, 0, 0]));
  test('a smaller size cuts the end', () => expect([...resized(bytes, 2)]).toEqual([1, 2]));
  test.each([
    { when: 'only 00 is cut', memory: Uint8Array.of(1, 0, 0), size: 1, expected: false },
    { when: 'a byte is cut', memory: bytes, size: 3, expected: true },
    { when: 'nothing is cut', memory: bytes, size: 8, expected: false },
  ])('dropsData when $when', ({ memory, size, expected }) => expect(dropsData(memory, size)).toBe(expected));
  test.each([[4, { anchor: 3, cursor: 2 }], [0, { anchor: 0, cursor: 0 }]])('a selection past the end of %i bytes moves inside', (size, expected) =>
    expect(clampSelection({ anchor: 9, cursor: 2 }, size)).toEqual(expected));
});

describe('copy and paste', () => {
  test('copies hex text', () => expect(selectedHex(bytes, { anchor: 3, cursor: 1 })).toBe('02 03 04'));
  test('pastes hex text', () => expect(pasteOf('02 03 04', 0, 4)).toEqual({ ok: true, values: [2, 3, 4] }));
  test('refuses bytes that do not all fit', () => {
    expect(pasteOf('41 42', 3, 4)).toMatchObject({ ok: false, reason: expect.stringContaining('do not fit') });
  });
  test('refuses text that is not hex', () => {
    expect(pasteOf('hello', 0, 4)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Nothing was pasted/) });
  });
});

describe('undo and redo', () => {
  const snapshot = (value: number) => ({ bytes: Uint8Array.of(value), cursor: value });

  /** From 1 to 2, and back. */
  const back = undone(recorded(NO_HISTORY, snapshot(1)), snapshot(2));
  const historyAfterUndo = back?.history ?? NO_HISTORY;

  test('undo goes back', () => expect(back?.restored).toEqual(snapshot(1)));
  test('redo goes forth', () => expect(redone(historyAfterUndo, snapshot(1))?.restored).toEqual(snapshot(2)));
  test('nothing to undo', () => expect(undone(NO_HISTORY, snapshot(1))).toBeUndefined());
  test('nothing to redo', () => expect(redone(NO_HISTORY, snapshot(1))).toBeUndefined());
  test('a new edit ends redo', () => expect(recorded(historyAfterUndo, snapshot(3)).future).toEqual([]));
  test('the oldest steps are let go', () => {
    const steps = Array.from({ length: MAX_UNDO_STEPS + 1 }, (_, step) => snapshot(step));
    expect(steps.reduce(recorded, NO_HISTORY).past).toEqual(steps.slice(1));
  });
});
