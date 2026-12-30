// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The HDL names a memory file gives: `program.hex` becomes `program_mem`. Pure. */

const FALLBACK_STEM = 'data';

export interface MemoryNames {
  readonly signal: string;
  readonly type: string;
  readonly package: string;
  /** Not `PROGRAM_MEM`: VHDL ignores case, so it would be the signal's name. */
  readonly constant: string;
}

/** What no identifier, or no file made from it (`tb_pkg.vhd`), may start with. */
const UNUSABLE_START = /^(\d|tb(_|$))/i;

/** A legal identifier in both languages: letters, digits and single underscores, a letter first. */
function identifierOf(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/, '');
  const word = stem.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (word === '') return FALLBACK_STEM;
  return UNUSABLE_START.test(word) ? `${FALLBACK_STEM}_${word}` : word;
}

export function memoryNames(fileName: string): MemoryNames {
  const stem = identifierOf(fileName);
  return { signal: `${stem}_mem`, type: `${stem}_mem_t`, package: `${stem}_pkg`, constant: `${stem.toUpperCase()}_DATA` };
}
