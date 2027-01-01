// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useState } from 'react';
import {
  clampSelection, cleared, dropsData, overwritten, pasteOf, rangeOf, recorded, redone, resized, sameBytes, selectOnly, undone, type EditHistory, type HistoryStep, type Selection,
} from './byteEdits';
import { ACCENT_HINT, byteOfCharacter, isCertainAfterAccent, notAsciiReason, textPasteOf } from './asciiText';
import type { HexHistories } from './hexHistories';
import { formatHex } from './hexText';
import type { GridColumn, HexCommand } from './keyCommands';

const HEX_RADIX = 16;

export interface HexEditorOptions {
  readonly fileId: string;
  /** The file's text, and the bytes in it. */
  readonly text: string;
  readonly bytes: Uint8Array;
  readonly histories: HexHistories;
  /** The new text, and the bytes in it. */
  readonly onChange: (text: string, bytes: Uint8Array) => void;
}

export interface HexEditing {
  /** False when the bytes can only be looked at (`lookingOnly`). */
  readonly canEdit: boolean;
  readonly bytes: Uint8Array;
  readonly selection: Selection;
  /** The column the keyboard writes in. */
  readonly column: GridColumn;
  readonly chooseColumn: (column: GridColumn) => void;
  /** The first digit of a byte being typed. */
  readonly digit: string | null;
  /** What the last action has to say, in the line above the status bar. */
  readonly notice: string;
  readonly say: (notice: string) => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly select: (selection: Selection) => void;
  readonly typeDigit: (digit: string) => void;
  /** A character that is no hex digit, in the hex column. */
  readonly typeWrong: (character: string) => void;
  readonly typeText: (character: string) => void;
  /** Writes `text`, read as hex bytes or as characters. */
  readonly paste: (text: string, as: GridColumn) => void;
  readonly run: (command: HexCommand) => void;
  /** A size that would drop data, waiting for the student's answer. */
  readonly pendingSize: number | null;
  readonly requestSize: (size: number) => void;
  /** Resizes to the pending size, or keeps the memory as it is. */
  readonly confirmSize: () => void;
  readonly cancelSize: () => void;
}

const notHexNotice = (character: string): string =>
  `“${character}” is not a hex digit. Use 0-9 and A-F, or click in the ASCII column to type text.`;

const resizedNotice = (size: number): string =>
  `The memory is now ${size} ${size === 1 ? 'byte' : 'bytes'}. If your code already loads it, copy the code from Generate HDL again: the size is written in it.`;

/** What the last keys left unfinished: the state between two key presses. */
function useTyping() {
  const [digit, setDigit] = useState<string | null>(null);
  /** The last byte was just written: the cursor stands on it, as there is nothing after it. */
  const [wroteLast, setWroteLast] = useState(false);
  /** An accent key was pressed, and waits for its letter. */
  const [isAccent, setAccent] = useState(false);
  const endTyping = () => {
    setDigit(null);
    setWroteLast(false);
    setAccent(false);
  };
  return { digit, setDigit, wroteLast, setWroteLast, isAccent, setAccent, endTyping };
}

/** The cursor, a half-typed byte and the last message, with the one way to change and to restore the bytes. */
function useEditorState({ fileId, text, bytes, histories, onChange }: HexEditorOptions) {
  const [chosen, setSelection] = useState<Selection>(selectOnly(0));
  const [notice, say] = useState('');
  const { endTyping, ...typing } = useTyping();
  const selection = clampSelection(chosen, bytes.length);
  const history = histories.of(fileId, text);
  const now = { bytes, cursor: selection.cursor };

  const select = (next: Selection) => {
    setSelection(next);
    endTyping();
    say('');
  };
  const change = (next: Uint8Array, nextHistory: EditHistory) => {
    const nextText = formatHex(next);
    histories.keep(fileId, { text: nextText, history: nextHistory });
    onChange(nextText, next);
  };
  const edit = (next: Uint8Array, selectionAfter: Selection) => {
    select(selectionAfter);
    if (!sameBytes(next, bytes)) change(next, recorded(history, now));
  };
  const restore = (step: HistoryStep | undefined) => {
    if (step === undefined) return;
    select(selectOnly(step.restored.cursor));
    change(step.restored.bytes, step.history);
  };
  return {
    ...typing, bytes, selection, notice, say, select, edit,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undo: () => restore(undone(history, now)),
    redo: () => restore(redone(history, now)),
  };
}

type EditorState = ReturnType<typeof useEditorState>;

/** Typing and pasting: both overwrite from the selection's first byte on, and leave the cursor after what they wrote. */
function byteWriter(state: EditorState) {
  const { bytes, selection, digit, setDigit, setWroteLast, say, select, edit } = state;
  const start = rangeOf(selection).from;
  const write = (at: number, values: readonly number[]) => {
    const end = at + values.length;
    edit(overwritten(bytes, at, values), selectOnly(Math.min(end, bytes.length - 1)));
    setWroteLast(end === bytes.length);
  };
  const writeByte = (digits: string) => write(start, [parseInt(digits, HEX_RADIX)]);
  return {
    typeDigit: (typed: string) => {
      if (bytes.length === 0) return;
      if (digit !== null) return writeByte(digit + typed);
      select(selectOnly(start));
      setDigit(typed.toUpperCase());
    },
    ...textWriter(state, (value) => write(start, [value])),
    finishByte: () => digit !== null && writeByte(digit),
    paste: (text: string, as: GridColumn) => {
      const read = as === 'ascii' ? textPasteOf : pasteOf;
      const pasted = read(text, start, bytes.length);
      if (!pasted.ok) say(pasted.reason);
      else if (pasted.values.length > 0) write(start, pasted.values);
    },
  };
}

/** The keys of the ASCII column. */
function textWriter({ bytes, selection, wroteLast, isAccent, setAccent, say, edit }: EditorState, writeByte: (value: number) => void) {
  const { from, to } = rangeOf(selection);
  return {
    typeText: (character: string) => {
      if (bytes.length === 0) return;
      setAccent(false);
      if (isAccent && !isCertainAfterAccent(character)) return;
      const value = byteOfCharacter(character);
      if (value === undefined) say(notAsciiReason(character));
      else writeByte(value);
    },
    accent: () => {
      setAccent(true);
      say(ACCENT_HINT);
    },
    eraseBack: () => {
      if (to - from > 1 || wroteLast) edit(cleared(bytes, selection), selectOnly(from));
      else if (from > 0) edit(overwritten(bytes, from - 1, [0]), selectOnly(from - 1));
    },
  };
}

/** The Size field: a size that would drop data waits for an answer. */
function useMemorySize({ bytes, selection, edit, say }: EditorState) {
  const [pendingSize, setPendingSize] = useState<number | null>(null);
  const resize = (size: number) => {
    edit(resized(bytes, size), selectOnly(Math.min(selection.cursor, size - 1)));
    say(resizedNotice(size));
  };
  return {
    pendingSize,
    requestSize: (size: number) => {
      if (size === bytes.length) return;
      if (dropsData(bytes, size)) setPendingSize(size);
      else resize(size);
    },
    confirmSize: () => {
      setPendingSize(null);
      if (pendingSize !== null) resize(pendingSize);
    },
    cancelSize: () => setPendingSize(null),
  };
}

/** The state and actions of one memory file in the HEX editor (docs/impl_hex_editor.md § 2). */
export function useHexEditor(options: HexEditorOptions): HexEditing {
  const state = useEditorState(options);
  const [column, setColumn] = useState<GridColumn>('hex');
  const memorySize = useMemorySize(state);
  const { bytes, selection, digit, setDigit, notice, say, select, edit, canUndo, canRedo, undo, redo } = state;
  const { typeDigit, typeText, accent, eraseBack, finishByte, paste } = byteWriter(state);
  const chooseColumn = (next: GridColumn) => {
    setColumn(next);
    setDigit(null);
    say('');
  };
  const commands: Readonly<Record<HexCommand, () => void>> = {
    undo, redo, finishByte, eraseBack, accent,
    switchColumn: () => chooseColumn(column === 'hex' ? 'ascii' : 'hex'),
    selectAll: () => select({ anchor: 0, cursor: Math.max(bytes.length - 1, 0) }),
    clear: () => (digit === null ? edit(cleared(bytes, selection), selection) : setDigit(null)),
    clearAll: () => edit(new Uint8Array(bytes.length), selection),
    cancel: () => select(selectOnly(selection.cursor)),
  };
  return {
    canEdit: true,
    typeWrong: (character) => say(notHexNotice(character)),
    bytes, selection, column, chooseColumn, digit, notice, say, select, typeDigit, typeText, paste, canUndo, canRedo,
    ...memorySize,
    run: (command) => commands[command](),
  };
}
