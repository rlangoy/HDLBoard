// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The rules every submitted file name must pass, whatever its language. A name
 * reaches the filesystem (the session directory) and a compiler's command line, so
 * it must be a plain file name that cannot leave the session directory or be read as
 * an option. `Session` applies them to every run before an engine sees the files;
 * `verilog/fileNames.ts` adds the Verilog engine's own rules after these. Pure.
 */

/** A reason the name is unusable, or `undefined` if the rule has nothing against it. */
export type NameRule = (name: string) => string | undefined;

const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;
/** Separators, and the colon that makes `C:x.v` a drive-relative path on Windows. */
const PATH_CHARACTER = /[\\/:]/;

export const rejectEmpty: NameRule = (name) => (name === '' ? 'A file name cannot be empty.' : undefined);

export const rejectControlCharacters: NameRule = (name) =>
  CONTROL_CHARACTER.test(name) ? 'A file name cannot contain control characters.' : undefined;

export const rejectPaths: NameRule = (name) =>
  name.includes('..') || PATH_CHARACTER.test(name) ? `${name} must be a plain file name, not a folder or a path.` : undefined;

/** Characters no Windows file name may hold; a name a Windows backend could not write is refused everywhere. */
const RESERVED_CHARACTER = /[<>|?*"]/;

export const rejectReservedCharacters: NameRule = (name) =>
  RESERVED_CHARACTER.test(name) || name === '.' ? `${name}: a file name cannot be "." or contain < > | ? * or ".` : undefined;

export const rejectLeadingDash: NameRule = (name) =>
  name.startsWith('-') ? `${name}: file names cannot start with "-", which the compiler would read as an option.` : undefined;

/**
 * The RS232 terminal's own files in the session directory (docs/impl_rs232_terminal.md § 7.2):
 * a submitted file of the same name would be written over, or removed with them. The page only
 * ever sends `.vhd`/`.v` files; a raw client could send one of these.
 */
const UART_FILE_NAME = /^uart-(?:in-\d+\.txt(?:\.tmp)?|ack-\d+\.txt|rx-\d+\.txt)$/i;

export const rejectUartFileNames: NameRule = (name) =>
  UART_FILE_NAME.test(name) ? `${name} is a name the simulator uses for the RS232 terminal; rename the file.` : undefined;

/** The SPI memory's files in the session directory, a run's and a replay's, and the unit around a testbench (docs/impl_spi_memory.md § 2, § 5), for the same reason. */
const SPI_FILE_NAME = /^(?:spi-(?:seed|log|state)-\d+|values-\d+-spi-(?:log|state))\.txt$|^hdl_spi_tb\.vhdl$/i;

export const rejectSpiFileNames: NameRule = (name) =>
  SPI_FILE_NAME.test(name) ? `${name} is a name the simulator uses for the SPI memory; rename the file.` : undefined;

/** Structural problems only, in the order their reasons are most useful. */
export const PLAIN_NAME_RULES: readonly NameRule[] = [
  rejectEmpty,
  rejectControlCharacters,
  rejectPaths,
  rejectReservedCharacters,
  rejectLeadingDash,
  rejectUartFileNames,
  rejectSpiFileNames,
];

/** The first reason `rules` give against `name`, or `undefined` when none objects. */
export function firstProblem(name: string, rules: readonly NameRule[]): string | undefined {
  for (const rule of rules) {
    const problem = rule(name);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** The first file whose name is not a plain file name, as the reason why; `undefined` when all are. */
export function firstUnsafeName(files: ReadonlyArray<{ readonly name: string }>): string | undefined {
  for (const { name } of files) {
    const problem = firstProblem(name, PLAIN_NAME_RULES);
    if (problem !== undefined) return problem;
  }
  return undefined;
}
