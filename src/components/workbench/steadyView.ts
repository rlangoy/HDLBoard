// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Where to scroll so the code in view stays where it is when extra rows
 * (extraRows.ts) come or go above it. Pure.
 */

import { drawnRows, extraRowsAbove, type ExtraRowsByLine } from './extraRows';

/** The textarea's vertical scroll, right after the extra rows changed. */
export interface ChangedView {
  readonly scrollTop: number;
  /** How far it can scroll now. */
  readonly maxScrollTop: number;
  /** The scroll last seen before the change. */
  readonly lastScrollTop: number;
  readonly paddingTop: number;
  readonly lineHeight: number;
}

/**
 * The scroll before the rows changed. With fewer rows, the browser has already moved
 * a view that was past the new end back to it, so only there the last one seen counts.
 */
function scrollTopBefore({ scrollTop, maxScrollTop, lastScrollTop }: ChangedView): number {
  return scrollTop >= maxScrollTop - 1 ? Math.max(scrollTop, lastScrollTop) : scrollTop;
}

/** The first line of code (1-based) at least partly in view; the last line when only extra rows are. */
export function firstVisibleLine(lineCount: number, extra: ExtraRowsByLine, scrollTop: number, view: Pick<ChangedView, 'paddingTop' | 'lineHeight'>): number {
  const firstRow = Math.max(0, Math.floor((scrollTop - view.paddingTop) / view.lineHeight));
  const code = drawnRows(lineCount, extra).find((row, index) => index >= firstRow && !row.extra);
  return code ? code.line + 1 : lineCount;
}

/** The scroll that keeps the first visible line of code in place; undefined when no row above it came or went. */
export function steadyScrollTop(lineCount: number, before: ExtraRowsByLine, after: ExtraRowsByLine, view: ChangedView): number | undefined {
  const scrollTop = scrollTopBefore(view);
  const line = firstVisibleLine(lineCount, before, scrollTop, view);
  const added = extraRowsAbove(line, after) - extraRowsAbove(line, before);
  return added === 0 ? undefined : Math.max(0, scrollTop + added * view.lineHeight);
}
