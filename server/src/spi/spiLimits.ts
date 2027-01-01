// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The size of the SPI memory and the bounds of its exchange (docs/impl_spi_memory.md § 7). */

/** The 23LC512's bytes (D1). */
export const SPI_MEMORY_BYTES = 65_536;

/** Bytes one `SPI-DATA` may carry; more are split into further frames. */
export const MAX_SPI_DATA_ITEMS = 4096;

/** An `SPI` body: every byte as two hex digits, four names and the field names. */
export const MAX_SPI_BODY_CHARS = 132_000;

/** Lines a run writes into its log before the panel stops following (§ 7). */
export const SPI_MAX_WRITES = 1_000_000;

/** Log bytes read per output poll, so a flood never blocks the event loop. */
export const SPI_LOG_READ_BYTES = 65_536;

/** Log bytes read at a run's end: room for a write of the whole memory, as a testbench may end before the first poll. */
export const SPI_FINAL_READ_BYTES = 1_048_576;

/** The state file is one line of 13 small numbers; more than this is not one. */
export const SPI_STATE_READ_BYTES = 128;
