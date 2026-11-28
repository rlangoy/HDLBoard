// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The Both view's table (docs/impl_rs232_terminal.md § 4.3): rows of eight, addresses, characters, marks. */

import { describe, expect, it } from 'vitest';
import type { UartItem } from './uartItems';
import { asciiOf, formatAddress, selectionIn, tableRows, type BytesRow, type TableRow } from './uartTable';
import { EMPTY_TRANSCRIPT, MAX_TRANSCRIPT_ITEMS, withReceived, withRunStart } from './uartTranscript';

const bytes = (...values: number[]): UartItem[] => values.map((value) => ({ kind: 'byte', value }));
const text = (value: string): UartItem[] => bytes(...[...value].map((char) => char.charCodeAt(0)));
const rowsOf = (...items: UartItem[]) => tableRows(withReceived(EMPTY_TRANSCRIPT, items));
const byteRows = (rows: TableRow[]) => rows.filter((row): row is BytesRow => row.kind === 'bytes');

describe('the table', () => {
  it('puts eight bytes on a row', () => {
    expect(rowsOf(...text('Hello FPGA world')).map((row) => row.kind === 'bytes' && row.cells.length)).toEqual([8, 8]);
  });

  it('starts each row at the position of its first byte', () => {
    expect(byteRows(rowsOf(...text('Hello FPGA world!'))).map((row) => row.address)).toEqual([0, 8, 16]);
  });

  it('shows each byte as two hex digits', () => {
    expect(byteRows(rowsOf(...bytes(0x48, 0x0d)))[0].cells.map((cell) => cell.hex)).toEqual(['48', '0D']);
  });

  it('shows the same bytes as characters', () => {
    expect(byteRows(rowsOf(...text('Hi')))[0].cells.map((cell) => cell.ascii).join('')).toBe('Hi');
  });

  it('ends a row at a mark, which has a row of its own', () => {
    const transcript = withReceived(withRunStart(withReceived(EMPTY_TRANSCRIPT, text('AB'))), text('C'));
    expect(tableRows(transcript).map((row) => row.kind === 'bytes' ? row.address : row.mark.kind)).toEqual([0, 'separator', 2]);
  });

  it('gives a framing error a cell of its own, marked', () => {
    expect(byteRows(rowsOf({ kind: 'framing', value: 0x41 }))[0].cells[0]).toEqual({ address: 0, hex: '41', ascii: 'A', error: 'framing' });
  });

  it('gives a frame with an unknown bit a cell of its own, marked', () => {
    expect(byteRows(rowsOf({ kind: 'unknown' }))[0].cells[0]).toEqual({ address: 0, hex: '??', ascii: '.', error: 'unknown' });
  });

  it('keeps counting positions past bytes trimmed away', () => {
    const transcript = withReceived(withReceived(EMPTY_TRANSCRIPT, bytes(...Array(MAX_TRANSCRIPT_ITEMS).fill(0x41))), bytes(0x42));
    expect(byteRows(tableRows(transcript))[0].address).toBe(2048);
  });

  it('draws a row again only when what it shows changes', () => {
    const before = byteRows(rowsOf(...text('Hi')))[0];
    const after = byteRows(rowsOf(...text('Hi!')))[0];
    expect([before.key === after.key, before.signature === after.signature]).toEqual([true, false]);
  });
});

describe('a byte as a character', () => {
  it.each([[0x41, 'A'], [0x20, ' '], [0x7e, '~'], [0x0d, '.'], [0x7f, '.'], [0xff, '.']])('0x%s is %j', (value, char) => {
    expect(asciiOf(value)).toBe(char);
  });
});

describe('an address', () => {
  it('is eight hex digits', () => {
    expect([formatAddress(0), formatAddress(0x18)]).toEqual(['00000000', '00000018']);
  });
});

describe('the selection', () => {
  const row = byteRows(rowsOf(...text('Hello FPGA')))[1];

  it('reaches only the row that holds its byte', () => {
    expect([selectionIn(row, { address: 9, side: 'hex' }), selectionIn(row, { address: 3, side: 'hex' })]).toEqual([{ address: 9, side: 'hex' }, undefined]);
  });
});
