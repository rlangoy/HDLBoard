// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The bracket marks of each line (docs/impl_bracket_matching.md § 4.3–4.4). Pure.
 *
 * Lines are 0-based, as in `BracketMap`; ranges are character offsets, end exclusive.
 */

import type { CharRange } from '../vhdlHighlight';
import { isOpener, type Bracket, type BracketMap, type BracketPair } from './bracketPairs';
import type { ShownBrackets } from './shownBrackets';

/**
 * How a range is drawn, strongest first: where ranges overlap the earlier kind
 * wins (`BRACKET_MARK_PRIORITY`). `unmatched` is a closer with nothing to close, a
 * mistake; `unclosed` an opener still waiting for its closer, as while it is typed.
 */
export type BracketMarkKind = 'unmatched' | 'unclosed' | 'match' | 'enclosing' | 'region';

export const BRACKET_MARK_PRIORITY: readonly BracketMarkKind[] = ['unmatched', 'unclosed', 'match', 'enclosing', 'region'];

export interface BracketRange extends CharRange {
  readonly kind: BracketMarkKind;
}

export type BracketMarksByLine = ReadonlyMap<number, readonly BracketRange[]>;

export const NO_BRACKET_MARKS: BracketMarksByLine = new Map();

function markOf(bracket: Bracket, kind: BracketMarkKind): [number, BracketRange] {
  return [bracket.line, { start: bracket.offset, end: bracket.offset + 1, kind }];
}

/** Collects `[line, range]` entries into lists by line. */
function byLine(entries: readonly (readonly [number, BracketRange])[]): Map<number, BracketRange[]> {
  const lines = new Map<number, BracketRange[]>();
  for (const [line, range] of entries) lines.set(line, [...(lines.get(line) ?? []), range]);
  return lines;
}

/** Marks shown wherever the caret is: the closing brackets with nothing to close. Built once per edit. */
export function alwaysShownMarks(map: BracketMap): BracketMarksByLine {
  return byLine(map.unexpectedClosers.map((bracket) => markOf(bracket, 'unmatched')));
}

/** The code between a pair's brackets, line by line; a line with nothing between gets no range. */
function regionOf({ open, close }: BracketPair, lines: readonly string[]): [number, BracketRange][] {
  const region: [number, BracketRange][] = [];
  for (let line = open.line; line <= close.line; line++) {
    const start = line === open.line ? open.offset + 1 : 0;
    const end = line === close.line ? close.offset : (lines[line] ?? '').length;
    if (start < end) region.push([line, { start, end, kind: 'region' }]);
  }
  return region;
}

/** The marks the caret's brackets add, on the lines they touch only. */
export function caretMarks(shown: ShownBrackets | undefined, lines: readonly string[]): BracketMarksByLine {
  if (shown === undefined) return NO_BRACKET_MARKS;
  if (shown.kind === 'unmatched') {
    const kind = isOpener(shown.bracket.char) ? 'unclosed' : 'unmatched';
    return byLine([markOf(shown.bracket, kind)]);
  }
  const kind = shown.kind === 'matched' ? 'match' : 'enclosing';
  const ends = [markOf(shown.pair.open, kind), markOf(shown.pair.close, kind)];
  return byLine(shown.kind === 'matched' ? [...ends, ...regionOf(shown.pair, lines)] : ends);
}

/**
 * Both sets of marks. A line the caret's marks do not touch keeps the array it had,
 * so its memoised line is not drawn again when the caret moves.
 */
export function mergeMarks(always: BracketMarksByLine, caret: BracketMarksByLine): BracketMarksByLine {
  if (caret.size === 0) return always;
  const merged = new Map(always);
  for (const [line, ranges] of caret) merged.set(line, [...(always.get(line) ?? []), ...ranges]);
  return merged;
}
