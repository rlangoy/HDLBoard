// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { lineAfterEdit, lineAfterEdits, lineEdit, nearestLineAfterEdits } from './diagnosticEdits';

const TEXT = 'a\nb\nc\nd';

describe('lineEdit', () => {
  test('typing on a line replaces that line only', () => {
    expect(lineEdit(TEXT, 'a\nbx\nc\nd')).toEqual({ first: 2, last: 2, shift: 0 });
  });

  test('a line added replaces none and moves those below', () => {
    expect(lineEdit(TEXT, 'a\nnew\nb\nc\nd')).toEqual({ first: 2, last: 1, shift: 1 });
  });

  test('two lines joined replace both', () => {
    expect(lineEdit(TEXT, 'a\nbc\nd')).toEqual({ first: 2, last: 3, shift: -1 });
  });

  test('one of two equal lines removed: both count as edited, as either may be the one', () => {
    expect(lineEdit('a\nb\nb\nc', 'a\nb\nc')).toEqual({ first: 2, last: 3, shift: -1 });
  });

  test('a line added next to an equal one: that one counts as edited', () => {
    expect(lineEdit('a\nb\nc', 'a\nb\nb\nc')).toEqual({ first: 2, last: 2, shift: 1 });
  });
});

describe('lineAfterEdit', () => {
  const added = { first: 2, last: 1, shift: 1 };

  test('a line above the edit stays', () => {
    expect(lineAfterEdit(1, added)).toBe(1);
  });

  test('a line below the edit moves', () => {
    expect(lineAfterEdit(2, added)).toBe(3);
  });

  test('an edited line has no place', () => {
    expect(lineAfterEdit(2, { first: 2, last: 2, shift: 0 })).toBeUndefined();
  });
});

describe('lineAfterEdits', () => {
  test('moves through every edit in turn', () => {
    expect(lineAfterEdits(3, [lineEdit(TEXT, `x\n${TEXT}`), lineEdit(`x\n${TEXT}`, `x\ny\n${TEXT}`)])).toBe(5);
  });

  test('stays without a place once an edit replaced it', () => {
    expect(lineAfterEdits(2, [lineEdit(TEXT, 'a\nB\nc\nd'), lineEdit('a\nB\nc\nd', TEXT)])).toBeUndefined();
  });
});

describe('nearestLineAfterEdits', () => {
  test('an edited line is where its edit began, after the lines added above it', () => {
    const above = lineEdit(TEXT, `x\n${TEXT}`);
    const onIt = lineEdit(`x\n${TEXT}`, 'x\na\nB\nB2\nc\nd');
    expect(nearestLineAfterEdits(2, [above, onIt])).toBe(3);
  });
});
