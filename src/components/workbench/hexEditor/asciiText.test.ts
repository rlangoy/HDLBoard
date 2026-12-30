// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { byteOfCharacter, selectedText, textPasteOf } from './asciiText';

test('a printable character is one byte', () => {
  expect(['A', 'a', ' ', '~', '0'].map(byteOfCharacter)).toEqual([0x41, 0x61, 0x20, 0x7e, 0x30]);
});

test('a character outside ASCII has no byte', () => {
  expect(['æ', 'Å', '€', '😀', '\n'].map(byteOfCharacter)).toEqual([undefined, undefined, undefined, undefined, undefined]);
});

describe('pasting text', () => {
  test('writes one byte per character, line breaks included', () => {
    expect(textPasteOf('Hi\r\n', 0, 4)).toEqual({ ok: true, values: [0x48, 0x69, 0x0d, 0x0a] });
  });
  test('text that looks like hex is text', () => expect(textPasteOf('41', 0, 4)).toEqual({ ok: true, values: [0x34, 0x31] }));
  test.each([['blåbær', 'å'], ['too long', 'do not fit']])('refuses %s whole', (text, reason) => {
    expect(textPasteOf(text, 0, 4)).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
  });
});

describe('copying as text', () => {
  test('gives text that pastes back', () => {
    expect(selectedText(Uint8Array.of(0x48, 0x69, 0x0a), { anchor: 2, cursor: 0 })).toBe('Hi\n');
  });
  test('bytes that are no text are not copied as dots', () => {
    expect(selectedText(Uint8Array.of(0x48, 0x00), { anchor: 0, cursor: 1 })).toBeUndefined();
  });
  test('copies the largest memory', () => {
    const bytes = new Uint8Array(65_536).fill(0x41);
    expect(selectedText(bytes, { anchor: 0, cursor: 65_535 })).toHaveLength(65_536);
  });
});
