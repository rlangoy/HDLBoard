// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useId, useRef, type CSSProperties, type RefObject } from 'react';
import { cx } from '../../board';
import { OverlayScrollbar, useScrollMetrics } from '../OverlayScrollbar';
import type { ScrollMetrics } from '../scrollThumb';
import { hexByte } from '../uart/uartBytes';
import { asciiOf, formatAddress } from '../uart/uartTable';
import { rangeOf } from './byteEdits';
import { useGridInput } from './gridInput';
import type { GridColumn } from './keyCommands';
import { bytesPerRowIn, startsGroup, WIDE_ROW_BYTES } from './rowLayout';
import type { HexEditing } from './useHexEditor';

const ROW_HEIGHT_PX = 24;
const ROW_HEIGHT_STYLE = { '--wb-hex-row-h': `${ROW_HEIGHT_PX}px` } as CSSProperties;
/** Rows drawn above and below the view, so a fast scroll does not show gaps. */
const EXTRA_ROWS = 8;
/** The header is the grid's first row for a screen reader. */
const HEADER_ROWS = 1;

export interface HexGridProps {
  readonly editing: HexEditing;
  /** Names the grid for a screen reader. */
  readonly fileName: string;
}

/**
 * The bytes: address, bytes and their characters, 16 to a row or 8 in a narrow editor
 * (docs/impl_hex_editor.md § 2).
 * One tab stop that keeps the focus itself (`aria-activedescendant`), since only the rows in
 * view are drawn and a focused cell would disappear when scrolled away.
 */
export function HexGrid({ editing, fileName }: HexGridProps) {
  const id = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  // The grid's own width: what is inside it is never narrower than its rows.
  const gridWidth = useScrollMetrics(gridRef).x.viewSize;
  const bytesPerRow = bytesPerRowIn(gridWidth);
  const { y } = useScrollMetrics(viewportRef);
  const { bytes, selection } = editing;
  const rowCount = Math.ceil(bytes.length / bytesPerRow);
  const drawn = drawnRows(y, rowCount);
  // Scrolled away, the cursor's cell is not drawn and cannot be pointed at.
  const isCursorDrawn = drawn.includes(Math.floor(selection.cursor / bytesPerRow));
  useCursorInView(viewportRef, editing, bytesPerRow);
  useColumnInView(cursorHeadingId(id, editing, bytesPerRow), selection.cursor, gridWidth);
  const pageRows = Math.max(Math.floor(y.viewSize / ROW_HEIGHT_PX) - 1, 1);
  const handlers = useGridInput(editing, { bytesPerRow, pageRows });
  return (
    <div
      ref={gridRef}
      className={cx('wb-hexgrid', bytesPerRow === WIDE_ROW_BYTES && 'is-wide', editing.column === 'ascii' && 'is-text')}
      style={ROW_HEIGHT_STYLE}
      role="grid"
      tabIndex={0}
      aria-label={`Bytes of ${fileName}`}
      aria-multiselectable="true"
      aria-rowcount={rowCount + HEADER_ROWS}
      aria-activedescendant={isCursorDrawn ? cellId(id, editing.column, selection.cursor) : undefined}
      {...handlers}
    >
      <HeaderRow gridId={id} bytesPerRow={bytesPerRow} />
      <div className="wb-hexgrid__body" role="presentation">
        <div className="wb-hexgrid__viewport wb-scrollbar-host" role="presentation" ref={viewportRef}>
          <div className="wb-hexgrid__rows" role="rowgroup" style={{ height: rowCount * ROW_HEIGHT_PX }}>
            {drawn.map((row) => <ByteRow key={row} gridId={id} row={row} bytesPerRow={bytesPerRow} editing={editing} />)}
          </div>
        </div>
        <OverlayScrollbar targetRef={viewportRef} axis="y" metrics={y} />
      </div>
    </div>
  );
}

/** The rows to draw: those in view and a few on each side. */
function drawnRows({ position, viewSize }: ScrollMetrics, rowCount: number): number[] {
  const first = Math.max(Math.floor(position / ROW_HEIGHT_PX) - EXTRA_ROWS, 0);
  const end = Math.min(Math.ceil((position + viewSize) / ROW_HEIGHT_PX) + EXTRA_ROWS, rowCount);
  return Array.from({ length: Math.max(end - first, 0) }, (_, at) => first + at);
}

const cellId = (gridId: string, column: GridColumn, address: number): string => `${gridId}-${column}-${address}`;

/** `heading`: the position of a byte's column, or the ASCII column. */
const headingId = (gridId: string, heading: number | 'ascii'): string => `${gridId}-heading-${heading}`;

/** The heading over the column that is typed in. */
const cursorHeadingId = (gridId: string, { column, selection }: HexEditing, bytesPerRow: number): string =>
  headingId(gridId, column === 'ascii' ? 'ascii' : selection.cursor % bytesPerRow);

/** The class of a byte, or of its heading, in `column` of the row. */
const byteClass = (column: number): string => cx('wb-hexgrid__byte', startsGroup(column) && 'is-group-start');

function HeaderRow({ gridId, bytesPerRow }: { gridId: string; bytesPerRow: number }) {
  const columns = Array.from({ length: bytesPerRow }, (_, column) => column);
  return (
    <div className="wb-hexgrid__row is-header" role="row" aria-rowindex={1}>
      <span role="columnheader" className="wb-hexgrid__address">Addr</span>
      {columns.map((column) => (
        <span key={column} id={headingId(gridId, column)} role="columnheader" className={byteClass(column)}>{hexByte(column)}</span>
      ))}
      <span id={headingId(gridId, 'ascii')} role="columnheader" aria-colspan={bytesPerRow} className="wb-hexgrid__ascii">ASCII</span>
    </div>
  );
}

/** What the row at `start` shows: a hex cell and a character for each of its bytes. */
function cellsOf({ bytes, selection, digit }: HexEditing, start: number, bytesPerRow: number) {
  const { from, to } = rangeOf(selection);
  return Array.from(bytes.subarray(start, start + bytesPerRow), (value, column) => {
    const address = start + column;
    const isCursor = address === selection.cursor;
    const isSelected = address >= from && address < to;
    const stateClass = cx(isSelected && 'is-selected', isCursor && 'is-cursor');
    return { value, address, isSelected, stateClass, typed: isCursor ? digit : null };
  });
}

interface ByteRowProps {
  readonly gridId: string;
  readonly row: number;
  readonly bytesPerRow: number;
  readonly editing: HexEditing;
}

function ByteRow({ gridId, row, bytesPerRow, editing }: ByteRowProps) {
  const start = row * bytesPerRow;
  const cells = cellsOf(editing, start, bytesPerRow);
  return (
    <div className="wb-hexgrid__row" role="row" aria-rowindex={row + 1 + HEADER_ROWS} style={{ top: row * ROW_HEIGHT_PX }}>
      <span role="rowheader" className="wb-hexgrid__address">{formatAddress(start)}</span>
      {cells.map(({ value, address, isSelected, stateClass, typed }) => (
        <span
          key={address}
          id={cellId(gridId, 'hex', address)}
          role="gridcell"
          aria-selected={isSelected}
          data-address={address}
          className={cx(byteClass(address - start), stateClass, typed !== null && 'is-typing')}
        >
          {typed === null ? hexByte(value) : `${typed}_`}
        </span>
      ))}
      <span role="presentation" className="wb-hexgrid__ascii" data-column="ascii">
        {cells.map(({ value, address, isSelected, stateClass }) => (
          <span
            key={address}
            id={cellId(gridId, 'ascii', address)}
            role="gridcell"
            aria-selected={isSelected}
            data-address={address}
            className={cx('wb-hexgrid__character', stateClass)}
          >
            {asciiOf(value)}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Scrolls just far enough to show the cursor's row when the cursor moves, a byte is typed or the rows change length. */
function useCursorInView(viewportRef: RefObject<HTMLDivElement>, { selection: { cursor }, digit }: HexEditing, bytesPerRow: number) {
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const top = Math.floor(cursor / bytesPerRow) * ROW_HEIGHT_PX;
    const lowest = top + ROW_HEIGHT_PX - viewport.clientHeight;
    if (viewport.scrollTop > top) viewport.scrollTop = top;
    else if (viewport.scrollTop < lowest) viewport.scrollTop = lowest;
  }, [viewportRef, cursor, digit, bytesPerRow]);
}

/**
 * In a narrow editor the grid also scrolls sideways: shows the column that is typed in. By its
 * heading, which is always drawn, and so never moves the rows. Again at each move of the cursor,
 * as the student may have scrolled away since, and when the grid gets another width.
 */
function useColumnInView(shownHeadingId: string, cursor: number, gridWidth: number) {
  useEffect(() => {
    // In braces: newer browsers return a Promise here, which React would take for the effect's cleanup.
    document.getElementById(shownHeadingId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shownHeadingId, cursor, gridWidth]);
}
