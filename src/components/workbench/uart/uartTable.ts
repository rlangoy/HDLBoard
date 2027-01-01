// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Both view's table (docs/impl_rs232_terminal.md § 4.3): the received bytes as a hex editor
 * shows them, eight to a row. A row starts with the receive position of its first byte, then
 * its bytes in hex, then the same bytes as characters. A mark (a new run, lost bytes, the
 * receive limit, bytes trimmed away) ends a row and has a row of its own. Pure.
 */

import { hexByte } from './uartBytes';
import { isFrame, type ReceivedFrame, type Transcript, type TranscriptItem } from './uartTranscript';

export const BYTES_PER_ROW = 8;
const ADDRESS_DIGITS = 6;
const HEX_RADIX = 16;
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;

/** What the ASCII column shows for a byte that is not a printable character. */
export const UNPRINTABLE = '.';

/** One received frame in the table. */
export interface TableCell {
  /** Its position in the receive buffer, counted from the last *Clear receive*. */
  readonly address: number;
  readonly hex: string;
  readonly ascii: string;
  /** Why the frame is not a good byte: a stop bit of 0, or a bit that was not 0 or 1. */
  readonly error?: 'framing' | 'unknown';
}

export type Mark = Exclude<TranscriptItem, ReceivedFrame>;

export interface BytesRow {
  readonly kind: 'bytes';
  readonly key: string;
  readonly address: number;
  readonly cells: readonly TableCell[];
  /** What the row shows, in one string: a row is drawn again only when this changes. */
  readonly signature: string;
}

export interface MarkRow {
  readonly kind: 'mark';
  readonly key: string;
  readonly mark: Mark;
}

export type TableRow = BytesRow | MarkRow;

/** The byte the student clicked, and the column it was clicked in. */
export interface ByteSelection {
  readonly address: number;
  readonly side: 'hex' | 'ascii';
}

export const formatAddress = (address: number, digits = ADDRESS_DIGITS): string => address.toString(HEX_RADIX).toUpperCase().padStart(digits, '0');

export const isPrintable = (value: number): boolean => value >= FIRST_PRINTABLE && value <= LAST_PRINTABLE;

export const asciiOf = (value: number): string => (isPrintable(value) ? String.fromCharCode(value) : UNPRINTABLE);

function cellOf(frame: ReceivedFrame, address: number): TableCell {
  if (frame.kind === 'unknown') return { address, hex: '??', ascii: UNPRINTABLE, error: 'unknown' };
  const cell = { address, hex: hexByte(frame.value), ascii: asciiOf(frame.value) };
  return frame.kind === 'framing' ? { ...cell, error: 'framing' } : cell;
}

function bytesRow(cells: readonly TableCell[]): BytesRow {
  const address = cells[0].address;
  const signature = cells.map((cell) => (cell.error ? `!${cell.hex}` : cell.hex)).join(' ');
  return { kind: 'bytes', key: `bytes:${address}`, address, cells, signature };
}

/** The table's rows: up to eight frames to a row, each mark on a row of its own. */
export function tableRows(transcript: Transcript): TableRow[] {
  const rows: TableRow[] = [];
  let cells: TableCell[] = [];
  let address = transcript.firstAddress;
  let marksHere = 0;
  const endRow = () => {
    if (cells.length > 0) rows.push(bytesRow(cells));
    cells = [];
  };
  for (const item of transcript.items) {
    if (isFrame(item)) {
      cells.push(cellOf(item, address));
      address += 1;
      marksHere = 0;
      if (cells.length === BYTES_PER_ROW) endRow();
    } else {
      endRow();
      rows.push({ kind: 'mark', key: `mark:${address}:${marksHere}`, mark: item });
      marksHere += 1;
    }
  }
  endRow();
  return rows;
}

/** `selection` when it is a byte of `row`, else undefined: only that row is drawn again when it changes. */
export function selectionIn(row: BytesRow, selection: ByteSelection | undefined): ByteSelection | undefined {
  if (selection === undefined) return undefined;
  const inRow = selection.address >= row.address && selection.address < row.address + row.cells.length;
  return inRow ? selection : undefined;
}

export const sameSelection = (a: ByteSelection | undefined, b: ByteSelection | undefined): boolean =>
  a?.address === b?.address && a?.side === b?.side;
