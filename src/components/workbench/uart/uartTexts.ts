// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the RS232 terminal says in more than one place (docs/impl_rs232_terminal.md § 4). */

import type { UartPins } from './uartPinNames';

export const FRAMING_HINT = 'A frame whose stop bit was 0. Is your design sending at 115200 baud — 434 clock cycles per bit at 50 MHz?';

export const UNKNOWN_HINT = 'A bit of this frame was not 0 or 1. Is the Tx pin driven, and out of reset?';

export const FULL_LINE = 'Receive limit reached for this run (1 000 000 bytes). Stop and Start the simulation to receive again.';

/** The console, when opening an example turned the terminal on (§ 12). */
export const TERMINAL_TURNED_ON = 'Turned on the RS232 terminal (Settings › Board & I/O): this example talks to it.';

/** The console, when an opened example names other pins than the terminal is mapped to (§ 12). */
export const examplePinsHint = (pins: UartPins): string =>
  `This example uses UART_RXD and UART_TXD, but the RS232 terminal is mapped to ${pins.rx} and ${pins.tx}.`;

/** The link after `examplePinsHint`: maps the terminal to the examples' pins. */
export const USE_EXAMPLE_PINS = 'Use UART_RXD and UART_TXD';
