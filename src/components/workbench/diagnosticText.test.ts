// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { LineDiagnostic, LineMessage } from './diagnosticStore';
import {
  adviceText,
  CLEAR_HINT,
  describeHint,
  describeLine,
  hintNote,
  INLINE_MESSAGE_MAX_CHARS,
  inlineText,
  problemCountText,
  quickFixTitle,
  summarize,
} from './diagnosticText';

function message(text: string, severity: LineMessage['severity'] = 'error', details: string[] = []): LineMessage {
  return { severity, message: text, details };
}

function lineOf(...messages: LineMessage[]): LineDiagnostic {
  return { line: 13, severity: messages.some((m) => m.severity === 'error') ? 'error' : 'warning', messages };
}

describe('inlineText', () => {
  test('S-11: three messages show the first and how many more', () => {
    expect(inlineText(lineOf(message('a'), message('b'), message('c')))).toBe('a (+2 more)');
  });

  test('S-12: a 200-character message is cut to 120 characters ending in …', () => {
    const shown = inlineText(lineOf(message('x'.repeat(200))));
    expect([shown.length, shown.endsWith('…')]).toEqual([INLINE_MESSAGE_MAX_CHARS, true]);
  });

  test('S-22: an error that arrived after a warning is shown first', () => {
    expect(inlineText(lineOf(message('warn', 'warning'), message('err', 'error')))).toBe('err (+1 more)');
  });
});

describe('describeLine', () => {
  test('S-13: a detail follows its message, indented', () => {
    expect(describeLine(lineOf(message('bad', 'error', ['see here'])))).toBe('error: bad\n  see here');
  });

  test('S-23: errors first, each group in arrival order', () => {
    const line = lineOf(message('w', 'warning'), message('e1'), message('e2'));
    expect(describeLine(line)).toBe('error: e1\nerror: e2\nwarning: w');
  });
});

describe('summarize', () => {
  test('S-14: nothing marked gives an empty string', () => {
    expect(summarize('a.v', [])).toBe('');
  });

  test('S-15: one error is singular', () => {
    expect(summarize('a.v', [lineOf(message('bad'))])).toContain('1 error.');
  });

  test('S-24: ends with the clear hint', () => {
    expect(summarize('a.v', [lineOf(message('bad'))]).endsWith(CLEAR_HINT)).toBe(true);
  });

  test('names the file, the totals and the first line', () => {
    const lines = [lineOf(message('bad'), message('w', 'warning'))];
    expect(summarize('a.v', lines)).toBe(`a.v: 1 error, 1 warning. First on line 13: bad. ${CLEAR_HINT}`);
  });
});

// ---- advice (docs/editor_diagnostics_improvement_plan.md § 4.9)

const GHDL_WORDS = 'missing ";" at end of object declaration';
const HEADLINE = '`rttange` is not a VHDL keyword — did you mean `range`?';

function advised(text: string, advice: LineMessage['advice']): LineMessage {
  return { ...message(text), advice };
}

describe('advice wording', () => {
  test('the headline is the inline text', () => {
    expect(inlineText(lineOf(advised(GHDL_WORDS, { headline: HEADLINE })))).toBe(HEADLINE);
  });

  test('an underline alone keeps the compiler’s text inline', () => {
    expect(inlineText(lineOf(advised(GHDL_WORDS, { span: { start: 0, end: 1 } })))).toBe(GHDL_WORDS);
  });

  test('the tooltip: headline, a blank line, then the compiler’s own words', () => {
    const line = lineOf(advised(GHDL_WORDS, { headline: HEADLINE }));
    expect(describeLine(line)).toBe(`error: ${HEADLINE}\n\nGHDL: ${GHDL_WORDS}`);
  });

  test('the compiler’s details stay under its words', () => {
    const line = lineOf({ ...advised("'then' is expected here", { headline: 'h' }), details: ["(found: 'if')"] });
    expect(describeLine(line)).toBe("error: h\n\nGHDL: 'then' is expected here\n  (found: 'if')");
  });

  test('a line of only muted follow-ons has no inline text', () => {
    expect(inlineText(lineOf(advised('x', { headline: 'f', followOnOf: 3 })))).toBe('');
  });

  test('muted follow-ons are not counted in "(+N more)"', () => {
    const line = lineOf(advised('first', { headline: 'h' }), advised('late', { headline: 'f', followOnOf: 13 }));
    expect(inlineText(line)).toBe('h');
  });

  test('the summary reads the headline, without doubling its question mark', () => {
    const summary = summarize('blinkTest.vhdl', [lineOf(advised(GHDL_WORDS, { headline: HEADLINE }))]);
    expect(summary).toBe(`blinkTest.vhdl: 1 error. First on line 13: ${HEADLINE} ${CLEAR_HINT}`);
  });

  test('the hint tooltip names the line that points here', () => {
    const from = lineOf(advised("'then' is expected here", { headline: 'Probably a missing `then` at the end of line 12.' }));
    expect(describeHint(from, 12)).toBe('Line 13: Probably a missing `then` at the end of line 12.');
  });

  test('a note for the line it points at comes first, and only on that line', () => {
    const headline = 'An architecture cannot be placed inside another architecture.';
    const from = lineOf(advised('unexpected token', { headline, relatedLine: 4, relatedNote: 'You are already inside this architecture.' }));
    expect(hintNote(from, 4)).toBe('You are already inside this architecture.');
    expect(hintNote(from, 5)).toBeUndefined();
    expect(describeHint(from, 4)).toBe(`You are already inside this architecture.\n\nLine 13: ${headline}`);
  });

  test.each([
    ['endif', 'end if', '`endif` (line 46) must be two words in VHDL: `end if`.'],
    ['elseif', 'elsif', '`elseif` (line 46) is written `elsif` in VHDL.'],
  ])('joined keyword %s', (word, wanted, text) => {
    expect(adviceText.joinedKeyword(word, 46, wanted)).toBe(text);
  });
});

describe('advice wording, several messages', () => {
  test('a blank line separates the messages of a line with advice', () => {
    const line = lineOf(advised('first', { headline: 'h' }), advised('late', { headline: 'f', followOnOf: 13 }));
    expect(describeLine(line)).toBe('error: h\n\nGHDL: first\n\nerror: f\n\nGHDL: late');
  });
});

describe('problemCountText', () => {
  test('names both counts', () => {
    expect(problemCountText({ errors: 2, warnings: 1 })).toBe('2 errors, 1 warning');
  });

  test('leaves out a count of zero', () => {
    expect(problemCountText({ errors: 0, warnings: 3 })).toBe('3 warnings');
  });

  test('is empty with no problems', () => {
    expect(problemCountText({ errors: 0, warnings: 0 })).toBe('');
  });
});

describe('quickFixTitle', () => {
  test('a use clause is named in full', () => {
    expect(quickFixTitle({ kind: 'addUseClause', pkg: { library: 'ieee', name: 'numeric_std' } })).toBe('Add `use ieee.numeric_std.all;`');
  });

  test('the missing begin', () => {
    expect(quickFixTitle({ kind: 'insertBegin' })).toBe('Insert `begin`');
  });

  test('the misspelled begin', () => {
    expect(quickFixTitle({ kind: 'replaceWithBegin' })).toBe('Replace with `begin`');
  });

  test('the entity an architecture meant', () => {
    expect(quickFixTitle({ kind: 'replaceEntityName', written: 'de1_soc_top', entity: 'DE1_SoC' })).toBe('Replace with `DE1_SoC`');
  });

  test('names the conversion the value is replaced with', () => {
    const fix = { kind: 'convertValue', written: 'sw', start: 12, conversion: 'to_bitvector(sw)' } as const;
    expect(quickFixTitle(fix)).toBe('Replace with `to_bitvector(sw)`');
  });
});
