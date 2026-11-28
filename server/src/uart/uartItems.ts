// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the terminal received, item by item, as `UART-RECV` carries it
 * (docs/impl_rs232_terminal.md § 6.2). Each item's form alone says what it is, so none needs
 * escaping:
 *
 *   48     a byte, two upper-case hex digits
 *   F48    a frame whose stop bit was low, with the data bits as sampled
 *   X      a frame with a bit that was not 0 or 1
 *   L3     3 events the simulator could not write down
 *   IDLE   the design's TX line was high for the first time this run
 *   FULL   the receive limit was reached
 *
 * Pure; the page's hdlClient.ts reads the same grammar.
 */

export type UartItem =
  | { readonly kind: 'byte'; readonly value: number }
  | { readonly kind: 'framing'; readonly value: number }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'lost'; readonly count: number }
  | { readonly kind: 'idle' }
  | { readonly kind: 'full' };

const HEX_RADIX = 16;
const BYTE = /^[0-9A-F]{2}$/;
const FRAMING = /^F([0-9A-F]{2})$/;
const LOST = /^L([1-9]\d{0,9})$/;

const hex = (value: number): string => value.toString(HEX_RADIX).toUpperCase().padStart(2, '0');

export function encodeUartItem(item: UartItem): string {
  switch (item.kind) {
    case 'byte':
      return hex(item.value);
    case 'framing':
      return `F${hex(item.value)}`;
    case 'unknown':
      return 'X';
    case 'lost':
      return `L${item.count}`;
    case 'idle':
      return 'IDLE';
    case 'full':
      return 'FULL';
  }
}

/** The items that are one fixed word. */
const WORDS: Readonly<Record<string, UartItem>> = { X: { kind: 'unknown' }, IDLE: { kind: 'idle' }, FULL: { kind: 'full' } };

/** One item, or `undefined` when the word is none. */
export function decodeUartItem(word: string): UartItem | undefined {
  if (Object.prototype.hasOwnProperty.call(WORDS, word)) return WORDS[word];
  if (BYTE.test(word)) return { kind: 'byte', value: parseInt(word, HEX_RADIX) };
  const framing = FRAMING.exec(word)?.[1];
  if (framing !== undefined) return { kind: 'framing', value: parseInt(framing, HEX_RADIX) };
  const lost = LOST.exec(word)?.[1];
  return lost === undefined ? undefined : { kind: 'lost', count: Number(lost) };
}
