// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The words of the status bar: a byte spelled out, and the two number fields. Pure. */

import { hexByte } from '../uart/uartBytes';
import { asciiOf, UNPRINTABLE } from '../uart/uartTable';
import { MAX_MEMORY_BYTES } from './hexText';

const HEX_RADIX = 16;
const BINARY_RADIX = 2;
const BITS = 8;
const DOT = UNPRINTABLE.charCodeAt(0);

/** `0x41 = 65 = 0100 0001 = 'A'`; a byte with no printable character ends after its bits. */
export function describeByte(value: number): string {
  const bits = value.toString(BINARY_RADIX).padStart(BITS, '0');
  const character = asciiOf(value);
  const isPrintable = character !== UNPRINTABLE || value === DOT;
  return [`0x${hexByte(value)}`, value, `${bits.slice(0, BITS / 2)} ${bits.slice(BITS / 2)}`, ...(isPrintable ? [`'${character}'`] : [])].join(' = ');
}

/** The address typed, in hex as the grid shows addresses; undefined when it is not one in the memory. */
export function parseAddress(text: string, size: number): number | undefined {
  const digits = /^\s*(?:0x)?([0-9a-f]+)\s*$/i.exec(text)?.[1];
  const address = digits === undefined ? NaN : parseInt(digits, HEX_RADIX);
  return address < size ? address : undefined;
}

/** The size typed: decimal, or hex after `0x`; undefined when a memory cannot have it. */
export function parseSize(text: string): number | undefined {
  const size = /^\s*(?:\d+|0x[0-9a-f]+)\s*$/i.test(text) ? Number(text) : NaN;
  return size >= 1 && size <= MAX_MEMORY_BYTES ? size : undefined;
}
