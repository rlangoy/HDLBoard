// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Editing the bytes of a memory: overwrite, clear and resize, a selection, and undo. A
 * memory has a fixed size, so nothing here moves a byte to another address. Pure.
 */

import { hexByte, parseHex } from '../uart/uartBytes';
import { MAX_MEMORY_BYTES } from './hexText';

/** From where the selection started to where the cursor is; one byte when they are equal. */
export interface Selection {
  readonly anchor: number;
  readonly cursor: number;
}

export const selectOnly = (address: number): Selection => ({ anchor: address, cursor: address });

/** The selection's first address and the one after its last. */
export function rangeOf({ anchor, cursor }: Selection): { readonly from: number; readonly to: number } {
  return { from: Math.min(anchor, cursor), to: Math.max(anchor, cursor) + 1 };
}

/** The selection moved inside a memory of `size` bytes. */
export function clampSelection({ anchor, cursor }: Selection, size: number): Selection {
  const last = Math.max(size - 1, 0);
  return { anchor: Math.min(anchor, last), cursor: Math.min(cursor, last) };
}

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at]);

export function overwritten(bytes: Uint8Array, at: number, values: readonly number[]): Uint8Array {
  const next = bytes.slice();
  next.set(values, at);
  return next;
}

export function cleared(bytes: Uint8Array, selection: Selection): Uint8Array {
  const { from, to } = rangeOf(selection);
  return bytes.slice().fill(0, from, to);
}

export function resized(bytes: Uint8Array, size: number): Uint8Array {
  const next = new Uint8Array(size);
  next.set(bytes.subarray(0, size));
  return next;
}

/** Whether making the memory `size` bytes would drop bytes that are not 00. */
export const dropsData = (bytes: Uint8Array, size: number): boolean => bytes.subarray(size).some((byte) => byte !== 0);

export function selectedHex(bytes: Uint8Array, selection: Selection): string {
  const { from, to } = rangeOf(selection);
  return Array.from(bytes.subarray(from, to), hexByte).join(' ');
}

export type Paste = { readonly ok: true; readonly values: readonly number[] } | { readonly ok: false; readonly reason: string };

/** `values` as a paste at `at`, refused when they do not all fit: a paste goes in whole or not at all. */
export function fittedPaste(values: readonly number[], at: number, size: number): Paste {
  const room = size - at;
  if (values.length <= room) return { ok: true, values };
  const advice = size < MAX_MEMORY_BYTES ? ' Make Size larger first.' : '';
  return { ok: false, reason: `Nothing was pasted: ${values.length} bytes do not fit in the ${room} from here to the end.${advice}` };
}

/** What pasting the hex `text` at `at` writes, or why nothing is pasted. */
export function pasteOf(text: string, at: number, size: number): Paste {
  const parsed = parseHex(text);
  return parsed.ok ? fittedPaste(parsed.bytes, at, size) : { ok: false, reason: `Nothing was pasted: ${parsed.error}` };
}

export interface Snapshot {
  readonly bytes: Uint8Array;
  readonly cursor: number;
}

export interface EditHistory {
  readonly past: readonly Snapshot[];
  readonly future: readonly Snapshot[];
}

export const NO_HISTORY: EditHistory = { past: [], future: [] };
/** Each step holds the whole memory: at most 200 × 64 KiB. */
export const MAX_UNDO_STEPS = 200;

export const recorded = (history: EditHistory, before: Snapshot): EditHistory => ({
  past: [...history.past, before].slice(-MAX_UNDO_STEPS),
  future: [],
});

export interface HistoryStep {
  readonly history: EditHistory;
  readonly restored: Snapshot;
}

export function undone({ past, future }: EditHistory, now: Snapshot): HistoryStep | undefined {
  const restored = past.at(-1);
  return restored && { history: { past: past.slice(0, -1), future: [...future, now] }, restored };
}

export function redone({ past, future }: EditHistory, now: Snapshot): HistoryStep | undefined {
  const restored = future.at(-1);
  return restored && { history: { past: [...past, now], future: future.slice(0, -1) }, restored };
}
