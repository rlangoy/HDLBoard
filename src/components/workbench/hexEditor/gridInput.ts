// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the keyboard, the pointer and the clipboard do in the grid (docs/impl_hex_editor.md § 2). */

import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';
import { selectedText } from './asciiText';
import { selectedHex, selectOnly } from './byteEdits';
import { movedCursor, type GridPlace } from './gridKeys';
import { commandOf, isCharacter, isComposed, isHexDigit, isWrongCharacter, type GridColumn, type KeyPress } from './keyCommands';
import type { HexEditing } from './useHexEditor';

/** How the grid shows the bytes just now, which decides how far a key moves the cursor. */
export type GridView = Pick<GridPlace, 'bytesPerRow' | 'pageRows'>;

/** The grid's event handlers: keyboard, pointer and clipboard. */
export function useGridInput(editing: HexEditing, view: GridView) {
  const isDragging = useDragging();
  return { ...keyInput(editing, view), ...pointerInput(editing, isDragging), ...clipboardInput(editing) };
}

/** Whether a drag that began on a byte is going on: `pointerInput` starts it, and any release ends it. */
function useDragging(): MutableRefObject<boolean> {
  const isDragging = useRef(false);
  useEffect(() => {
    const end = () => {
      isDragging.current = false;
    };
    // On the window: the button may be released outside the grid.
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);
  return isDragging;
}

interface CellPlace {
  readonly address: number;
  readonly column: GridColumn;
}

/** The byte under the pointer, and which of its two cells it is. */
function placeAt(event: PointerEvent): CellPlace | undefined {
  const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-address]');
  return cell ? { address: Number(cell.dataset.address), column: cell.closest('[data-column="ascii"]') ? 'ascii' : 'hex' } : undefined;
}

const moveCursor = ({ select }: HexEditing, cursor: number): void => select(selectOnly(cursor));

const extendSelection = ({ selection, select }: HexEditing, cursor: number): void => select({ anchor: selection.anchor, cursor });

/** Shift keeps the bytes from where the selection began. */
const moveOf = ({ shiftKey }: KeyboardEvent | PointerEvent) => (shiftKey ? extendSelection : moveCursor);

/** Whether the key was one that writes something, right or wrong. */
function typeKey(editing: HexEditing, key: string): boolean {
  if (editing.column === 'ascii' && isCharacter(key)) editing.typeText(key);
  else if (isHexDigit(key)) editing.typeDigit(key);
  else if (isWrongCharacter(key)) editing.say(`“${key}” is not a hex digit. Use 0-9 and A-F, or click in the ASCII column to type text.`);
  else return false;
  return true;
}

/** The key pressed, or undefined for a shortcut of the browser's menus. */
function pressOf(event: KeyboardEvent): KeyPress | undefined {
  const { key, shiftKey: shift, altKey: alt } = event;
  const composed = isComposed(key, { alt, ctrl: event.ctrlKey, meta: event.metaKey, altGraph: event.getModifierState('AltGraph') });
  if (alt && !composed) return undefined;
  return { key, shift, ctrl: !composed && (event.ctrlKey || event.metaKey) };
}

function keyInput(editing: HexEditing, view: GridView) {
  const { bytes, selection, column } = editing;
  const onKeyDown = (event: KeyboardEvent) => {
    const press = pressOf(event);
    if (press === undefined) return;
    const command = commandOf(press, column);
    const cursor = bytes.length === 0 ? undefined : movedCursor(press, { cursor: selection.cursor, size: bytes.length, ...view });
    if (command !== undefined) editing.run(command);
    else if (cursor !== undefined) moveOf(event)(editing, cursor);
    else if (press.ctrl || !typeKey(editing, press.key)) return;
    event.preventDefault();
  };
  return { onKeyDown };
}

function pointerInput(editing: HexEditing, isDragging: MutableRefObject<boolean>) {
  const onPointerDown = (event: PointerEvent) => {
    const place = placeAt(event);
    if (event.button !== 0 || place === undefined) return;
    editing.chooseColumn(place.column);
    moveOf(event)(editing, place.address);
    isDragging.current = true;
  };
  /** A drag stays in the column it began in. */
  const onPointerMove = (event: PointerEvent) => {
    const address = isDragging.current && event.buttons === 1 ? placeAt(event)?.address : undefined;
    if (address !== undefined && address !== editing.selection.cursor) extendSelection(editing, address);
  };
  return { onPointerDown, onPointerMove };
}

/** The exact bytes of copied text, as hex: the clipboard's own text may get other line breaks. */
const BYTES_FORMAT = 'application/x-hdlboard-bytes';
const NOT_TEXT = 'Nothing was copied: some of the selected bytes are not text. Select them among the hex bytes to copy them.';

function clipboardInput(editing: HexEditing) {
  const { bytes, selection, column } = editing;
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    const text = column === 'ascii' ? selectedText(bytes, selection) : selectedHex(bytes, selection);
    if (text === undefined) return editing.say(NOT_TEXT);
    event.clipboardData.setData('text/plain', text);
    if (column === 'ascii') event.clipboardData.setData(BYTES_FORMAT, selectedHex(bytes, selection));
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    const exactBytes = column === 'ascii' ? event.clipboardData.getData(BYTES_FORMAT) : '';
    if (exactBytes !== '') editing.paste(exactBytes, 'hex');
    else editing.paste(event.clipboardData.getData('text/plain'), column);
  };
  return { onCopy, onPaste };
}
