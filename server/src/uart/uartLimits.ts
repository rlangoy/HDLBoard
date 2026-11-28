// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The bounds of the RS232 terminal's exchange (docs/impl_rs232_terminal.md § 8). The serial
 * line's own constants — baud, bit time, the receive limit — are with the board's timing
 * (engines/boardTiming.ts), since the testbench text uses them.
 */

/** Bytes one `UART-SEND` may carry. The page refuses a longer send before it sends it. */
export const MAX_UART_SEND_BYTES = 1024;

/** Items one `UART-RECV` may carry; more are split into further frames. */
export const MAX_UART_RECV_ITEMS = 4096;

/** The largest byte number of a run: both simulators read it as a 32-bit integer. */
export const MAX_UART_SEQ = 2_147_483_647;

/** Log bytes read per output poll, so a flood never blocks the event loop. */
export const UART_LOG_READ_BYTES = 65_536;

/** Log bytes read at a run's end (§ 6.3): far inside the outgoing socket cap. */
export const UART_FINAL_READ_BYTES = 262_144;

/** No valid log line is this long; an unfinished one that is gets dropped (§ 3). */
export const MAX_UART_LOG_LINE = 64;

/** The acknowledgement file is one number; more than this is not one. */
export const UART_ACK_READ_BYTES = 32;

/** A `UART` body is `enabled` and two names: longer is refused unread, so no reason quotes megabytes. */
export const MAX_UART_BODY_CHARS = 512;
