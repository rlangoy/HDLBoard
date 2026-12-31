// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { movedCursor } from './gridKeys';
import { commandOf, isComposed, isWrongCharacter } from './keyCommands';

/** 20 bytes, 8 to a row: 0-7, 8-15 and 16-19. */
const from = (cursor: number, key: string, ctrl = false) => movedCursor({ key, ctrl }, { cursor, size: 20, bytesPerRow: 8, pageRows: 2 });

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

test.each([
  [9, 'Home', 0], [9, 'End', 15], [1, 'ArrowDown', 17], [9, 'ArrowDown', 9], [17, 'ArrowUp', 1],
])('with 16 bytes to a row: %i %s → %i', (cursor, key, expected) => {
  expect(movedCursor({ key, ctrl: false }, { cursor, size: 20, bytesPerRow: 16, pageRows: 2 })).toBe(expected);
});

const PLAIN = { ctrl: false, shift: false };
const CTRL = { ctrl: true, shift: false };
const CTRL_SHIFT = { ctrl: true, shift: true };

test.each([
  ['Delete', PLAIN, 'clear'], ['Escape', PLAIN, 'cancel'], ['z', CTRL, 'undo'], ['Z', CTRL_SHIFT, 'redo'], ['y', CTRL, 'redo'], ['a', CTRL, 'selectAll'],
  ['z', PLAIN, undefined], ['s', CTRL, undefined],
])('%s with %o is the command %s', (key, modifiers, command) => expect(commandOf({ key, ...modifiers }, 'hex')).toBe(command));

test('Backspace takes back a character in the ASCII column, and clears the byte in the other', () => {
  const backspace = { key: 'Backspace', ctrl: false, shift: false };
  expect([commandOf(backspace, 'ascii'), commandOf(backspace, 'hex')]).toEqual(['eraseBack', 'clear']);
});

describe('isComposed: a sign that Alt helps to write', () => {
  const NONE = { alt: false, ctrl: false, meta: false, altGraph: false };
  const ALT_GR = { alt: true, ctrl: true, meta: false, altGraph: true };
  const OPTION = { ...NONE, alt: true };

  test.each([['{', ALT_GR], ['{', OPTION], ['Dead', ALT_GR], ['Dead', OPTION]])('%s with %o is typed', (key, modifiers) =>
    expect(isComposed(key, modifiers)).toBe(true));
  test.each([['Delete', ALT_GR], ['{', { ...OPTION, meta: true }], ['f', OPTION], ['{', NONE]])('%s with %o is not', (key, modifiers) =>
    expect(isComposed(key, modifiers)).toBe(false));
});

test('only a character that writes nothing gets the hint', () => {
  expect(['g', 'å', 'f', '7', ' ', 'Tab', 'Shift'].filter(isWrongCharacter)).toEqual(['g', 'å']);
});
