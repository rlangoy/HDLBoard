// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the RS232 terminal's send field becomes on the wire (docs/impl_rs232_terminal.md § 4.4):
 * ASCII mode sends the text as UTF-8 (an ASCII character is one byte) plus the chosen line
 * ending; HEX mode sends the bytes typed as hex pairs. Pure.
 */

export type SendMode = 'text' | 'hex';
export type LineEnding = 'none' | 'cr' | 'lf' | 'crlf';

export const SEND_MODES: readonly SendMode[] = ['text', 'hex'];
export const LINE_ENDINGS: readonly LineEnding[] = ['none', 'cr', 'lf', 'crlf'];

/** At most this many bytes per send, the line ending included; the server takes no more. */
export const MAX_SEND_BYTES = 1024;

const CR = 0x0d;
const LF = 0x0a;
const LINE_ENDING_BYTES: Readonly<Record<LineEnding, readonly number[]>> = { none: [], cr: [CR], lf: [LF], crlf: [CR, LF] };
export const LINE_ENDING_LABELS: Readonly<Record<LineEnding, string>> = { none: 'None', cr: 'CR', lf: 'LF', crlf: 'CR+LF' };

const HEX_RADIX = 16;
const LAST_ASCII = 0x7f;
const HEX_TOKEN = /^(?:0[xX])?((?:[0-9A-Fa-f]{2})+)$/;

export type Encoded =
  | { readonly ok: true; readonly bytes: readonly number[]; readonly note?: string }
  | { readonly ok: false; readonly error: string };

export const hexByte = (value: number): string => value.toString(HEX_RADIX).toUpperCase().padStart(2, '0');

/** Hex bytes as typed: pairs separated by spaces or commas, each maybe `0x`-prefixed, or one even run. */
export function parseHex(text: string): Encoded {
  const bytes: number[] = [];
  for (const token of text.split(/[\s,]+/).filter(Boolean)) {
    const digits = HEX_TOKEN.exec(token)?.[1];
    if (digits === undefined) return { ok: false, error: `${token} is not a hex byte. Use two hex digits per byte, like 48 65 6C.` };
    for (let at = 0; at < digits.length; at += 2) bytes.push(parseInt(digits.slice(at, at + 2), HEX_RADIX));
  }
  return { ok: true, bytes };
}

/** The first character that is not ASCII, as the note under the field says it. */
function nonAsciiNote(text: string): string | undefined {
  const character = [...text].find((c) => (c.codePointAt(0) ?? 0) > LAST_ASCII);
  if (character === undefined) return undefined;
  const bytes = [...new TextEncoder().encode(character)];
  return `${character} is not ASCII: it is sent as ${bytes.length} bytes, ${bytes.map(hexByte).join(' ')}.`;
}

/** The bytes the field sends in `mode`, or why it cannot. An empty result sends nothing. */
export function encodeSend(text: string, mode: SendMode, lineEnding: LineEnding): Encoded {
  const encoded: Encoded = mode === 'hex'
    ? parseHex(text)
    : { ok: true, bytes: [...new TextEncoder().encode(text), ...LINE_ENDING_BYTES[lineEnding]], note: nonAsciiNote(text) };
  if (!encoded.ok || encoded.bytes.length <= MAX_SEND_BYTES) return encoded;
  return { ok: false, error: `At most ${MAX_SEND_BYTES} bytes at a time (this is ${encoded.bytes.length}).` };
}

/** How a send is named in the status line: its text, or its hex, shortened. */
export function sendLabel(text: string, mode: SendMode): string {
  const MAX_LABEL = 24;
  const shown = mode === 'hex' ? text.trim() : text;
  return shown.length > MAX_LABEL ? `${shown.slice(0, MAX_LABEL - 1)}…` : shown;
}
