// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import { markRanges, tokenizeVhdlLine } from '../vhdlHighlight';
import { decorateLine } from './decorateLine';

const LINE = 'q <= cnt + cnt;';
const TOKENS = tokenizeVhdlLine(LINE);

describe('decorateLine', () => {
  it('is markRanges when nothing is hovered', () => {
    const ranges = [{ start: 5, end: 8 }];
    expect(decorateLine(TOKENS, { diagnostics: ranges, occurrences: [] })).toEqual(markRanges(TOKENS, ranges));
  });

  const occurrences = [
    { line: 0, start: 5, end: 8, kind: 'reference' as const },
    { line: 0, start: 11, end: 14, kind: 'declaration' as const },
  ];

  it('keeps the line intact around occurrences', () => {
    const pieces = decorateLine(TOKENS, { diagnostics: [], occurrences });
    expect(pieces.map((p) => p.text).join('')).toBe(LINE);
  });

  it('labels exactly the occurrence characters', () => {
    const pieces = decorateLine(TOKENS, { diagnostics: [], occurrences });
    expect(pieces.filter((p) => p.occurrence).map((p) => [p.text, p.occurrence])).toEqual([
      ['cnt', 'reference'],
      ['cnt', 'declaration'],
    ]);
  });

  it('keeps a diagnostic underline on an occurrence', () => {
    const pieces = decorateLine(TOKENS, {
      diagnostics: [{ start: 5, end: 8 }],
      occurrences: [{ line: 0, start: 5, end: 8, kind: 'reference' }],
    });
    const cnt = pieces.find((p) => p.text === 'cnt');
    expect(cnt).toMatchObject({ marked: true, occurrence: 'reference' });
  });

  it('is markRanges with no search matches either (docs/impl_search.md § 6.5)', () => {
    expect(decorateLine(TOKENS, { diagnostics: [], occurrences: [], find: [] })).toEqual(markRanges(TOKENS, []));
  });

  const find = [{ start: 5, end: 8 }, { start: 11, end: 14 }];
  const withFind = { diagnostics: [], occurrences: [], find, currentFind: { start: 11, end: 14 } };

  it('keeps the line intact around search matches', () => {
    expect(decorateLine(TOKENS, withFind).map((p) => p.text).join('')).toBe(LINE);
  });

  it('labels search matches and the current one', () => {
    const pieces = decorateLine(TOKENS, withFind);
    expect(pieces.filter((p) => p.find).map((p) => [p.text, p.find])).toEqual([
      ['cnt', 'match'],
      ['cnt', 'current'],
    ]);
  });

  it('cuts a search match inside a token', () => {
    const pieces = decorateLine(TOKENS, { diagnostics: [], occurrences: [], find: [{ start: 6, end: 7 }] });
    expect(pieces.filter((p) => p.find).map((p) => p.text)).toEqual(['n']);
  });

  it('labels a search match that is also an occurrence with both (D16)', () => {
    const pieces = decorateLine(TOKENS, {
      diagnostics: [],
      occurrences: [{ line: 0, start: 5, end: 8, kind: 'reference' }],
      find: [{ start: 5, end: 8 }],
    });
    expect(pieces.find((p) => p.text === 'cnt')).toMatchObject({ occurrence: 'reference', find: 'match' });
  });
});

describe('decorateLine with bracket marks', () => {
  const line = 'x <= SW(1));';
  const tokens = tokenizeVhdlLine(line);
  const brackets = [
    { start: 7, end: 8, kind: 'match' as const },
    { start: 8, end: 9, kind: 'region' as const },
    { start: 9, end: 10, kind: 'match' as const },
    { start: 10, end: 11, kind: 'unmatched' as const },
  ];

  function bracketPieces(): string[][] {
    return decorateLine(tokens, { diagnostics: [], occurrences: [], brackets })
      .filter((p) => p.bracket)
      .map((p) => [p.text, p.bracket ?? '']);
  }

  it('cuts each bracket out of its punctuation run', () => {
    expect(bracketPieces()).toEqual([
      ['(', 'match'],
      ['1', 'region'],
      [')', 'match'],
      [')', 'unmatched'],
    ]);
  });

  it('keeps the line intact', () => {
    const pieces = decorateLine(tokens, { diagnostics: [], occurrences: [], brackets });
    expect(pieces.map((p) => p.text).join('')).toBe(line);
  });

  it('gives a character in two ranges the stronger mark', () => {
    const overlapping = [{ start: 5, end: 11, kind: 'region' as const }, { start: 10, end: 11, kind: 'unmatched' as const }];
    const pieces = decorateLine(tokens, { diagnostics: [], occurrences: [], brackets: overlapping });
    expect(pieces.find((p) => p.text === ')' && p.bracket === 'unmatched')).toBeDefined();
  });
});
