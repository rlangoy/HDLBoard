// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The rows the editor adds under a marked line: the message, wrapped, when it would
 * not be seen whole after the code without scrolling (and past the widest line no
 * scrolling reaches it), and the Quick Fix button. A message is never cut. Pure.
 */

import type { QuickFix } from './diagnosticAdvice';
import { visualColumn } from './diagnosticLocation';
import { quickFixOf, type LineDiagnostic } from './diagnosticStore';
import type { DiagnosticSeverity } from './diagnostics';
import { inlineText } from './diagnosticText';
import type { DrawnRow } from './symbols/pointerPosition';

/** Columns between the code and its inline message (CodeEditor.css `.wb-editor__diag-inline`). */
export const INLINE_GAP_COLUMNS = 3;
/** A message row is never narrower than this, however deeply the code is indented. */
const MIN_MESSAGE_COLUMNS = 20;
const LEADING_WHITESPACE = /^[ \t]*/;

export type ExtraRow =
  | { readonly kind: 'message'; readonly severity: DiagnosticSeverity; readonly indent: number; readonly text: string }
  | { readonly kind: 'fix'; readonly indent: number; readonly fix: QuickFix; readonly line: number };

/** Per 1-based line number, the rows drawn under it. */
export type ExtraRowsByLine = ReadonlyMap<number, readonly ExtraRow[]>;

/** The room the editor has, in characters. */
export interface EditorWidth {
  /** How many columns show without scrolling sideways. */
  readonly visibleColumns: number;
  readonly tabSize: number;
}

const CODE_MARK = '`';

/** How many characters `text` takes on screen: its backticks only mark code (CodeText.tsx). */
function shownLength(text: string): number {
  return text.split(CODE_MARK).join('').length;
}

/**
 * Splits `text` at spaces into rows of at most `width` shown characters; a longer word
 * gets a row of its own, cut. Code in backticks that is split over rows is closed at
 * the end of each row and opened again on the next, so it stays code on every row.
 */
export function wrapWords(text: string, width: number): string[] {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(' ')) {
    const joined = row === '' ? word : `${row} ${word}`;
    if (shownLength(joined) <= width || row === '') row = joined;
    else {
      rows.push(row);
      row = word;
    }
  }
  rows.push(row);
  return withCodeClosed(rows.flatMap((wrapped) => (shownLength(wrapped) <= width ? [wrapped] : cutToWidth(wrapped, width))));
}

/** `text` in pieces of `width` shown characters; a backtick stays with the character after it. */
function cutToWidth(text: string, width: number): string[] {
  const pieces: string[] = [];
  let piece = '';
  for (const character of text) {
    const isFull = shownLength(piece) >= width && character !== CODE_MARK;
    if (isFull) {
      pieces.push(piece);
      piece = '';
    }
    piece += character;
  }
  return [...pieces, piece];
}

/** Each row with the code it is in the middle of closed at its end and opened again at the next row's start. */
function withCodeClosed(rows: readonly string[]): string[] {
  let isInCode = false;
  return rows.map((row) => {
    const opened = isInCode ? `${CODE_MARK}${row}` : row;
    const marks = row.split(CODE_MARK).length - 1;
    if (marks % 2 === 1) isInCode = !isInCode;
    return isInCode ? `${opened}${CODE_MARK}` : opened;
  });
}

/** Whether the inline message after `code` is seen whole without scrolling sideways. */
function inlineFitsInView(code: string, inline: string, width: EditorWidth): boolean {
  const end = visualColumn(code, code.length, width.tabSize) + INLINE_GAP_COLUMNS + shownLength(inline);
  return end <= width.visibleColumns;
}

function messageRows(marked: LineDiagnostic, indent: number, width: EditorWidth): ExtraRow[] {
  const columns = Math.max(MIN_MESSAGE_COLUMNS, width.visibleColumns - indent);
  return wrapWords(inlineText(marked), columns).map((row) => ({ kind: 'message', severity: marked.severity, indent, text: row }));
}

/** The code's indent, less where the view leaves a message row too little room after it. */
function rowIndent(code: string, width: EditorWidth): number {
  const indent = visualColumn(code, LEADING_WHITESPACE.exec(code)?.[0].length ?? 0, width.tabSize);
  return Math.max(0, Math.min(indent, width.visibleColumns - MIN_MESSAGE_COLUMNS));
}

function rowsUnder(marked: LineDiagnostic, code: string, width: EditorWidth): ExtraRow[] {
  const indent = rowIndent(code, width);
  const inline = inlineText(marked);
  const isBelow = inline !== '' && !inlineFitsInView(code, inline, width);
  const messages = isBelow ? messageRows(marked, indent, width) : [];
  const fix = quickFixOf(marked);
  return fix ? [...messages, { kind: 'fix', indent, fix, line: marked.line }] : messages;
}

/** The extra rows under each marked line of `lines` (the file's code, one entry per line). */
export function extraRowsByLine(marked: readonly LineDiagnostic[], lines: readonly string[], width: EditorWidth): ExtraRowsByLine {
  const byLine = new Map<number, readonly ExtraRow[]>();
  for (const line of marked) {
    const rows = rowsUnder(line, lines[line.line - 1] ?? '', width);
    if (rows.length > 0) byLine.set(line.line, rows);
  }
  return byLine;
}

/** Whether a line's message is drawn on rows of its own instead of after the code. */
export function hasMessageRows(rows: readonly ExtraRow[] | undefined): boolean {
  return rows?.some((row) => row.kind === 'message') ?? false;
}

/** Every row the editor draws, in order: each line of the file, then its extra rows. */
export function drawnRows(lineCount: number, extra: ExtraRowsByLine): DrawnRow[] {
  const rows: DrawnRow[] = [];
  for (let line = 0; line < lineCount; line++) {
    const extraRows = extra.get(line + 1) ?? [];
    rows.push({ line, extra: false }, ...extraRows.map(() => ({ line, extra: true })));
  }
  return rows;
}

/** The extra rows drawn above a 1-based line: the drawn line is that many rows lower than the textarea's. */
export function extraRowsAbove(line: number, extra: ExtraRowsByLine): number {
  let count = 0;
  for (const [marked, rows] of extra) if (marked < line) count += rows.length;
  return count;
}

export function countExtraRows(extra: ExtraRowsByLine): number {
  return [...extra.values()].reduce((count, rows) => count + rows.length, 0);
}
