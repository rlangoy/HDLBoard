// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useId, useRef, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { cx } from '../../board';
import { OverlayScrollbar, useScrollMetrics } from '../OverlayScrollbar';
import { hexByte } from '../uart/uartBytes';
import { asciiOf, BYTES_PER_ROW, formatAddress } from '../uart/uartTable';
import { rangeOf, selectedHex, selectOnly } from './byteEdits';
import { movedCursor } from './gridKeys';
import { commandOf, isHexDigit, isWrongCharacter } from './keyCommands';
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
  const handlers = useGridInput(editing, Math.max(Math.floor(y.viewSize / ROW_HEIGHT_PX) - 1, 1));
  return (
    <div
      className="wb-hexgrid"
      role="grid"
      tabIndex={0}
      aria-label={`Bytes of ${fileName}`}
      aria-multiselectable="true"
      aria-rowcount={rowCount + HEADER_ROWS}
      aria-activedescendant={isCursorDrawn ? cellId(id, selection.cursor) : undefined}
      {...handlers}
    >
      <HeaderRow />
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

const cellId = (gridId: string, address: number): string => `${gridId}-${address}`;

function HeaderRow() {
  return (
    <div className="wb-hexgrid__row is-header" role="row" aria-rowindex={1}>
      <span role="columnheader" className="wb-hexgrid__address">Addr</span>
      {COLUMNS.map((column) => (
        <span key={column} role="columnheader" className="wb-hexgrid__byte">{hexByte(column)}</span>
      ))}
      <span role="columnheader" className="wb-hexgrid__ascii">ASCII</span>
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
        <span key={address} id={cellId(gridId, address)} role="gridcell" aria-selected={look !== ''} data-address={address} className={cx('wb-hexgrid__byte', look, typed !== null && 'is-typing')}>
          {typed === null ? hexByte(value) : `${typed}_`}
        </span>
      ))}
      <span role="gridcell" aria-readonly="true" className="wb-hexgrid__ascii">
        {cells.map(({ value, address, look }) => (
          <span key={address} data-address={address} className={cx('wb-hexgrid__character', look)}>{asciiOf(value)}</span>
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

/** The byte under the pointer, in either column. */
function addressAt(event: PointerEvent): number | undefined {
  const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-address]');
  return cell ? Number(cell.dataset.address) : undefined;
}

function useGridInput(editing: HexEditing, pageRows: number) {
  const { bytes, selection, select } = editing;
  const extendOr = (extend: boolean, cursor: number) => select(extend ? { anchor: selection.anchor, cursor } : selectOnly(cursor));

  /** Whether the key was one that writes something, right or wrong. */
  const typeCharacter = (key: string): boolean => {
    if (isHexDigit(key)) editing.typeDigit(key);
    else if (isWrongCharacter(key)) editing.say(`“${key}” is not a hex digit. Use 0-9 and A-F.`);
    else return false;
    return true;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey) return;
    const { key, shiftKey: shift } = event;
    const ctrl = event.ctrlKey || event.metaKey;
    const command = commandOf({ key, ctrl, shift });
    const cursor = bytes.length === 0 ? undefined : movedCursor({ key, ctrl }, { cursor: selection.cursor, size: bytes.length, pageRows });
    if (command !== undefined) editing.run(command);
    else if (cursor !== undefined) extendOr(shift, cursor);
    else if (ctrl || !typeCharacter(key)) return;
    event.preventDefault();
  };
  const onPointerDown = (event: PointerEvent) => {
    const address = addressAt(event);
    if (event.button === 0 && address !== undefined) extendOr(event.shiftKey, address);
  };
  const onPointerMove = (event: PointerEvent) => {
    const address = addressAt(event);
    if (event.buttons === 1 && address !== undefined && address !== selection.cursor) extendOr(true, address);
  };
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.clipboardData.setData('text/plain', selectedHex(bytes, selection));
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    editing.paste(event.clipboardData.getData('text/plain'));
  };
  return { onKeyDown, onPointerDown, onPointerMove, onCopy, onPaste };
}
