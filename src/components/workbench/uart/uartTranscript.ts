// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the RS232 terminal has received, and how its ASCII and HEX views show it
 * (docs/impl_rs232_terminal.md § 4.3; the Both view's table is `uartTable.ts`). The transcript
 * keeps the last 8192 items across runs, with a separator where a run starts; the counters
 * count framing errors and frames with an unknown bit since the last *Clear receive*. Pure.
 */

import type { UartItem } from './uartItems';
import { hexByte } from './uartBytes';

/**
 * A received item but `IDLE` (a state the status row shows), or a mark the page adds: where a
 * run starts, where older items were dropped.
 */
export type TranscriptItem = Exclude<UartItem, { kind: 'idle' }> | { readonly kind: 'separator' } | { readonly kind: 'trimmed' };

export interface Transcript {
  readonly items: readonly TranscriptItem[];
  /** The receive position of the first item kept: the bytes trimmed away still count. */
  readonly firstAddress: number;
  readonly framingErrors: number;
  readonly unknownFrames: number;
}

export const EMPTY_TRANSCRIPT: Transcript = { items: [], firstAddress: 0, framingErrors: 0, unknownFrames: 0 };

export const MAX_TRANSCRIPT_ITEMS = 8192;
const TRIM_STEP = 2048;

/** A received frame: it takes one position in the receive buffer, whether it is good or not. */
export type ReceivedFrame = Extract<TranscriptItem, { kind: 'byte' | 'framing' | 'unknown' }>;

export const isFrame = (item: TranscriptItem): item is ReceivedFrame =>
  item.kind === 'byte' || item.kind === 'framing' || item.kind === 'unknown';

/**
 * The transcript holding `items`, the oldest dropped in steps of TRIM_STEP until at most
 * MAX_TRANSCRIPT_ITEMS are left, one mark in their place; the mark itself takes no place.
 */
function withItems(transcript: Transcript, items: readonly TranscriptItem[]): Transcript {
  const kept = items.filter((item) => item.kind !== 'trimmed');
  if (kept.length <= MAX_TRANSCRIPT_ITEMS) return { ...transcript, items };
  let drop = 0;
  while (kept.length - drop > MAX_TRANSCRIPT_ITEMS) drop += TRIM_STEP;
  const droppedFrames = kept.slice(0, drop).filter(isFrame).length;
  return { ...transcript, items: [{ kind: 'trimmed' }, ...kept.slice(drop)], firstAddress: transcript.firstAddress + droppedFrames };
}

const isShown = (item: UartItem): item is Exclude<UartItem, { kind: 'idle' }> => item.kind !== 'idle';

/**
 * `items` received, at the end. `IDLE` is a state, not text: the status row reads it from the
 * run. `FULL` is both: a line in the panes, and the status row's, which *Clear receive* keeps.
 */
export function withReceived(transcript: Transcript, items: readonly UartItem[]): Transcript {
  const shown = items.filter(isShown);
  if (shown.length === 0) return transcript;
  const counted = {
    ...transcript,
    framingErrors: transcript.framingErrors + shown.filter((item) => item.kind === 'framing').length,
    unknownFrames: transcript.unknownFrames + shown.filter((item) => item.kind === 'unknown').length,
  };
  return withItems(counted, [...transcript.items, ...shown]);
}

/** A new run's data starts below a separator, unless there is nothing above it. */
export function withRunStart(transcript: Transcript): Transcript {
  const last = transcript.items[transcript.items.length - 1];
  if (last === undefined || last.kind === 'separator') return transcript;
  return withItems(transcript, [...transcript.items, { kind: 'separator' }]);
}

// --- The ASCII pane ----------------------------------------------------------------------

/** One piece of the ASCII pane: text, a line break, a chip for a byte that is not text, or a mark. */
export type AsciiPiece =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'newline' }
  | { readonly kind: 'chip'; readonly hex: string }
  | { readonly kind: 'framing'; readonly hex: string }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'lost'; readonly count: number }
  | { readonly kind: 'full' }
  | { readonly kind: 'separator' }
  | { readonly kind: 'trimmed' };

const CR = 0x0d;
const LF = 0x0a;
const TAB = 0x09;
const FIRST_PRINTABLE = 0x20;
const LAST_PRINTABLE = 0x7e;

const isPrintable = (value: number): boolean => value === TAB || (value >= FIRST_PRINTABLE && value <= LAST_PRINTABLE);

/** A received byte as the ASCII pane shows it. */
function bytePiece(value: number): AsciiPiece {
  if (value === CR || value === LF) return { kind: 'newline' };
  return isPrintable(value) ? { kind: 'text', text: String.fromCharCode(value) } : { kind: 'chip', hex: hexByte(value) };
}

/** Anything but a byte, as the ASCII pane shows it. */
function markPiece(item: Exclude<TranscriptItem, { kind: 'byte' }>): AsciiPiece {
  switch (item.kind) {
    case 'framing':
      return { kind: 'framing', hex: hexByte(item.value) };
    case 'lost':
      return { kind: 'lost', count: item.count };
    case 'unknown':
    case 'full':
    case 'separator':
    case 'trimmed':
      return { kind: item.kind };
  }
}

const isByteOf = (item: TranscriptItem | undefined, value: number): boolean => item?.kind === 'byte' && item.value === value;

/** `piece` joined onto `last` when both are text, or both chips: one element per run, not per byte. */
function joined(last: AsciiPiece | undefined, piece: AsciiPiece): AsciiPiece | undefined {
  if (piece.kind === 'text' && last?.kind === 'text') return { kind: 'text', text: last.text + piece.text };
  if (piece.kind === 'chip' && last?.kind === 'chip') return { kind: 'chip', hex: `${last.hex} ${piece.hex}` };
  return undefined;
}

/**
 * The ASCII pane's pieces, neighbouring text joined and neighbouring chips joined: CR LF, a lone
 * CR and a lone LF each end one line, also when the CR and the LF came in different frames; a
 * separator ends any CR's pairing, so a run never borrows the last run's CR.
 */
export function asciiPieces(items: readonly TranscriptItem[]): AsciiPiece[] {
  const pieces: AsciiPiece[] = [];
  let previous: TranscriptItem | undefined;
  for (const item of items) {
    // CR LF is one line break: the CR made it, the LF adds nothing.
    const secondOfCrLf = isByteOf(previous, CR) && isByteOf(item, LF);
    previous = item;
    if (secondOfCrLf) continue;
    const piece = item.kind === 'byte' ? bytePiece(item.value) : markPiece(item);
    const merged = joined(pieces[pieces.length - 1], piece);
    if (merged === undefined) pieces.push(piece);
    else pieces[pieces.length - 1] = merged;
  }
  return pieces;
}

// --- The HEX pane ------------------------------------------------------------------------

/**
 * One piece of the HEX pane: a run of bytes as two digits each, space separated (red when they
 * are framing errors), or a mark. One element per run, not per byte: a flood stays light.
 */
export type HexPiece =
  | { readonly kind: 'bytes'; readonly hex: string; readonly framing: boolean }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'lost'; readonly count: number }
  | { readonly kind: 'full' }
  | { readonly kind: 'separator' }
  | { readonly kind: 'trimmed' };

function hexPiece(item: TranscriptItem): HexPiece {
  if (item.kind === 'byte' || item.kind === 'framing') return { kind: 'bytes', hex: hexByte(item.value), framing: item.kind === 'framing' };
  if (item.kind === 'lost') return { kind: 'lost', count: item.count };
  return { kind: item.kind };
}

export function hexPieces(items: readonly TranscriptItem[]): HexPiece[] {
  const pieces: HexPiece[] = [];
  for (const item of items) {
    const piece = hexPiece(item);
    const last = pieces[pieces.length - 1];
    if (piece.kind === 'bytes' && last?.kind === 'bytes' && last.framing === piece.framing) pieces[pieces.length - 1] = { ...last, hex: `${last.hex} ${piece.hex}` };
    else pieces.push(piece);
  }
  return pieces;
}
