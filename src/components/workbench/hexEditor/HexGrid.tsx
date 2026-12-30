// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useId, useRef, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { cx } from '../../board';
import { OverlayScrollbar, useScrollMetrics } from '../OverlayScrollbar';
import { hexByte } from '../uart/uartBytes';
import { asciiOf, BYTES_PER_ROW, formatAddress } from '../uart/uartTable';
import { selectedText } from './asciiText';
import { rangeOf, selectedHex, selectOnly } from './byteEdits';
import { movedCursor } from './gridKeys';
import { commandOf, isCharacter, isComposed, isHexDigit, isWrongCharacter, type GridColumn, type KeyPress } from './keyCommands';
import type { HexEditing } from './useHexEditor';

/** Keep in step with --wb-hex-row-h in HexEditor.css. */
const ROW_HEIGHT_PX = 24;
/** Rows drawn above and below the view, so a fast scroll does not show gaps. */
const EXTRA_ROWS = 8;
/** The header is the grid's first row for a screen reader. */
const HEADER_ROWS = 1;
const COLUMNS = Array.from({ length: BYTES_PER_ROW }, (_, column) => column);

export interface HexGridProps {
  readonly editing: HexEditing;
  /** Names the grid for a screen reader. */
  readonly fileName: string;
}

/**
 * The bytes: address, eight bytes and their characters to a row (docs/impl_hex_editor.md § 2).
 * One tab stop that keeps the focus itself (`aria-activedescendant`), since only the rows in
 * view are drawn and a focused cell would disappear when scrolled away.
 */
export function HexGrid({ editing, fileName }: HexGridProps) {
  const id = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const { y } = useScrollMetrics(viewportRef);
  const { bytes, selection } = editing;
  const rowCount = Math.ceil(bytes.length / BYTES_PER_ROW);
  const first = Math.max(Math.floor(y.position / ROW_HEIGHT_PX) - EXTRA_ROWS, 0);
  const last = Math.min(Math.ceil((y.position + y.viewSize) / ROW_HEIGHT_PX) + EXTRA_ROWS, rowCount);
  const cursorRow = Math.floor(selection.cursor / BYTES_PER_ROW);
  // Scrolled away, the cursor's cell is not drawn and cannot be pointed at.
  const isCursorDrawn = cursorRow >= first && cursorRow < last;
  useCursorInView(viewportRef, editing);
  useColumnInView(headingId(id, editing.column === 'ascii' ? 'ascii' : selection.cursor % BYTES_PER_ROW), selection.cursor);
  const handlers = gridInput(editing, Math.max(Math.floor(y.viewSize / ROW_HEIGHT_PX) - 1, 1));
  return (
    <div
      className={cx('wb-hexgrid', editing.column === 'ascii' && 'is-text')}
      role="grid"
      tabIndex={0}
      aria-label={`Bytes of ${fileName}`}
      aria-multiselectable="true"
      aria-rowcount={rowCount + HEADER_ROWS}
      aria-activedescendant={isCursorDrawn ? cellId(id, editing.column, selection.cursor) : undefined}
      {...handlers}
    >
      <HeaderRow gridId={id} />
      <div className="wb-hexgrid__body" role="presentation">
        <div className="wb-hexgrid__viewport wb-scrollbar-host" role="presentation" ref={viewportRef}>
          <div className="wb-hexgrid__rows" role="rowgroup" style={{ height: rowCount * ROW_HEIGHT_PX }}>
            {Array.from({ length: Math.max(last - first, 0) }, (_, at) => (
              <ByteRow key={first + at} gridId={id} row={first + at} editing={editing} />
            ))}
          </div>
        </div>
        <OverlayScrollbar targetRef={viewportRef} axis="y" metrics={y} />
      </div>
    </div>
  );
}

const cellId = (gridId: string, column: GridColumn, address: number): string => `${gridId}-${column}-${address}`;

/** `heading`: the position of a byte's column, or the ASCII column. */
const headingId = (gridId: string, heading: number | 'ascii'): string => `${gridId}-heading-${heading}`;

function HeaderRow({ gridId }: { gridId: string }) {
  return (
    <div className="wb-hexgrid__row is-header" role="row" aria-rowindex={1}>
      <span role="columnheader" className="wb-hexgrid__address">Addr</span>
      {COLUMNS.map((column) => (
        <span key={column} id={headingId(gridId, column)} role="columnheader" className="wb-hexgrid__byte">{hexByte(column)}</span>
      ))}
      <span id={headingId(gridId, 'ascii')} role="columnheader" aria-colspan={BYTES_PER_ROW} className="wb-hexgrid__ascii">ASCII</span>
    </div>
  );
}

function ByteRow({ gridId, row, editing }: { gridId: string; row: number; editing: HexEditing }) {
  const start = row * BYTES_PER_ROW;
  const { from, to } = rangeOf(editing.selection);
  const cells = Array.from(editing.bytes.subarray(start, start + BYTES_PER_ROW), (value, column) => {
    const address = start + column;
    const isCursor = address === editing.selection.cursor;
    return { value, address, look: cx(address >= from && address < to && 'is-selected', isCursor && 'is-cursor'), typed: isCursor ? editing.digit : null };
  });
  return (
    <div className="wb-hexgrid__row" role="row" aria-rowindex={row + 1 + HEADER_ROWS} style={{ top: row * ROW_HEIGHT_PX }}>
      <span role="rowheader" className="wb-hexgrid__address">{formatAddress(start)}</span>
      {cells.map(({ value, address, look, typed }) => (
        <span key={address} id={cellId(gridId, 'hex', address)} role="gridcell" aria-selected={look !== ''} data-address={address} className={cx('wb-hexgrid__byte', look, typed !== null && 'is-typing')}>
          {typed === null ? hexByte(value) : `${typed}_`}
        </span>
      ))}
      <span role="presentation" className="wb-hexgrid__ascii" data-column="ascii">
        {cells.map(({ value, address, look }) => (
          <span key={address} id={cellId(gridId, 'ascii', address)} role="gridcell" aria-selected={look !== ''} data-address={address} className={cx('wb-hexgrid__character', look)}>
            {asciiOf(value)}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Scrolls just far enough to show the cursor's row when the cursor moves or a byte is typed. */
function useCursorInView(viewportRef: RefObject<HTMLDivElement>, { selection: { cursor }, digit }: HexEditing) {
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const top = Math.floor(cursor / BYTES_PER_ROW) * ROW_HEIGHT_PX;
    const lowest = top + ROW_HEIGHT_PX - viewport.clientHeight;
    if (viewport.scrollTop > top) viewport.scrollTop = top;
    else if (viewport.scrollTop < lowest) viewport.scrollTop = lowest;
  }, [viewportRef, cursor, digit]);
}

/**
 * In a narrow editor the grid also scrolls sideways: shows the column that is typed in. By its
 * heading, which is always drawn, and so never moves the rows. Again at each move of the cursor,
 * as the student may have scrolled away since.
 */
function useColumnInView(cursorHeadingId: string, cursor: number) {
  useEffect(() => {
    // In braces: newer browsers return a Promise here, which React would take for the effect's cleanup.
    document.getElementById(cursorHeadingId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cursorHeadingId, cursor]);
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

function gridInput(editing: HexEditing, pageRows: number) {
  return { ...keyInput(editing, pageRows), ...pointerInput(editing), ...clipboardInput(editing) };
}

function moveCursor({ selection, select }: HexEditing, cursor: number, extend: boolean): void {
  select(extend ? { anchor: selection.anchor, cursor } : selectOnly(cursor));
}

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

function keyInput(editing: HexEditing, pageRows: number) {
  const { bytes, selection, column } = editing;
  const onKeyDown = (event: KeyboardEvent) => {
    const press = pressOf(event);
    if (press === undefined) return;
    const command = commandOf(press, column);
    const cursor = bytes.length === 0 ? undefined : movedCursor(press, { cursor: selection.cursor, size: bytes.length, pageRows });
    if (command !== undefined) editing.run(command);
    else if (cursor !== undefined) moveCursor(editing, cursor, press.shift);
    else if (press.ctrl || !typeKey(editing, press.key)) return;
    event.preventDefault();
  };
  return { onKeyDown };
}

function pointerInput(editing: HexEditing) {
  const onPointerDown = (event: PointerEvent) => {
    const place = placeAt(event);
    if (event.button !== 0 || place === undefined) return;
    editing.chooseColumn(place.column);
    moveCursor(editing, place.address, event.shiftKey);
  };
  /** A drag stays in the column it began in. */
  const onPointerMove = (event: PointerEvent) => {
    const place = placeAt(event);
    if (event.buttons === 1 && place !== undefined && place.address !== editing.selection.cursor) moveCursor(editing, place.address, true);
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
