// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the send field becomes on the wire (docs/impl_rs232_terminal.md § 4.4). */

import { describe, expect, it } from 'vitest';
import { encodeSend, MAX_SEND_BYTES, parseHex, sendLabel } from './uartBytes';

describe('ASCII mode', () => {
  it('sends each ASCII character as one byte, with no line ending by default', () => {
    expect(encodeSend('Hi!', 'text', 'none')).toEqual({ ok: true, bytes: [0x48, 0x69, 0x21], note: undefined });
  });

  it('adds the chosen line ending', () => {
    expect(encodeSend('A', 'text', 'cr')).toMatchObject({ bytes: [0x41, 0x0d] });
    expect(encodeSend('A', 'text', 'lf')).toMatchObject({ bytes: [0x41, 0x0a] });
    expect(encodeSend('A', 'text', 'crlf')).toMatchObject({ bytes: [0x41, 0x0d, 0x0a] });
    expect(encodeSend('', 'text', 'crlf')).toMatchObject({ bytes: [0x0d, 0x0a] });
    expect(encodeSend('', 'text', 'none')).toMatchObject({ ok: true, bytes: [] });
  });

  it('sends a non-ASCII character as UTF-8, and says so', () => {
    expect(encodeSend('ø', 'text', 'none')).toEqual({ ok: true, bytes: [0xc3, 0xb8], note: 'ø is not ASCII: it is sent as 2 bytes, C3 B8.' });
  });

  it('refuses more than 1024 bytes, the line ending included', () => {
    expect(encodeSend('a'.repeat(MAX_SEND_BYTES), 'text', 'none').ok).toBe(true);
    expect(encodeSend('a'.repeat(MAX_SEND_BYTES - 1), 'text', 'crlf')).toEqual({ ok: false, error: 'At most 1024 bytes at a time (this is 1025).' });
  });
});

describe('HEX mode', () => {
  it('takes pairs separated by spaces or commas, 0x or not, or one even run', () => {
    for (const text of ['48 65 6C', '48,65,6c', '0x48 0x65 0x6C', '0x48,0x65, 0x6C', '48656C', ' 48  656C ']) {
      expect(parseHex(text)).toEqual({ ok: true, bytes: [0x48, 0x65, 0x6c] });
    }
  });

  it('names the token that is not a hex byte', () => {
    expect(parseHex('48 4G 6C')).toEqual({ ok: false, error: '4G is not a hex byte. Use two hex digits per byte, like 48 65 6C.' });
    expect(parseHex('486')).toMatchObject({ ok: false, error: expect.stringMatching(/^486 is not a hex byte/) });
    expect(encodeSend('0x', 'hex', 'crlf')).toMatchObject({ ok: false });
  });

  it('adds no line ending', () => {
    expect(encodeSend('0D 0A', 'hex', 'crlf')).toEqual({ ok: true, bytes: [0x0d, 0x0a] });
  });
});

describe('a send\'s label', () => {
  it('is the text, shortened', () => {
    expect(sendLabel('Hello', 'text')).toBe('Hello');
    expect(sendLabel('x'.repeat(40), 'text')).toBe(`${'x'.repeat(23)}…`);
    expect(sendLabel(' 48 65 ', 'hex')).toBe('48 65');
  });
});
