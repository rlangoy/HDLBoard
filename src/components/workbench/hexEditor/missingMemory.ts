// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Memory files the code names that a run will not find: the usual mistake with `load_hex` and
 * `$readmemh`, which Icarus only warns about and then simulates an empty memory. Pure.
 */

import type { VhdlFile } from '../files';
import { isMemoryFile, isVerilogFile } from '../fileKinds';

type SourceText = Pick<VhdlFile, 'name' | 'content'>;

const HEX_NAME = /"([^"\n]+\.hex)"/gi;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
/** A name that is written to or only mentioned in a message: that file needs not be there. */
const NOT_READ = /(?:\$writememh|\$display|\breport)\s*\(?\s*"[^"\n]*"/gi;
const OPENS_TO_WRITE = /\bwrite_mode\b/i;

function namesIn(file: SourceText): string[] {
  const comment = isVerilogFile(file) ? /\/\/.*$/ : /--.*$/;
  return file.content
    .replace(BLOCK_COMMENT, '')
    .split('\n')
    .map((line) => line.replace(comment, '').replace(NOT_READ, ''))
    .filter((line) => !OPENS_TO_WRITE.test(line))
    .flatMap((line) => [...line.matchAll(HEX_NAME)].map((match) => match[1]));
}

const lastPart = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

function adviceFor(wanted: string, available: readonly string[]): string {
  const same = available.find((name) => name.toLowerCase() === lastPart(wanted).toLowerCase());
  if (same !== undefined) return `Write "${same}": only the name, spelled as in Files.`;
  if (available.length === 0) return 'Add it with New File › Memory, or upload it.';
  return `The project has ${available.join(', ')}.`;
}

/** One line for each memory file the run's code names and does not have. */
export function missingMemoryWarnings(runFiles: readonly SourceText[]): string[] {
  const available = runFiles.filter(isMemoryFile).map((file) => file.name);
  return runFiles
    .filter((file) => !isMemoryFile(file))
    .flatMap((file) => {
      const missing = [...new Set(namesIn(file))].filter((name) => !available.includes(name));
      return missing.map((name) => `${file.name} reads "${name}", which is not in the project. ${adviceFor(name, available)}`);
    });
}
