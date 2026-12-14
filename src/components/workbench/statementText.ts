// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The statements on a line of VHDL, whole, also when they start or end on other lines. Pure. */

import { codeShape, type Piece } from './vhdlExpression';

export interface StatementText {
  /** As written, without its `;`. Lines are joined by a newline. */
  readonly text: string;
  /** `text` with comments and the insides of strings blanked, every offset where it was. */
  readonly shape: string;
  /** Where the line that was asked for starts in `text`: negative when the statement starts later on it. */
  readonly lineStart: number;
}

const STATEMENT_END = ';';

function endsStatement(line: string): boolean {
  return codeShape(line).includes(STATEMENT_END);
}

/** The nearest 0-based line before `index` that ends a statement, else the first: what is after its `;` belongs to the next. */
function firstLineOf(lines: readonly string[], index: number): number {
  let first = index;
  do first--;
  while (first > 0 && !endsStatement(lines[first]));
  return Math.max(first, 0);
}

/** The nearest 0-based line from `index` on that ends a statement; undefined when none does. */
function lastLineOf(lines: readonly string[], index: number): number | undefined {
  const last = lines.findIndex((line, i) => i >= index && endsStatement(line));
  return last < 0 ? undefined : last;
}

/** The statements that are, with their `;`, at least partly on 1-based `line`. */
export function closedStatements(lines: readonly string[], line: number): StatementText[] {
  const index = line - 1;
  const last = lastLineOf(lines, index);
  if (last === undefined) return [];
  const first = firstLineOf(lines, index);
  const around = lines.slice(first, last + 1);
  const shape = around.map(codeShape).join('\n');
  const text = around.join('\n');
  const lineStart = lines.slice(first, index).reduce((offset, before) => offset + before.length + 1, 0);
  const statements: StatementText[] = [];
  let start = 0;
  for (let end = shape.indexOf(STATEMENT_END); end >= 0; end = shape.indexOf(STATEMENT_END, start)) {
    if (end >= lineStart) statements.push({ text: text.slice(start, end), shape: shape.slice(start, end), lineStart: lineStart - start });
    start = end + 1;
  }
  return statements;
}

/** Offsets in a statement, end exclusive. */
export interface Extent {
  readonly start: number;
  readonly end: number;
}

/** A value as a piece of its line, and whether all of it is on that line. */
export interface PlacedValue {
  readonly piece: Piece;
  readonly isWhole: boolean;
}

/** A value without the blanks and comments around it, as a piece of its line; undefined when it starts on another line. */
export function pieceOnLine({ text, shape, lineStart }: StatementText, { start, end }: Extent): PlacedValue | undefined {
  const written = shape.slice(start, end);
  const first = start + written.length - written.trimStart().length;
  const last = start + written.trimEnd().length;
  const isOnLine = first >= lineStart && first < last && !shape.slice(Math.max(lineStart, 0), first).includes('\n');
  if (!isOnLine) return undefined;
  const lineEnd = shape.indexOf('\n', first);
  const isWhole = lineEnd < 0 || last <= lineEnd;
  const stop = isWhole ? last : first + shape.slice(first, lineEnd).trimEnd().length;
  return { piece: { text: text.slice(first, stop), start: first - lineStart, end: stop - lineStart }, isWhole };
}
