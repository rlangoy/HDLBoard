// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Both view (docs/impl_rs232_terminal.md § 4.3): the received bytes as a hex editor shows
 * them, Address | Hex | ASCII, eight bytes to a row. A click on a byte in one column marks it
 * there, and the same byte in the other column more lightly, until another byte is clicked or
 * the data is cleared.
 */

import { memo, type MouseEvent } from 'react';
import { cx } from '../../board';
import { MarkLine } from './UartMarkLine';
import { FRAMING_HINT, UNKNOWN_HINT } from './uartTexts';
import { BYTES_PER_ROW, formatAddress, sameSelection, selectionIn, type ByteSelection, type BytesRow, type TableCell, type TableRow } from './uartTable';

const POSITIONS = Array.from({ length: BYTES_PER_ROW }, (_, position) => position.toString(16).toUpperCase().padStart(2, '0'));
/** What a frame with an unknown bit shows instead of its value (uartTable.ts). */
const UNKNOWN_HEX = '??';
/** Address, the eight bytes, ASCII. */
const COLUMNS = BYTES_PER_ROW + 2;

export interface UartByteTableProps {
  readonly rows: readonly TableRow[];
  readonly selection: ByteSelection | undefined;
  readonly onSelect: (selection: ByteSelection) => void;
}

export function UartByteTable({ rows, selection, onSelect }: UartByteTableProps) {
  const onClick = (event: MouseEvent) => {
    const picked = selectionAt(event.target);
    if (picked !== undefined) onSelect(picked);
  };
  return (
    <table className="pb-uart-table" aria-label="Received bytes">
      <thead>
        <tr>
          <th rowSpan={2} scope="col">Address</th>
          <th colSpan={BYTES_PER_ROW} scope="colgroup">Hex bytes ({POSITIONS[0]}–{POSITIONS[BYTES_PER_ROW - 1]})</th>
          <th rowSpan={2} scope="col">ASCII</th>
        </tr>
        <tr>
          {POSITIONS.map((position) => <th key={position} scope="col" className="pb-uart-table__position">{position}</th>)}
        </tr>
      </thead>
      <tbody onClick={onClick}>
        {rows.map((row) => (row.kind === 'mark'
          ? <tr key={row.key} className="pb-uart-table__mark"><td colSpan={COLUMNS}><MarkLine mark={row.mark} /></td></tr>
          : <ByteRow key={row.key} row={row} selection={selectionIn(row, selection)} />))}
      </tbody>
    </table>
  );
}

/** The byte under a click, from the cell's data attributes; one handler serves the whole table. */
function selectionAt(target: EventTarget): ByteSelection | undefined {
  const cell = (target as Element).closest<HTMLElement>('[data-address]');
  if (cell === null) return undefined;
  return { address: Number(cell.dataset.address), side: cell.dataset.side === 'ascii' ? 'ascii' : 'hex' };
}

interface ByteRowProps {
  readonly row: BytesRow;
  /** The selection when it is in this row. */
  readonly selection: ByteSelection | undefined;
}

// Drawn again only when its bytes or its part of the selection change: a flood of data adds rows.
const ByteRow = memo(function ByteRow({ row, selection }: ByteRowProps) {
  return (
    <tr>
      <th scope="row" className="pb-uart-table__address">{formatAddress(row.address)}</th>
      {POSITIONS.map((position, index) => {
        const cell = row.cells[index];
        return cell === undefined
          ? <td key={position} />
          : <td key={position} {...cellProps(cell, 'hex', selection)}>{cell.hex}</td>;
      })}
      <td className="pb-uart-table__ascii">
        {row.cells.map((cell) => <span key={cell.address} {...cellProps(cell, 'ascii', selection)}>{cell.ascii}</span>)}
      </td>
    </tr>
  );
}, (before, after) => before.row.signature === after.row.signature && sameSelection(before.selection, after.selection));

/** A byte's cell in one column: where clicks find it, and how it is marked. */
function cellProps(cell: TableCell, side: ByteSelection['side'], selection: ByteSelection | undefined) {
  const picked = selection?.address === cell.address;
  return {
    'data-address': cell.address,
    'data-side': side,
    className: cx('pb-uart-table__byte', cell.error && 'is-error', picked && (selection?.side === side ? 'is-selected' : 'is-partner')),
    title: errorHint(cell),
  };
}

/** Why a cell is red, as its tooltip; none for a good byte. */
function errorHint(cell: TableCell): string | undefined {
  if (!cell.error) return undefined;
  return cell.hex === UNKNOWN_HEX ? UNKNOWN_HINT : `Framing error. ${FRAMING_HINT}`;
}
