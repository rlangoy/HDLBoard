// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** A file's text as lines, for the Quick Fixes and the advice that read it. Pure. */

/** The file's lines, without line endings (a trailing `\r` is dropped, as GHDL reads it). */
export function splitLines(content: string): string[] {
  return content.split('\n').map((line) => line.replace(/\r$/, ''));
}

/**
 * The offset where 1-based `line` starts, the text's length past its last line; a `\r`
 * before a newline counts, so offsets stay the text's own.
 */
export function startOfLine(text: string, line: number): number {
  let start = 0;
  for (let passed = 1; passed < line; passed++) {
    const newline = text.indexOf('\n', start);
    if (newline < 0) return text.length;
    start = newline + 1;
  }
  return start;
}

/** The line ending the file uses, for text inserted into it. */
export function lineEnding(content: string): '\r\n' | '\n' {
  return content.includes('\r\n') ? '\r\n' : '\n';
}

/** The spaces and tabs a line starts with. */
export function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)?.[0] ?? '';
}

/** The length of the longest of `texts`: how wide a column of them is. */
export function widest(texts: readonly string[]): number {
  return Math.max(...texts.map((text) => text.length));
}

/** A change to one place in the file: `removed` characters at `offset` become `text`. */
export interface TextEdit {
  readonly offset: number;
  /** How many characters `text` replaces; 0 for an insertion. */
  readonly removed: number;
  readonly text: string;
  /** Where the caret goes once the edit is made: the end of what was added, so the student sees it. */
  readonly caret: number;
}

/** The file with the edit made. */
export function applyTextEdit(content: string, edit: TextEdit): string {
  return `${content.slice(0, edit.offset)}${edit.text}${content.slice(edit.offset + edit.removed)}`;
}

/** Both edits as one, so that one undo takes out both. `later` is further down the same `content`. */
export function joinEdits(content: string, earlier: TextEdit, later: TextEdit): TextEdit {
  const between = content.slice(earlier.offset + earlier.removed, later.offset);
  return {
    offset: earlier.offset,
    removed: later.offset + later.removed - earlier.offset,
    text: `${earlier.text}${between}${later.text}`,
    caret: later.caret + earlier.text.length - earlier.removed,
  };
}
