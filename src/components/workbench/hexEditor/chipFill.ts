// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Copies a memory file's bytes into the SPI memory (docs/impl_spi_memory.md § 8). */
export interface ChipFill {
  /** False while a simulation is on: the chip is in use. */
  readonly canFill: boolean;
  /** Copies the bytes, once. Returns what to tell the student. */
  readonly fill: (file: FilledFrom, bytes: Uint8Array) => string;
  /** The file filled the memory, and has been changed since. */
  readonly isOutdated: (fileId: string, bytes: Uint8Array) => boolean;
}

/** The memory file the bytes come from. */
export interface FilledFrom {
  readonly id: string;
  readonly name: string;
}

export const FILL_LABEL = 'Fill SPI memory';
export const STOP_TO_FILL = 'Press Stop to fill the SPI memory';
