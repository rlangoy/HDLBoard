// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Moving through the grid with the keyboard, as the ARIA grid pattern describes. Pure. */

import { BYTES_PER_ROW } from '../uart/uartTable';

export interface GridPlace {
  readonly cursor: number;
  /** How many bytes the memory has. */
  readonly size: number;
  /** How many whole rows are in view: what PageUp and PageDown move. */
  readonly pageRows: number;
}

export interface GridKey {
  readonly key: string;
  readonly ctrl: boolean;
}

type Move = (place: GridPlace) => number;

const rowStart = (address: number): number => address - (address % BYTES_PER_ROW);

/** A row up or down, staying put where there is none: the column never changes. */
function movedRows({ cursor, size }: GridPlace, rows: number): number {
  const column = cursor % BYTES_PER_ROW;
  const lastRow = Math.floor((size - 1 - column) / BYTES_PER_ROW);
  const row = Math.floor(cursor / BYTES_PER_ROW) + rows;
  return Math.min(Math.max(row, 0), lastRow) * BYTES_PER_ROW + column;
}

const MOVES: Readonly<Record<string, Move>> = {
  ArrowLeft: ({ cursor }) => cursor - 1,
  ArrowRight: ({ cursor }) => cursor + 1,
  ArrowUp: (place) => movedRows(place, -1),
  ArrowDown: (place) => movedRows(place, 1),
  PageUp: (place) => movedRows(place, -place.pageRows),
  PageDown: (place) => movedRows(place, place.pageRows),
  Home: ({ cursor }) => rowStart(cursor),
  End: ({ cursor }) => rowStart(cursor) + BYTES_PER_ROW - 1,
};

const CTRL_MOVES: Readonly<Record<string, Move>> = { Home: () => 0, End: ({ size }) => size - 1 };

/** The address `key` moves the cursor to, or undefined for a key that moves nothing. */
export function movedCursor({ key, ctrl }: GridKey, place: GridPlace): number | undefined {
  const move = (ctrl ? CTRL_MOVES : MOVES)[key];
  return move && Math.min(Math.max(move(place), 0), place.size - 1);
}
