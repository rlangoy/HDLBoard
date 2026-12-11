// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useCallback, useEffect, useMemo, type RefObject, type SyntheticEvent } from 'react';
import { offsetOfLine } from '../diagnosticLocation';
import { showCaret } from '../useRevealLine';
import { cellAtCaret } from '../symbols/caretPosition';
import { useFileScopedState } from '../symbols/useFileScopedState';
import type { Bracket, BracketMap } from './bracketPairs';
import { alwaysShownMarks, caretMarks, mergeMarks, type BracketMarksByLine } from './bracketMarks';
import { partnerOf, shownBrackets, type ShownBrackets } from './shownBrackets';

/** The file a pane shows, as the bracket matching reads it. */
export interface BracketSource {
  readonly fileId: string;
  readonly text: string;
  readonly lines: readonly string[];
  readonly brackets: BracketMap;
}

/** What a pane draws of the brackets. */
export interface BracketView {
  /** Each line's bracket marks; a line without any is absent. */
  readonly marks: BracketMarksByLine;
  /** The bracket the caret is next to, when it has a partner. */
  readonly touched: Bracket | undefined;
  /** The other bracket of that pair: the one the student is looking for. */
  readonly partner: Bracket | undefined;
}

export interface BracketMatch {
  /** The caret's brackets and the closing brackets with nothing to close: for the focused pane. */
  readonly withCaret: BracketView;
  /** The closing brackets with nothing to close only: for the other pane of a split. */
  readonly withoutCaret: BracketView;
  /** Spread on the textarea: React fires it whenever the student moves the caret. */
  readonly onSelect: (event: SyntheticEvent<HTMLTextAreaElement>) => void;
}

/** A caret, not a selection: a selection shows no brackets. */
function collapsedCaret({ selectionStart, selectionEnd }: HTMLTextAreaElement): number | undefined {
  return selectionStart === selectionEnd ? selectionStart : undefined;
}

function viewOf(shown: ShownBrackets | undefined, marks: BracketMarksByLine): BracketView {
  const touched = shown?.kind === 'matched' ? shown.touched : undefined;
  return { marks, touched, partner: partnerOf(shown) };
}

/**
 * The brackets at the text cursor (docs/impl_bracket_matching.md § 4.2–4.4), and the
 * closing brackets with nothing to close, which show wherever the caret is.
 */
export function useBracketMatch(textareaRef: RefObject<HTMLTextAreaElement>, source: BracketSource): BracketMatch {
  const { fileId, text, lines, brackets } = source;
  const [caret, setCaret] = useFileScopedState<number>(fileId);
  const follow = useCallback((textarea: HTMLTextAreaElement) => setCaret(collapsedCaret(textarea)), [setCaret]);
  // The caret moved by code (Go to Bracket, Find, a Quick Fix) fires no React `onSelect`.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null) return undefined;
    const onSelectionChange = () => follow(textarea);
    textarea.addEventListener('selectionchange', onSelectionChange);
    return () => textarea.removeEventListener('selectionchange', onSelectionChange);
  }, [textareaRef, follow]);
  const shown = useMemo(
    () => (caret !== undefined && caret <= text.length ? shownBrackets(brackets, cellAtCaret(text, caret)) : undefined),
    [caret, text, brackets],
  );
  const always = useMemo(() => alwaysShownMarks(brackets), [brackets]);
  const withCaret = useMemo(() => viewOf(shown, mergeMarks(always, caretMarks(shown, lines))), [always, shown, lines]);
  const withoutCaret = useMemo(() => viewOf(undefined, always), [always]);
  const onSelect = useCallback((event: SyntheticEvent<HTMLTextAreaElement>) => follow(event.currentTarget), [follow]);
  return { withCaret, withoutCaret, onSelect };
}

/**
 * Puts the caret just after `bracket`, so the bracket is the one it touches and the
 * same pair stays shown, and scrolls it into view (Go to Bracket).
 */
export function moveCaretTo(textarea: HTMLTextAreaElement, bracket: Bracket): void {
  const index = offsetOfLine(textarea.value, bracket.line + 1) + bracket.offset + 1;
  textarea.focus();
  textarea.setSelectionRange(index, index);
  showCaret(textarea);
}
