// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which brackets the text cursor shows (docs/impl_bracket_matching.md § 4.2). Pure.
 */

import type { Bracket, BracketMap, BracketPair, Cell } from './bracketPairs';

/**
 * - `matched`: the caret is next to a bracket that has a partner;
 * - `enclosing`: the caret is inside a pair, next to neither bracket;
 * - `unmatched`: the caret is next to a bracket without a partner.
 */
export type ShownBrackets =
  | { readonly kind: 'matched'; readonly pair: BracketPair; readonly touched: Bracket }
  | { readonly kind: 'enclosing'; readonly pair: BracketPair }
  | { readonly kind: 'unmatched'; readonly bracket: Bracket };

/** The bracket on `cell`, with its pair when it has one. */
function bracketOn(map: BracketMap, cell: Cell): ShownBrackets | undefined {
  const pair = map.pairAt(cell);
  if (pair !== undefined) {
    const touched = pair.open.line === cell.line && pair.open.offset === cell.offset ? pair.open : pair.close;
    return { kind: 'matched', pair, touched };
  }
  const bracket = map.unmatchedAt(cell);
  return bracket && { kind: 'unmatched', bracket };
}

/**
 * The brackets to show for a caret before character `caret.offset` of its line:
 * the bracket just before it wins over the one just after it (it is the one
 * just typed), and with neither, the innermost pair around it.
 */
export function shownBrackets(map: BracketMap, caret: Cell): ShownBrackets | undefined {
  const before = caret.offset > 0 ? bracketOn(map, { line: caret.line, offset: caret.offset - 1 }) : undefined;
  const touching = before ?? bracketOn(map, caret);
  if (touching !== undefined) return touching;
  const pair = map.enclosing(caret);
  return pair && { kind: 'enclosing', pair };
}

/** The other bracket of a matched pair: the one the student is looking for. */
export function partnerOf(shown: ShownBrackets | undefined): Bracket | undefined {
  if (shown?.kind !== 'matched') return undefined;
  return shown.touched === shown.pair.open ? shown.pair.close : shown.pair.open;
}
