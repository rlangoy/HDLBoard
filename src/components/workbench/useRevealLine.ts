// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useRef, type RefObject } from 'react';
import { countLines, offsetOfLine, scrollToShow, scrollToShowEnd, visualColumn } from './diagnosticLocation';
import { measureText } from './symbols/textMetrics';

/**
 * The last id handed out, kept on `globalThis` rather than in this module: a
 * Vite hot update runs the module again while the editor keeps the id it last
 * handled, and a counter started over would hand that id out again (one reveal
 * skipped) or a lower one (an older request winning).
 */
const REVEAL_SEQ = Symbol.for('hdlboard.revealSeq');

/** A fresh `RevealRequest.id`, shared by every source of reveals so the newest always wins. */
export function nextRevealId(): number {
  const holder = globalThis as { [REVEAL_SEQ]?: number };
  const id = (holder[REVEAL_SEQ] ?? 0) + 1;
  holder[REVEAL_SEQ] = id;
  return id;
}

/** Ask the editor to show a line: `id` changes on every request, so the same line can be revealed twice. */
export interface RevealRequest {
  readonly fileId: string;
  readonly line: number;
  /** The character on the line to show (0-based): an error's word, which may be far to the right on a long line. */
  readonly index?: number;
  readonly id: number;
  /** Move the caret and focus there (default); false only scrolls, for the pane the student did not click. */
  readonly focus?: boolean;
  /** The id of a symbol to highlight there until the next click (Go to declaration). */
  readonly highlight?: string;
  /** Pin the line's problem card (DiagnosticCard.tsx) once it is in view: a design-check console link. */
  readonly openCard?: boolean;
}

/** How much code stays visible left of a revealed word, in characters. */
const LEFT_CONTEXT_CHARS = 8;
/** Lines kept in view above and below the caret's line when it is scrolled to. */
const CARET_CONTEXT_LINES = 2;

/** Where character `index` of `line` is sideways, how wide a character is, and what the textarea shows. */
function sidewaysPlace(textarea: HTMLTextAreaElement, line: string, index: number) {
  const { paddingLeft, charWidth, tabSize } = measureText(textarea);
  const x = paddingLeft + visualColumn(line, index, tabSize) * charWidth;
  return { x, charWidth, view: { scroll: textarea.scrollLeft, size: textarea.clientWidth } };
}

/** Scrolls sideways just enough to show character `index` of `line`; a word already in view does not move. */
function revealIndex(textarea: HTMLTextAreaElement, line: string, index: number): void {
  const { x, charWidth, view } = sidewaysPlace(textarea, line, index);
  textarea.scrollLeft = scrollToShow(x, view, LEFT_CONTEXT_CHARS * charWidth);
}

/** Scrolls just enough to show the caret, with the new code in front of it and a few lines around it. */
export function showCaret(textarea: HTMLTextAreaElement): void {
  const { value, selectionStart } = textarea;
  const line = countLines(value.slice(0, selectionStart));
  const { paddingTop, lineHeight } = measureText(textarea);
  const view = { scroll: textarea.scrollTop, size: textarea.clientHeight };
  textarea.scrollTop = scrollToShow(paddingTop + (line - 1) * lineHeight, view, CARET_CONTEXT_LINES * lineHeight);
  const { x, charWidth, view: sideways } = sidewaysPlace(textarea, lineText(value, line), selectionStart - offsetOfLine(value, line));
  textarea.scrollLeft = scrollToShowEnd(x, sideways, charWidth);
}

function lineText(content: string, line: number): string {
  return content.split('\n')[line - 1] ?? '';
}

/** The file shown; `extraRowsAbove` counts the rows drawn above a line (extraRows.ts), none when absent. */
export interface RevealedFile {
  readonly id: string;
  readonly content: string;
  readonly extraRowsAbove?: (line: number) => number;
}

/**
 * Scrolls the textarea so `reveal.line`, as drawn below any extra rows, is in the
 * middle, and sideways so its `index` shows, and puts the caret there (at the line's
 * start without one).
 * Neither the scroll nor `focus({ preventScroll })` fires `pointerdown`, so the
 * reveal never clears the markers it is showing (§ 4.5.2).
 */
export function useRevealLine(
  textareaRef: RefObject<HTMLTextAreaElement>,
  active: RevealedFile | null,
  reveal: RevealRequest | null | undefined,
): void {
  const handledId = useRef<number | null>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!reveal || !active || !textarea) return;
    if (reveal.fileId !== active.id || handledId.current === reveal.id) return;
    handledId.current = reveal.id;

    const { lineHeight } = measureText(textarea);
    const drawnRow = reveal.line - 1 + (active.extraRowsAbove?.(reveal.line) ?? 0);
    textarea.scrollTop = Math.max(0, drawnRow * lineHeight - textarea.clientHeight / 2);
    if (reveal.index !== undefined) revealIndex(textarea, lineText(active.content, reveal.line), reveal.index);
    if (reveal.focus === false) return;
    const caret = offsetOfLine(active.content, reveal.line) + (reveal.index ?? 0);
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(caret, caret);
    // `active.content` is read once, when the request arrives; later edits must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal?.id, active?.id]);
}
