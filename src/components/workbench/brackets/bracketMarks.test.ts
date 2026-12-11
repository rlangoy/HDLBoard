// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import { tokenizeSource } from '../highlight';
import { bracketLanguageOf } from './bracketLanguage';
import { pairBrackets } from './bracketPairs';
import { alwaysShownMarks, caretMarks, mergeMarks, type BracketMarksByLine } from './bracketMarks';
import { shownBrackets } from './shownBrackets';

const LINES = ['u : entity work.x port map (', '', '    a => b', ');', 'y <= z);'];
const MAP = pairBrackets(tokenizeSource('vhdl', LINES), bracketLanguageOf('vhdl'));

function marksAt(line: number, offset: number): BracketMarksByLine {
  return caretMarks(shownBrackets(MAP, { line, offset }), LINES);
}

/** A line's marks as `kind start-end`. */
function describeLine(marks: BracketMarksByLine, line: number): string[] {
  return (marks.get(line) ?? []).map((range) => `${range.kind} ${range.start}-${range.end}`);
}

describe('alwaysShownMarks', () => {
  it('marks a closer with nothing to close', () => {
    expect(describeLine(alwaysShownMarks(MAP), 4)).toEqual(['unmatched 6-7']);
  });

  it('marks nothing on a line whose brackets pair', () => {
    expect(alwaysShownMarks(MAP).has(0)).toBe(false);
  });
});

describe('caretMarks', () => {
  it('boxes the opener of a matched pair', () => {
    expect(describeLine(marksAt(0, 28), 0)).toEqual(['match 27-28']);
  });

  it('boxes the closer on its own line', () => {
    expect(describeLine(marksAt(0, 28), 3)).toEqual(['match 0-1']);
  });

  it('shades the code between the brackets on a line in between', () => {
    expect(describeLine(marksAt(0, 28), 2)).toEqual(['region 0-10']);
  });

  it('shades nothing on a blank line', () => {
    expect(marksAt(0, 28).has(1)).toBe(false);
  });

  it('boxes an enclosing pair without shading', () => {
    expect(describeLine(marksAt(2, 6), 2)).toEqual([]);
  });

  it('marks nothing without a caret', () => {
    expect(caretMarks(undefined, LINES).size).toBe(0);
  });
});

describe('caretMarks on an unmatched bracket', () => {
  const open = pairBrackets(tokenizeSource('vhdl', ['x <= f(a']), bracketLanguageOf('vhdl'));

  it('marks an opener still waiting for its closer as unclosed, not as a mistake', () => {
    expect(describeLine(caretMarks(shownBrackets(open, { line: 0, offset: 7 }), ['x <= f(a']), 0)).toEqual(['unclosed 6-7']);
  });

  it('marks a closer with nothing to close as unmatched', () => {
    expect(describeLine(marksAt(4, 7), 4)).toEqual(['unmatched 6-7']);
  });
});

describe('mergeMarks', () => {
  const always = alwaysShownMarks(MAP);

  it('keeps the always-shown array of a line the caret does not touch', () => {
    expect(mergeMarks(always, marksAt(0, 28)).get(4)).toBe(always.get(4));
  });

  it('is the always-shown marks when the caret adds none', () => {
    expect(mergeMarks(always, caretMarks(undefined, LINES))).toBe(always);
  });

  it('adds the caret marks to a line that has both', () => {
    expect(describeLine(mergeMarks(always, marksAt(4, 7)), 4)).toEqual(['unmatched 6-7', 'unmatched 6-7']);
  });
});
