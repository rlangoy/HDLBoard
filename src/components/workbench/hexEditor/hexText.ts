// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The text of a memory file (docs/impl_hex_editor.md § 3): RAW HEX, one byte per line, as
 * `$readmemh` and the `load_hex` of the ROM to LEDs example read it. Reading is more forgiving than writing:
 * several bytes on a line, blank lines and CRLF are fine. Pure.
 */

import { hexByte } from '../uart/uartBytes';

/** 64 KiB: every address has four hex digits, and GHDL still loads it in seconds. */
export const MAX_MEMORY_BYTES = 65_536;

const HEX_RADIX = 16;
const BYTE_TOKEN = /^[0-9A-Fa-f]{1,2}$/;
const LONG_HEX_TOKEN = /^[0-9A-Fa-f]{3,}$/;
const INTEL_RECORD = /^\s*:/;

/** Text that is not bytes, and the first line that is why. */
export interface UnreadableText {
  readonly kind: 'unreadable';
  /** 1-based. */
  readonly line: number;
  readonly reason: string;
}

export type HexReading = { readonly kind: 'bytes'; readonly bytes: Uint8Array } | { readonly kind: 'intel' } | UnreadableText;

function reasonFor(token: string): string {
  if (token.startsWith('//') || token.startsWith('/*')) return 'comments cannot be shown as bytes.';
  if (token.startsWith('@')) return 'an @address cannot be shown as bytes.';
  if (LONG_HEX_TOKEN.test(token)) return `“${token}” has more than two hex digits. Write one byte at a time, like 41 42.`;
  return `“${token}” is not a hex byte. Use two of the digits 0-9 and A-F, like 4F.`;
}

export const tooLargeReason = `the file has more than ${MAX_MEMORY_BYTES} bytes, the most the editor can show.`;

export function readHex(text: string): HexReading {
  const lines = text.split(/\r?\n/);
  if (INTEL_RECORD.test(lines.find((line) => line.trim() !== '') ?? '')) return { kind: 'intel' };
  const bytes: number[] = [];
  for (const [index, line] of lines.entries()) {
    for (const token of line.split(/\s+/).filter(Boolean)) {
      if (!BYTE_TOKEN.test(token)) return { kind: 'unreadable', line: index + 1, reason: reasonFor(token) };
      if (bytes.length === MAX_MEMORY_BYTES) return { kind: 'unreadable', line: index + 1, reason: tooLargeReason };
      bytes.push(parseInt(token, HEX_RADIX));
    }
  }
  return { kind: 'bytes', bytes: Uint8Array.from(bytes) };
}

export function formatHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => `${hexByte(byte)}\n`).join('');
}

/**
 * What a run sends for a memory file: one byte per line whenever the file is bytes, which the
 * short `load_hex` counts on; anything else as written, since `$readmemh` may still read it.
 */
export function memoryTextForRun(text: string): string {
  const reading = readHex(text);
  return reading.kind === 'bytes' ? formatHex(reading.bytes) : text;
}
