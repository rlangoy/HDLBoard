// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ExtraRowsByLine } from './extraRows';
import { steadyScrollTop } from './steadyView';
import { measureText } from './symbols/textMetrics';

/** What the editor draws; `lines` is the same array until the text changes. */
export interface DrawnFile {
  readonly fileId: string;
  readonly lines: readonly string[];
  readonly extraRows: ExtraRowsByLine;
}

/**
 * Keeps the code in view in place when extra rows come or go above it, as when a
 * running simulation reports a message. The layers have no scroll anchoring
 * (CodeEditor.css), so this scrolls the textarea, and the others follow its scroll
 * event before the next paint. An edit places the view itself, so it is left alone.
 * A reveal and a click on the drawn text set their own scroll after this, not on top of it.
 */
export function useSteadyView(textareaRef: RefObject<HTMLTextAreaElement>, drawn: DrawnFile): void {
  const { fileId, lines, extraRows } = drawn;
  // Read while rendering: the commit may move the view before the effect sees it (steadyView.ts).
  const lastScrollTop = textareaRef.current?.scrollTop ?? 0;
  const previous = useRef(drawn);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { fileId, lines, extraRows };
    const textarea = textareaRef.current;
    if (!textarea || before.fileId !== fileId || before.lines !== lines || before.extraRows === extraRows) return;
    if (before.extraRows.size === 0 && extraRows.size === 0) return;
    const { paddingTop, lineHeight } = measureText(textarea);
    const scrollTop = steadyScrollTop(lines.length, before.extraRows, extraRows, {
      scrollTop: textarea.scrollTop,
      maxScrollTop: textarea.scrollHeight - textarea.clientHeight,
      lastScrollTop,
      paddingTop,
      lineHeight,
    });
    if (scrollTop !== undefined) textarea.scrollTop = scrollTop;
    // `lastScrollTop` is the one from the render that changed the rows; a scroll alone must not run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textareaRef, fileId, lines, extraRows]);
}
