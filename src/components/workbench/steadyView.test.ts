// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import type { ExtraRow, ExtraRowsByLine } from './extraRows';
import { firstVisibleLine, steadyScrollTop, type ChangedView } from './steadyView';

const LINES = 100;
const NONE: ExtraRowsByLine = new Map();
const row: ExtraRow = { kind: 'message', severity: 'error', indent: 0, text: 'message' };

/** `count` extra rows under `line`. */
const under = (line: number, count: number): ExtraRowsByLine => new Map([[line, Array.from({ length: count }, () => row)]]);

const view = (scrollTop: number, also: Partial<ChangedView> = {}): ChangedView => ({
  scrollTop,
  maxScrollTop: 10_000,
  lastScrollTop: scrollTop,
  paddingTop: 12,
  lineHeight: 20,
  ...also,
});

describe('firstVisibleLine', () => {
  it('is line 1 at the top, and a partly visible line counts', () => {
    expect(firstVisibleLine(LINES, NONE, 0, view(0))).toBe(1);
    expect(firstVisibleLine(LINES, NONE, 812, view(812))).toBe(41);
    expect(firstVisibleLine(LINES, NONE, 831, view(831))).toBe(41);
    expect(firstVisibleLine(LINES, NONE, 832, view(832))).toBe(42);
  });

  it('skips extra rows at the top of the view', () => {
    expect(firstVisibleLine(LINES, under(10, 5), 12 + 11 * 20, view(0))).toBe(11);
  });

  it('is the last line when only its extra rows are in view', () => {
    expect(firstVisibleLine(LINES, under(LINES, 5), 12 + 102 * 20, view(0))).toBe(LINES);
  });
});

describe('steadyScrollTop', () => {
  it('follows rows that come and go above the view', () => {
    expect(steadyScrollTop(LINES, NONE, under(16, 5), view(800))).toBe(900);
    expect(steadyScrollTop(LINES, under(16, 5), NONE, view(900))).toBe(800);
    expect(steadyScrollTop(LINES, under(16, 5), under(16, 2), view(900))).toBe(840);
  });

  it('leaves the view alone for rows in it, below it, or with the view at the top', () => {
    expect(steadyScrollTop(LINES, NONE, under(45, 5), view(800))).toBeUndefined();
    expect(steadyScrollTop(LINES, NONE, under(95, 5), view(800))).toBeUndefined();
    expect(steadyScrollTop(LINES, NONE, under(1, 5), view(0))).toBeUndefined();
  });

  it('leaves the view alone when as many rows come as go above it', () => {
    expect(steadyScrollTop(LINES, under(5, 3), under(16, 3), view(800))).toBeUndefined();
  });

  it('does not move twice when the browser already moved a view past the new end', () => {
    // At the very end (1500) with 5 rows above: the browser moved it to 1400, where it belongs.
    expect(steadyScrollTop(LINES, under(16, 5), NONE, view(1400, { maxScrollTop: 1400, lastScrollTop: 1500 }))).toBe(1400);
    // 40 px from the end: the browser moved it to 1400, but the code belongs at 1360.
    expect(steadyScrollTop(LINES, under(16, 5), NONE, view(1400, { maxScrollTop: 1400, lastScrollTop: 1460 }))).toBe(1360);
  });

  it('uses the current scroll, not a late last one, away from the end', () => {
    expect(steadyScrollTop(LINES, NONE, under(16, 5), view(800, { lastScrollTop: 1200 }))).toBe(900);
  });

  it('never scrolls above the top', () => {
    expect(steadyScrollTop(LINES, under(1, 10), NONE, view(220))).toBe(20);
    expect(steadyScrollTop(LINES, under(1, 10), NONE, view(40))).toBe(0);
  });
});
