// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the terminal received, and how the ASCII and HEX panes show it (docs/impl_rs232_terminal.md § 4.3). */

import { describe, expect, it } from 'vitest';
import { decodeUartItems, type UartItem } from './uartItems';
import { asciiPieces, EMPTY_TRANSCRIPT, hexPieces, MAX_TRANSCRIPT_ITEMS, withReceived, withRunStart, type Transcript } from './uartTranscript';

const bytes = (...values: number[]): UartItem[] => values.map((value) => ({ kind: 'byte', value }));
const text = (s: string): UartItem[] => bytes(...[...s].map((c) => c.charCodeAt(0)));
const received = (...batches: UartItem[][]): Transcript => batches.reduce((t, batch) => withReceived(t, batch), EMPTY_TRANSCRIPT);

describe('the ASCII pane', () => {
  it('joins text, and ends a line at CR LF, a lone CR or a lone LF', () => {
    expect(asciiPieces(received([...text('ab'), ...bytes(13, 10), ...text('c'), ...bytes(13), ...text('d')]).items)).toEqual([
      { kind: 'text', text: 'ab' },
      { kind: 'newline' },
      { kind: 'text', text: 'c' },
      { kind: 'newline' },
      { kind: 'text', text: 'd' },
    ]);
    expect(asciiPieces(received([...text('a'), ...bytes(10, 10)]).items)).toEqual([{ kind: 'text', text: 'a' }, { kind: 'newline' }, { kind: 'newline' }]);
  });

  it('pairs a CR and an LF that arrived in different frames', () => {
    expect(asciiPieces(received([...text('a'), ...bytes(13)], [...bytes(10), ...text('b')]).items)).toEqual([
      { kind: 'text', text: 'a' },
      { kind: 'newline' },
      { kind: 'text', text: 'b' },
    ]);
  });

  it('never pairs a CR with an LF after a new run\'s separator', () => {
    const transcript = withReceived(withRunStart(received(bytes(13))), bytes(10));
    expect(asciiPieces(transcript.items)).toEqual([{ kind: 'newline' }, { kind: 'separator' }, { kind: 'newline' }]);
  });

  it('shows a tab as text, other bytes as chips, and the errors', () => {
    const transcript = received(bytes(9, 7, 0xc3), [{ kind: 'framing', value: 0x41 }, { kind: 'unknown' }, { kind: 'lost', count: 2 }]);
    expect(asciiPieces(transcript.items)).toEqual([
      { kind: 'text', text: '\t' },
      { kind: 'chip', hex: '07 C3' },
      { kind: 'framing', hex: '41' },
      { kind: 'unknown' },
      { kind: 'lost', count: 2 },
    ]);
  });
});

describe('the HEX pane', () => {
  it('shows every byte as two digits, a run of them as one piece, a framing error marked', () => {
    expect(hexPieces(received([...bytes(0x48, 0x0a), { kind: 'framing', value: 0 }, ...bytes(0x41)]).items)).toEqual([
      { kind: 'bytes', hex: '48 0A', framing: false },
      { kind: 'bytes', hex: '00', framing: true },
      { kind: 'bytes', hex: '41', framing: false },
    ]);
  });

  it('drops the oldest only as far as needed: the notice takes no place', () => {
    const full = received(bytes(...Array(MAX_TRANSCRIPT_ITEMS).fill(0x41)));
    const more = withReceived(full, bytes(...Array(2048).fill(0x42)));
    expect(more.items).toHaveLength(MAX_TRANSCRIPT_ITEMS + 1);
    expect(more.items[0]).toEqual({ kind: 'trimmed' });
    expect(more.items.filter((item) => item.kind === 'byte' && item.value === 0x41)).toHaveLength(MAX_TRANSCRIPT_ITEMS - 2048);
  });

  it('keeps a flood light: thousands of bytes are one piece in each pane', () => {
    const flood = received(bytes(...Array(5000).fill(0)));
    expect(hexPieces(flood.items)).toHaveLength(1);
    expect(asciiPieces(flood.items)).toHaveLength(1);
  });
});

describe('the transcript', () => {
  it('counts framing errors and unknown frames; IDLE is not shown, FULL is a line in both panes', () => {
    const transcript = received([{ kind: 'idle' }, ...bytes(1), { kind: 'framing', value: 0 }, { kind: 'framing', value: 1 }, { kind: 'unknown' }, { kind: 'full' }]);
    expect(transcript.framingErrors).toBe(2);
    expect(transcript.unknownFrames).toBe(1);
    expect(transcript.items.some((item) => (item.kind as string) === 'idle')).toBe(false);
    expect(asciiPieces(transcript.items).at(-1)).toEqual({ kind: 'full' });
    expect(hexPieces(transcript.items).at(-1)).toEqual({ kind: 'full' });
  });

  it('starts a run below a separator, but not at the top or twice', () => {
    expect(withRunStart(EMPTY_TRANSCRIPT)).toBe(EMPTY_TRANSCRIPT);
    const once = withRunStart(received(bytes(1)));
    expect(once.items.map((item) => item.kind)).toEqual(['byte', 'separator']);
    expect(withRunStart(once)).toBe(once);
  });

  it('keeps the last 8192 items, dropping the oldest in steps of 2048 behind one mark', () => {
    const full = received(bytes(...Array(MAX_TRANSCRIPT_ITEMS).fill(65)));
    expect(full.items).toHaveLength(MAX_TRANSCRIPT_ITEMS);
    const over = withReceived(full, bytes(66));
    expect(over.items[0]).toEqual({ kind: 'trimmed' });
    expect(over.items).toHaveLength(MAX_TRANSCRIPT_ITEMS - 2048 + 2);
    expect(over.items[over.items.length - 1]).toEqual({ kind: 'byte', value: 66 });
    const again = withReceived(withReceived(over, bytes(...Array(2047).fill(67))), bytes(68));
    expect(again.items.filter((item) => item.kind === 'trimmed')).toHaveLength(1);
  });

  it('gives the same panes however the items were split into frames', () => {
    const items = decodeUartItems('48 65 0D 0A F41 X 6C') ?? [];
    const whole = received(items);
    const split = received(items.slice(0, 3), items.slice(3, 4), items.slice(4));
    expect(asciiPieces(split.items)).toEqual(asciiPieces(whole.items));
    expect(hexPieces(split.items)).toEqual(hexPieces(whole.items));
  });
});

describe('UART-RECV items in the page', () => {
  it('are read as the server writes them', () => {
    expect(decodeUartItems('48 F00 X L3 IDLE FULL')).toEqual([
      { kind: 'byte', value: 0x48 },
      { kind: 'framing', value: 0 },
      { kind: 'unknown' },
      { kind: 'lost', count: 3 },
      { kind: 'idle' },
      { kind: 'full' },
    ]);
    expect(decodeUartItems('48 zz')).toBeUndefined();
  });
});
