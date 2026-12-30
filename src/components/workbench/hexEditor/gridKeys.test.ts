// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { movedCursor } from './gridKeys';
import { commandOf, isWrongCharacter } from './keyCommands';

/** 20 bytes: rows 0-7, 8-15 and 16-19. */
const from = (cursor: number, key: string, ctrl = false) => movedCursor({ key, ctrl }, { cursor, size: 20, pageRows: 2 });

describe('movedCursor', () => {
  test.each([
    [9, 'ArrowLeft', 8], [0, 'ArrowLeft', 0], [7, 'ArrowRight', 8], [19, 'ArrowRight', 19],
    [9, 'ArrowUp', 1], [1, 'ArrowUp', 1], [9, 'ArrowDown', 17], [17, 'ArrowDown', 17], [14, 'ArrowDown', 14],
    [9, 'Home', 8], [9, 'End', 15], [17, 'End', 19], [1, 'PageDown', 17], [6, 'PageDown', 14], [17, 'PageUp', 1],
  ])('%i %s → %i', (cursor, key, expected) => expect(from(cursor, key)).toBe(expected));

  test('Ctrl+Home and Ctrl+End go to the ends', () => {
    expect([from(9, 'Home', true), from(9, 'End', true)]).toEqual([0, 19]);
  });
  test('other keys move nothing', () => {
    expect([from(9, 'a'), from(9, 'ArrowLeft', true)]).toEqual([undefined, undefined]);
  });
});

test('commandOf knows the editing keys', () => {
  const press = (key: string, ctrl = false, shift = false) => commandOf({ key, ctrl, shift });
  expect([press('Delete'), press('Escape'), press('z', true), press('Z', true, true), press('y', true), press('a', true)])
    .toEqual(['clear', 'cancel', 'undo', 'redo', 'redo', 'selectAll']);
  expect([press('z'), press('s', true)]).toEqual([undefined, undefined]);
});

test('only a character that writes nothing gets the hint', () => {
  expect(['g', 'å', 'f', '7', ' ', 'Tab', 'Shift'].filter(isWrongCharacter)).toEqual(['g', 'å']);
});
