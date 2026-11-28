// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The items of `UART-RECV` (docs/impl_rs232_terminal.md § 6.2), read in the page: the same
 * grammar as server/src/uart/uartItems.ts, kept in step by hand like the rest of the protocol
 * (hdlClient.ts). Each item's form alone says what it is. Pure.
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

/** `UART-RECV`'s items, or `undefined` when any word is none. */
export function decodeUartItems(inline: string): UartItem[] | undefined {
  const items = inline.split(' ').map(decodeUartItem);
  return items.every((item): item is UartItem => item !== undefined) ? items : undefined;
}
