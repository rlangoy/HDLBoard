// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import { tokenizeSource } from '../highlight';
import { bracketLanguageOf } from './bracketLanguage';
import { pairBrackets } from './bracketPairs';
import { partnerOf, shownBrackets, type ShownBrackets } from './shownBrackets';

const LINE = 'x <= f(a, g(b)));';
const MAP = pairBrackets(tokenizeSource('vhdl', [LINE]), bracketLanguageOf('vhdl'));

function shownAt(offset: number): ShownBrackets | undefined {
  return shownBrackets(MAP, { line: 0, offset });
}

/** What a caret before `offset` shows, as `kind open-close` or `kind at`. */
function describeAt(offset: number): string | undefined {
  const shown = shownAt(offset);
  if (shown === undefined) return undefined;
  if (shown.kind === 'unmatched') return `unmatched ${shown.bracket.offset}`;
  return `${shown.kind} ${shown.pair.open.offset}-${shown.pair.close.offset}`;
}

describe('shownBrackets', () => {
  it('matches the bracket just after the caret', () => {
    expect(describeAt(6)).toBe('matched 6-14');
  });

  it('matches the bracket just before the caret', () => {
    expect(describeAt(7)).toBe('matched 6-14');
  });

  it('prefers the bracket before the caret to the one after it', () => {
    expect(describeAt(14)).toBe('matched 11-13');
  });

  it('shows the enclosing pair next to no bracket', () => {
    expect(describeAt(8)).toBe('enclosing 6-14');
  });

  it('shows the innermost enclosing pair', () => {
    expect(describeAt(12)).toBe('matched 11-13');
  });

  it('shows the extra closer as unmatched', () => {
    expect(describeAt(16)).toBe('unmatched 15');
  });

  it('shows nothing outside every pair', () => {
    expect(describeAt(1)).toBeUndefined();
  });
});

describe('partnerOf', () => {
  it('is the closer when the caret touches the opener', () => {
    expect(partnerOf(shownAt(6))?.offset).toBe(14);
  });

  it('is the opener when the caret touches the closer', () => {
    expect(partnerOf(shownAt(15))?.offset).toBe(6);
  });

  it('is none for an enclosing pair', () => {
    expect(partnerOf(shownAt(8))).toBeUndefined();
  });
});
