// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** How many bytes the grid shows to a row. Pure. */

/** Addresses 00 to 0F in one row, as in most HEX editors. */
export const WIDE_ROW_BYTES = 16;
const NARROW_ROW_BYTES = 8;
/** What a wide row needs, with its scrollbar: the sum of the widths of `.wb-hexgrid.is-wide` in HexEditor.css. */
export const WIDE_ROW_PX = 702;
/** Bytes that stand together: a wide row has a gap between 07 and 08. */
const GROUP_BYTES = 8;

export const bytesPerRowIn = (gridWidthPx: number): number => (gridWidthPx >= WIDE_ROW_PX ? WIDE_ROW_BYTES : NARROW_ROW_BYTES);

/** Whether the byte in `column` of its row is the first after a gap. */
export const startsGroup = (column: number): boolean => column > 0 && column % GROUP_BYTES === 0;
