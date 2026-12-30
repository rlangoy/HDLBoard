// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The memory files of a run (docs/impl_hex_editor.md § 5): `.hex` data a design reads by
 * name, with VHDL's `textio` or Verilog's `$readmemh`. They lie beside the sources in the
 * session directory and never reach a compiler's command line or a scan of the sources.
 */

import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VhdlFileInput } from '../protocol.js';

// Keep in step with src/components/workbench/fileKinds.ts.
const MEMORY_EXTENSION = /\.hex$/i;

export const isMemoryFileName = (name: string): boolean => MEMORY_EXTENSION.test(name);

export interface RunFiles {
  readonly sources: VhdlFileInput[];
  readonly memory: VhdlFileInput[];
}

export function splitRunFiles(files: readonly VhdlFileInput[]): RunFiles {
  return {
    sources: files.filter((file) => !isMemoryFileName(file.name)),
    memory: files.filter((file) => isMemoryFileName(file.name)),
  };
}

export const memoryTopMessage = (name: string): string =>
  `${name} is a memory file, not a design. Mark a VHDL or Verilog file as the top file and run it again.`;

/**
 * Makes `files` the only memory files in `dir`. A session keeps its directory from run to
 * run, so a file deleted or renamed in the project would otherwise still load.
 */
export function stageMemoryFiles(dir: string, files: readonly VhdlFileInput[]): void {
  for (const name of readdirSync(dir)) {
    if (isMemoryFileName(name)) rmSync(join(dir, name), { force: true });
  }
  for (const file of files) writeFileSync(join(dir, file.name), file.content);
}
