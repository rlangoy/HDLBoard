// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the testbench calls the design it instantiates. Pure. */

const PREFERRED_LABELS: readonly string[] = ['uut', 'dut'];

/**
 * `uut`, unless the design has a port or parameter of that name: then `dut`, `uut_1`, `uut_2`, ….
 * `isTaken` compares as the language does (VHDL ignores case).
 */
export function instanceLabel(isTaken: (name: string) => boolean): string {
  const free = PREFERRED_LABELS.find((label) => !isTaken(label));
  if (free !== undefined) return free;
  let number = 1;
  while (isTaken(`uut_${number}`)) number++;
  return `uut_${number}`;
}
