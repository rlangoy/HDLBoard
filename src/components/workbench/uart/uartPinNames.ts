// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's Rx/Tx signal mapping (docs/impl_rs232_terminal.md § 4.6): which of the
 * design's ports the terminal sends to (Rx, an input of the design) and reads from (Tx, an
 * output). Rx and Tx are always the design's. Pure.
 */

import { portNameProblem } from '../../../boards/boardNames';

export interface UartPins {
  /** The design's receive pin: what the terminal sends arrives here. */
  readonly rx: string;
  /** The design's transmit pin: what the design sends here appears in the terminal. */
  readonly tx: string;
}

/** The names the terminal starts with: the Terasic boards' own. */
export const DEFAULT_UART_PINS: UartPins = { rx: 'UART_RXD', tx: 'UART_TXD' };

export interface UartPinProblems {
  readonly rx?: string;
  readonly tx?: string;
}

/**
 * Why each pin cannot be used as named, against the active board's port names (lower case);
 * no key for a pin that can. The backend checks these again, bar the reserved words.
 */
export function uartPinProblems(pins: UartPins, boardPorts: ReadonlySet<string>): UartPinProblems {
  const one = (name: string): string | undefined => {
    const problem = portNameProblem(name);
    if (problem !== undefined) return `${name || 'An empty name'} ${problem}`;
    return boardPorts.has(name.toLowerCase()) ? `${name} is a port of the board itself` : undefined;
  };
  const rx = one(pins.rx);
  const tx = one(pins.tx) ?? (pins.rx.toLowerCase() === pins.tx.toLowerCase() ? `${pins.tx} is already the Rx pin` : undefined);
  return { ...(rx === undefined ? {} : { rx }), ...(tx === undefined ? {} : { tx }) };
}

export const hasPinProblem = (problems: UartPinProblems): boolean => problems.rx !== undefined || problems.tx !== undefined;

export const samePins = (a: UartPins, b: UartPins): boolean => a.rx === b.rx && a.tx === b.tx;

/** The VHDL port lines the dialog shows for the names typed, ready to copy into an entity. */
export function vhdlPortLines(pins: UartPins): string[] {
  return [`${pins.rx} : in  std_logic;  -- Rx: from the terminal`, `${pins.tx} : out std_logic   -- Tx: to the terminal`];
}

/** The Verilog port lines the dialog shows. */
export function verilogPortLines(pins: UartPins): string[] {
  return [`input  ${pins.rx},  // Rx: from the terminal`, `output ${pins.tx}   // Tx: to the terminal`];
}
