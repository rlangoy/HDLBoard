// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What a key press in the grid asks for, apart from moving (gridKeys.ts). Pure. */

export type HexCommand = 'undo' | 'redo' | 'selectAll' | 'clear' | 'cancel' | 'finishByte';

export interface KeyPress {
  readonly key: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
}

const KEYS: Readonly<Record<string, HexCommand>> = { Delete: 'clear', Backspace: 'clear', Escape: 'cancel', Enter: 'finishByte' };
const CTRL_KEYS: Readonly<Record<string, HexCommand>> = { z: 'undo', y: 'redo', a: 'selectAll' };

export function commandOf({ key, ctrl, shift }: KeyPress): HexCommand | undefined {
  if (!ctrl) return KEYS[key];
  const command = CTRL_KEYS[key.toLowerCase()];
  return command === 'undo' && shift ? 'redo' : command;
}

export const isHexDigit = (key: string): boolean => /^[0-9A-Fa-f]$/.test(key);

/** A letter or sign that is no hex digit: typed by mistake, so it deserves an answer. */
export const isWrongCharacter = (key: string): boolean => [...key].length === 1 && key !== ' ' && !isHexDigit(key);
