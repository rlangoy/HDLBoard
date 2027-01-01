// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What a key press in the grid asks for, apart from moving (gridKeys.ts). Pure. */

/** `clearAll` has no key: it is the SPI memory's button. */
export type HexCommand = 'undo' | 'redo' | 'selectAll' | 'clear' | 'clearAll' | 'cancel' | 'finishByte' | 'eraseBack' | 'switchColumn' | 'accent';

/** Which of the grid's two columns the keyboard writes in. */
export type GridColumn = 'hex' | 'ascii';

export interface KeyPress {
  readonly key: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
}

const KEYS: Readonly<Record<string, HexCommand>> = { Delete: 'clear', Backspace: 'clear', Escape: 'cancel', Enter: 'finishByte' };
/** The browser's name for a key that waits for the next one. */
const DEAD_KEY = 'Dead';
/** In the ASCII column, Backspace takes back a character, and ^ or ´ waits for the letter it goes on. */
const TEXT_KEYS: Readonly<Record<string, HexCommand>> = { Backspace: 'eraseBack', [DEAD_KEY]: 'accent' };
const CTRL_KEYS: Readonly<Record<string, HexCommand>> = { z: 'undo', y: 'redo', a: 'selectAll', ' ': 'switchColumn' };

export function commandOf({ key, ctrl, shift }: KeyPress, column: GridColumn): HexCommand | undefined {
  if (!ctrl) return (column === 'ascii' ? TEXT_KEYS[key] : undefined) ?? KEYS[key];
  const command = CTRL_KEYS[key.toLowerCase()];
  return command === 'undo' && shift ? 'redo' : command;
}

export const isHexDigit = (key: string): boolean => /^[0-9A-Fa-f]$/.test(key);

/** Whether the key writes a character; the others have names, such as `Tab`. */
export const isCharacter = (key: string): boolean => [...key].length === 1;

/** A letter or sign that is no hex digit: typed by mistake, so it deserves an answer. */
export const isWrongCharacter = (key: string): boolean => isCharacter(key) && key !== ' ' && !isHexDigit(key);

export interface Modifiers {
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  /** AltGr, which Windows reports as Ctrl+Alt. */
  readonly altGraph: boolean;
}

/** Whether Alt is part of writing `key`: AltGr on Windows and Linux, Option on a Mac, for signs such as { and ~. */
export const isComposed = (key: string, { alt, ctrl, meta, altGraph }: Modifiers): boolean =>
  (isCharacter(key) || key === DEAD_KEY) && !meta && (altGraph || (alt && !ctrl && /^(Dead|[^\sA-Za-z0-9])$/.test(key)));
