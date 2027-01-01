// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The design's four ports the SPI memory connects to (docs/impl_spi_memory.md § 6). Pure. */

import { portNameProblem } from '../../../boards/boardNames';
import { SPI_ROLES } from '../../../project/spiMemorySettings';

export { SPI_ROLES };
export type SpiRole = (typeof SPI_ROLES)[number];
/** The design's port for each role. */
export type SpiPins = Readonly<Record<SpiRole, string>>;

export const DEFAULT_SPI_PINS: SpiPins = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };

export const ROLE_LABELS: SpiPins = { cs: 'CS', sck: 'SCK', mosi: 'MOSI', miso: 'MISO' };

/** The names a pin may not take, lower case. */
export interface TakenPorts {
  readonly board: ReadonlySet<string>;
  /** The RS232 terminal's pins; empty while it is off. */
  readonly terminal: ReadonlySet<string>;
}

export type SpiPinProblems = Partial<Readonly<Record<SpiRole, string>>>;

function problemOf(name: string, taken: TakenPorts): string | undefined {
  const problem = portNameProblem(name);
  if (problem !== undefined) return `${name || 'An empty name'} ${problem}`;
  if (taken.board.has(name.toLowerCase())) return `${name} is a port of the board itself`;
  return taken.terminal.has(name.toLowerCase()) ? `${name} is a pin of the RS232 terminal` : undefined;
}

/** Why each pin cannot be used as named; no key for a pin that can. The server checks these again. */
export function spiPinProblems(pins: SpiPins, taken: TakenPorts): SpiPinProblems {
  const problems = SPI_ROLES.flatMap((role, index) => {
    const twin = SPI_ROLES.slice(0, index).find((other) => pins[other].toLowerCase() === pins[role].toLowerCase());
    const problem = problemOf(pins[role], taken) ?? (twin && `${pins[role]} is already the ${ROLE_LABELS[twin]} pin`);
    return problem === undefined ? [] : [[role, problem] as const];
  });
  return Object.fromEntries(problems);
}

/** The first problem there is, in the roles' order. */
export const firstPinProblem = (problems: SpiPinProblems): string | undefined => SPI_ROLES.map((role) => problems[role]).find((problem) => problem !== undefined);

export const sameSpiPins = (a: SpiPins, b: SpiPins): boolean => SPI_ROLES.every((role) => a[role] === b[role]);

const isInput = (role: SpiRole): boolean => role === 'miso';
const isLast = (role: SpiRole): boolean => role === SPI_ROLES.at(-1);

/** The VHDL port lines the dialog shows for the names typed, ready to copy into an entity. */
export function vhdlSpiPortLines(pins: SpiPins): string[] {
  const width = Math.max(...SPI_ROLES.map((role) => pins[role].length));
  return SPI_ROLES.map((role) => `${pins[role].padEnd(width)} : ${isInput(role) ? 'in ' : 'out'} std_logic${isLast(role) ? '' : ';'}`);
}

export function verilogSpiPortLines(pins: SpiPins): string[] {
  return SPI_ROLES.map((role) => `${isInput(role) ? 'input ' : 'output'} ${pins[role]}${isLast(role) ? '' : ','}`);
}
