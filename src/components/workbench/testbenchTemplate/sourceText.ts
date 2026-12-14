// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A design's source read twice, for the interface readers: once to find the structure
 * in, once to copy words from. Both readings keep the source's length, so an offset
 * points at the same character in each. Pure.
 */

import { blankSource } from '../tbDetect/blank';
import type { Language } from '../tbDetect/types';

/** Offsets in the source, `to` exclusive. */
export interface Range {
  readonly from: number;
  readonly to: number;
}

/** A string is matched first, so a comment marker inside one stays. A block comment without its end goes on to the last line. */
const STRING_OR_COMMENT: Readonly<Record<Language, RegExp>> = {
  vhdl: /"[^"\n]*"|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
  verilog: /"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
};

const OPENING = '([{';
const CLOSING = ')]}';

export interface SourceText {
  /** The detector's blanked source: comments and strings are spaces. Where to look for structure. */
  readonly code: string;
  /** The source with only its comments blanked: what to copy a default value from. */
  readonly text: string;
  /** As written, comments too. */
  readonly source: string;
}

export function sourceText(language: Language, source: string): SourceText {
  const blankComment = (match: string) => (match.startsWith('"') ? match : match.replace(/[^\n]/g, ' '));
  return { code: blankSource(language, source).code, text: source.replace(STRING_OR_COMMENT[language], blankComment), source };
}

/** The words of `range` as written, comments left out and each run of white space one space. */
export function wordsOf(text: string, range: Range): string {
  return squeezeSpace(text.slice(range.from, range.to));
}

/** The text with each run of white space one space, and none at either end; a string literal is kept as written. */
export function squeezeSpace(text: string): string {
  return text.replace(/("(?:\\.|[^"\\\n])*")|\s+/g, (_space: string, literal: string | undefined) => literal ?? ' ').trim();
}

/** The offset of the first character at or after `at` that is not white space. */
export function skipSpace(code: string, at: number): number {
  let next = at;
  while (next < code.length && /\s/.test(code[next])) next++;
  return next;
}

/** The parts of `range` between the `separator`s that are outside any brackets. */
export function splitTopLevel(code: string, range: Range, separator: string): Range[] {
  const parts: Range[] = [];
  let depth = 0;
  let from = range.from;
  for (let at = range.from; at < range.to; at++) {
    if (OPENING.includes(code[at])) depth++;
    else if (CLOSING.includes(code[at])) depth--;
    else if (code[at] === separator && depth === 0) {
      parts.push({ from, to: at });
      from = at + 1;
    }
  }
  parts.push({ from, to: range.to });
  return parts;
}

/** Whether any of a comment is in `range`. */
export function hasComment({ text, source }: SourceText, { from, to }: Range): boolean {
  return text.slice(from, to) !== source.slice(from, to);
}

const BLOCK_COMMENT_MARK_LENGTH = 2;

/** Whether `offset` is after a `/*` and before its end, or it has no end. */
export function isInBlockComment({ text, source }: SourceText, offset: number): boolean {
  const opened = source.lastIndexOf('/*', offset - 1);
  if (opened < 0 || text[opened] === source[opened]) return false;
  const closed = source.indexOf('*/', opened + BLOCK_COMMENT_MARK_LENGTH);
  return closed < 0 || offset < closed + BLOCK_COMMENT_MARK_LENGTH;
}

/** Whether `range` holds nothing but white space. */
export function isBlank(code: string, range: Range): boolean {
  return code.slice(range.from, range.to).trim() === '';
}
