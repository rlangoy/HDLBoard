// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Reading what the testbench's SPI memory writes (docs/impl_spi_memory.md § 5.2): the state
 * file – one line of 13 numbers, overwritten – and the log – one line per changed byte, a `.`
 * after each group, appended. The testbench never writes anything else into them, but a design
 * could, on purpose; every line is checked, and nothing unchecked is passed on. Pure.
 */

import { SPI_MEMORY_BYTES } from './spiLimits.js';

/** One byte of the memory. */
export interface SpiByte {
  readonly address: number;
  readonly value: number;
}

export interface SpiState {
  /** The 12 numbers `SPI-STATE` carries, in the state line's order. */
  readonly numbers: readonly number[];
  /** Changed bytes that are not in the log yet. */
  readonly unlogged: number;
}

const FLAG = 1;
const COMMAND_BEGUN = 2;
const MAX_BYTE = 0xff;
const MAX_ADDRESS = SPI_MEMORY_BYTES - 1;
const COMMAND_CLOCKS = 24;
const MAX_BITS_LEFT = 7;

/**
 * The largest value of each of `SPI-STATE`'s numbers: CS_N (0 not high yet, 1 high, 2 a command
 * has begun), selected, command, address, clocks up to 24, whole data bytes, bits left over, then
 * the five hints.
 */
const STATE_LIMITS = [COMMAND_BEGUN, FLAG, MAX_BYTE, MAX_ADDRESS, COMMAND_CLOCKS, SPI_MEMORY_BYTES, MAX_BITS_LEFT, FLAG, FLAG, FLAG, FLAG, FLAG] as const;

const NUMBERS = /^\d{1,5}(?: \d{1,5})*$/;
const LINE_END = /\r?\n$/;
const LOG_LINE = /^(\d{1,5}) (\d{1,3})$/;
const GROUP_END = '.';

/** `text`'s numbers, as many as `limits` and each within its own; `undefined` otherwise. */
function numbersWithin(text: string, limits: readonly number[]): number[] | undefined {
  if (!NUMBERS.test(text)) return undefined;
  const numbers = text.split(' ').map(Number);
  const fits = numbers.length === limits.length && numbers.every((value, index) => value <= (limits[index] ?? 0));
  return fits ? numbers : undefined;
}

/** `SPI-STATE`'s 12 numbers, or undefined. */
export const parseStateNumbers = (text: string): number[] | undefined => numbersWithin(text, STATE_LIMITS);

/** The state file's text, when it is one whole record: a write caught half-way is read again at the next poll. */
export function parseStateFile(text: string): SpiState | undefined {
  if (!LINE_END.test(text)) return undefined;
  const numbers = numbersWithin(text.replace(LINE_END, ''), [...STATE_LIMITS, SPI_MEMORY_BYTES]);
  if (numbers === undefined) return undefined;
  return { numbers: numbers.slice(0, -1), unlogged: numbers.at(-1) ?? 0 };
}

/** One log line: a changed byte, or the end of a group. */
export function parseSpiLogLine(line: string): SpiByte | 'end' | undefined {
  if (line === GROUP_END) return 'end';
  const match = LOG_LINE.exec(line);
  if (match === null) return undefined;
  const byte = { address: Number(match[1]), value: Number(match[2]) };
  return byte.address <= MAX_ADDRESS && byte.value <= MAX_BYTE ? byte : undefined;
}

const HEX_RADIX = 16;
const ADDRESS_DIGITS = 4;
const VALUE_DIGITS = 2;
const ITEM = /^([0-9A-F]{4})=([0-9A-F]{2})$/;
const hex = (value: number, digits: number): string => value.toString(HEX_RADIX).toUpperCase().padStart(digits, '0');

/** A changed byte on the wire: `0002=21`. */
export const encodeSpiByte = ({ address, value }: SpiByte): string => `${hex(address, ADDRESS_DIGITS)}=${hex(value, VALUE_DIGITS)}`;

export function decodeSpiByte(word: string): SpiByte | undefined {
  const [, address = '', value = ''] = ITEM.exec(word) ?? [];
  return address === '' ? undefined : { address: parseInt(address, HEX_RADIX), value: parseInt(value, HEX_RADIX) };
}
