// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { expect, test, vi } from 'vitest';
import type { HexCommand } from './keyCommands';
import { lookingOnly } from './lookingOnly';
import type { HexEditing } from './useHexEditor';

const REASON = 'Press Stop to edit';

/** An editor that records what reaches it, looked at only. */
function looking() {
  const editor = { canEdit: true, digit: '4', say: vi.fn(), run: vi.fn(), typeDigit: vi.fn(), typeWrong: vi.fn(), typeText: vi.fn(), paste: vi.fn(), requestSize: vi.fn(), confirmSize: vi.fn(), select: vi.fn() };
  return { editor, editing: lookingOnly(editor as unknown as HexEditing, REASON) };
}

test.each<[string, (editing: HexEditing) => void]>([
  ['a hex digit', (editing) => editing.typeDigit('4')],
  ['another character', (editing) => editing.typeWrong('x')],
  ['text', (editing) => editing.typeText('H')],
  ['a paste', (editing) => editing.paste('48', 'hex')],
  ['a new size', (editing) => editing.requestSize(8)],
  ['a confirmed size', (editing) => editing.confirmSize()],
])('%s is answered with the reason', (_name, write) => {
  const { editor, editing } = looking();
  write(editing);
  expect(editor.say).toHaveBeenCalledWith(REASON);
});

test.each<HexCommand>(['undo', 'redo', 'clear', 'clearAll', 'eraseBack', 'finishByte'])('%s does not reach the editor', (command) => {
  const { editor, editing } = looking();
  editing.run(command);
  expect(editor.run).not.toHaveBeenCalled();
});

test.each<HexCommand>(['selectAll', 'cancel', 'switchColumn'])('%s works', (command) => {
  const { editor, editing } = looking();
  editing.run(command);
  expect(editor.run).toHaveBeenCalledWith(command);
});

test('a half-typed byte does not hide the one that is there', () => expect(looking().editing.digit).toBeNull());
