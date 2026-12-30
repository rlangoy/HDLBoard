// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Bytes written and copied as text, in the grid's ASCII column. Only ASCII: one character is
 * one byte, and a character that has none, such as æ, is refused rather than guessed. Pure.
 */

import { fittedPaste, rangeOf, type Paste, type Selection } from './byteEdits';

const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;
/** Tab, line feed and carriage return: text too, though the column shows them as dots. */
const LAYOUT_CHARACTERS = '\t\n\r';

const isPrintable = (code: number): boolean => code >= FIRST_PRINTABLE && code <= LAST_PRINTABLE;
const isText = (code: number): boolean => isPrintable(code) || LAYOUT_CHARACTERS.includes(String.fromCodePoint(code));

export const notAsciiReason = (character: string): string =>
  `“${character}” is not an ASCII character, so it does not fit in one byte. Use A-Z, a-z, 0-9 and the common signs.`;

/** The ASCII characters that many keyboards, the Norwegian one too, write with a key that waits for the next. */
const ACCENT_CHARACTERS = '^~`';

export const ACCENT_HINT = 'That key waits for a letter. To write ^ ~ or `, type its hex byte instead: 5E, 7E or 60.';

/** What came after an accent key: only the accent itself is certain, `´` and then `e` is not an `e`. */
export const isCertainAfterAccent = (character: string): boolean => ACCENT_CHARACTERS.includes(character);

/** The byte of a typed character, or undefined when ASCII has none. */
export function byteOfCharacter(character: string): number | undefined {
  const code = character.codePointAt(0) ?? NaN;
  return isPrintable(code) ? code : undefined;
}

/** What pasting `text` at `at` writes: a line break as the bytes it has in the text. */
export function textPasteOf(text: string, at: number, size: number): Paste {
  const characters = [...text];
  const foreign = characters.find((character) => !isText(character.codePointAt(0) ?? 0));
  if (foreign !== undefined) return { ok: false, reason: `Nothing was pasted: ${notAsciiReason(foreign)}` };
  return fittedPaste(characters.map((character) => character.charCodeAt(0)), at, size);
}

/** The selected bytes as text, or undefined when some are not: a dot in their place would paste as another byte. */
export function selectedText(bytes: Uint8Array, selection: Selection): string | undefined {
  const { from, to } = rangeOf(selection);
  const selected = bytes.subarray(from, to);
  return selected.every(isText) ? String.fromCharCode(...selected) : undefined;
}
