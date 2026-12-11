// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { BRACKET_MARK_PRIORITY, type BracketMarkKind, type BracketRange } from '../brackets/bracketMarks';
import { isInside, markRanges, type CharRange, type MarkedToken, type Token } from '../vhdlHighlight';
import type { Occurrence, OccurrenceKind } from './types';

/** How a piece shows a search match (docs/impl_search.md § 5.4). */
export type FindMark = 'match' | 'current';

/**
 * A piece of a highlighted line: its token colour, the diagnostic underline, any
 * occurrence highlight, any search match and any bracket mark.
 */
export interface DecoratedPiece extends MarkedToken {
  readonly occurrence?: OccurrenceKind;
  readonly find?: FindMark;
  readonly bracket?: BracketMarkKind;
}

/** Everything marked on one line, each as character ranges of that line. */
export interface LineMarks {
  readonly diagnostics: readonly CharRange[];
  readonly occurrences: readonly Occurrence[];
  /** Search matches (docs/impl_search.md D5), and the current one if it is on this line. */
  readonly find?: readonly CharRange[];
  readonly currentFind?: CharRange;
  /** Bracket matching (docs/impl_bracket_matching.md § 4.3). */
  readonly brackets?: readonly BracketRange[];
}

const NO_RANGES: readonly CharRange[] = [];
const NO_BRACKETS: readonly BracketRange[] = [];

/**
 * Splits a line's tokens at every boundary of its marks (the existing `markRanges`
 * does the cutting) and labels each piece. The pieces put together are the line,
 * unchanged. Pure.
 */
export function decorateLine(tokens: readonly Token[], marks: LineMarks): DecoratedPiece[] {
  const { diagnostics, occurrences, find = NO_RANGES, currentFind, brackets = NO_BRACKETS } = marks;
  const onlyDiagnostics = occurrences.length === 0 && find.length === 0 && brackets.length === 0;
  if (onlyDiagnostics) return markRanges(tokens, diagnostics);
  const pieces = markRanges(tokens, [...diagnostics, ...occurrences, ...find, ...brackets]);
  let offset = 0;
  return pieces.map((piece) => {
    const at = offset;
    offset += piece.text.length;
    const occurrence = occurrences.find((o) => o.start <= at && at < o.end)?.kind;
    return {
      ...piece,
      marked: isInside(at, diagnostics),
      occurrence,
      find: findMarkAt(at, find, currentFind),
      bracket: bracketMarkAt(at, brackets),
    };
  });
}

function findMarkAt(at: number, findRanges: readonly CharRange[], current: CharRange | undefined): FindMark | undefined {
  if (current && current.start <= at && at < current.end) return 'current';
  return isInside(at, findRanges) ? 'match' : undefined;
}

/** The strongest bracket mark on character `at`. */
function bracketMarkAt(at: number, brackets: readonly BracketRange[]): BracketMarkKind | undefined {
  const kinds = new Set(brackets.filter((range) => range.start <= at && at < range.end).map((range) => range.kind));
  return BRACKET_MARK_PRIORITY.find((kind) => kinds.has(kind));
}
