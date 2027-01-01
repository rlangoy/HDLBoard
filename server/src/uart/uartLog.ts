// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Reading what the testbench's terminal models write (docs/impl_rs232_terminal.md § 3): the
 * acknowledgement file — one number, overwritten — and the receive log — one line per event,
 * appended. Both simulators write text mode, so a line may end in CRLF (GHDL and Icarus on
 * Windows both do). The testbench never writes anything else into these files, but a design
 * could, on purpose; every line is checked, and nothing unchecked is passed on. Pure.
 */

import type { UartItem } from './uartItems.js';

const ACK = /^([1-9]\d{0,9})\r?\n$/;

/**
 * The acknowledged byte number in the acknowledgement file's text, when it is one complete
 * record that moves forward: greater than `last` and at most `highest`, the newest byte queued.
 * A write caught half-way (empty, or digits without their newline) is not one, and is read
 * again at the next poll.
 */
export function parseAck(text: string, last: number, highest: number): number | undefined {
  const match = ACK.exec(text);
  if (match?.[1] === undefined) return undefined;
  const seq = Number(match[1]);
  return seq > last && seq <= highest ? seq : undefined;
}

const VALUE = '(25[0-5]|2[0-4]\\d|1?\\d?\\d)';
const RECEIVED = new RegExp(`^R ${VALUE}$`);
const FRAMING = new RegExp(`^F ${VALUE}$`);
const LOST = /^L ([1-9]\d{0,9})$/;

/** The lines that are one letter. */
const MARKS: Readonly<Record<string, UartItem>> = { U: { kind: 'unknown' }, I: { kind: 'idle' }, O: { kind: 'full' } };

/** The lines that carry a number: the pattern, and the item it makes. */
const NUMBERED: ReadonlyArray<readonly [RegExp, (value: number) => UartItem]> = [
  [RECEIVED, (value) => ({ kind: 'byte', value })],
  [FRAMING, (value) => ({ kind: 'framing', value })],
  [LOST, (count) => ({ kind: 'lost', count })],
];

/** One log line, without its line end, as an item; `undefined` when it is not a log line. */
export function parseLogLine(line: string): UartItem | undefined {
  if (Object.prototype.hasOwnProperty.call(MARKS, line)) return MARKS[line];
  for (const [pattern, item] of NUMBERED) {
    const value = pattern.exec(line)?.[1];
    if (value !== undefined) return item(Number(value));
  }
  return undefined;
}
