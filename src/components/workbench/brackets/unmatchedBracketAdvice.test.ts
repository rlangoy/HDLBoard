// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The advice on an extra closing bracket (docs/impl_bracket_matching.md § 4.5),
 * on GHDL's own output: each case is a line `ghdl -a --std=08` (GHDL 5, Windows)
 * reported, with its message and column as measured on 2026-12-11.
 */

import { describe, expect, it } from 'vitest';
import { adviseDiagnostics, type AdvisedDiagnostic } from '../diagnosticAdvice';
import type { LocatedDiagnostic } from '../diagnosticLocation';

interface Capture {
  /** The file, with the reported line as its last line. */
  readonly lines: readonly string[];
  readonly column: number;
  readonly message: string;
}

const STATEMENT = 'missing ";" at end of statement';

function advised({ lines, column, message }: Capture): AdvisedDiagnostic {
  const content = lines.join('\n');
  const diagnostic: LocatedDiagnostic = { fileId: 'f', line: lines.length, column, severity: 'error', message, details: [] };
  return adviseDiagnostics([diagnostic], { files: [{ id: 'f', name: 'tb.vhdl', content }] })[0];
}

const headlineOf = (capture: Capture): string | undefined => advised(capture).advice?.headline;

const EXTRA = 'Unexpected `)`: no `(` is open for it to close. Probably one `)` too many — delete it.';
const UNMATCHED = 'Unexpected `)`: no `(` is open for it to close. Delete it, or add the missing `(` before it.';

describe('an extra closing bracket GHDL calls a missing ";"', () => {
  it('the bug report: a signal assignment', () => {
    expect(headlineOf({ lines: ['       LEDR(0) <= SW(1));'], column: 24, message: STATEMENT })).toBe(EXTRA);
  });

  it('underlines only the extra bracket, not its punctuation run', () => {
    expect(advised({ lines: ['       LEDR(0) <= SW(1));'], column: 24, message: STATEMENT }).advice?.span).toEqual({
      start: 23,
      end: 24,
    });
  });

  it('after an aggregate', () => {
    expect(headlineOf({ lines: ['       LEDR <= (others => SW(1)));'], column: 33, message: STATEMENT })).toBe(EXTRA);
  });

  it('in an assertion', () => {
    expect(headlineOf({ lines: ["       assert (SW(0) = '1')) report \"x\";"], column: 28, message: STATEMENT })).toBe(EXTRA);
  });

  it('in a declaration', () => {
    const capture = {
      lines: ['    signal LEDR : std_logic_vector(9 downto 0));'],
      column: 47,
      message: 'missing ";" at end of object declaration',
    };
    expect(headlineOf(capture)).toBe(EXTRA);
  });

  it('on the target of an assignment', () => {
    const capture = { lines: ['       LEDR(0)) <= SW(1);'], column: 15, message: '"<=" or ":=" expected instead of \')\'' };
    expect(headlineOf(capture)).toBe(EXTRA);
  });

  it('after a tab, where GHDL counts the tab as up to eight columns', () => {
    const capture = { lines: ['\ta <= not(b));'], column: 20, message: "';' expected at end of signal assignment" };
    expect(headlineOf(capture)).toBe(EXTRA);
  });
});

describe('when deleting is not proven', () => {
  it('a closer after a name, where an opener may be missing instead (`(a + b)`)', () => {
    expect(headlineOf({ lines: ['       x <= a + b);'], column: 18, message: STATEMENT })).toBe(UNMATCHED);
  });

  it('a closer ending a statement that began on an earlier line gets the softer advice', () => {
    const capture = { lines: ['        a <= b and (b or', '            b));'], column: 15, message: STATEMENT };
    expect(headlineOf(capture)).toBe(UNMATCHED);
  });
});

describe('no bracket advice', () => {
  it('when GHDL names the bracket it expected', () => {
    const capture = { lines: ['       LEDR(0) <= SW(1]);'], column: 23, message: "')' is expected instead of ']'" };
    expect(headlineOf(capture)).toBeUndefined();
  });

  it('on a closer that has its opener', () => {
    expect(headlineOf({ lines: ['       LEDR(0) <= SW(1) x;'], column: 23, message: STATEMENT })).toBeUndefined();
  });

  it('on a closer in a comment', () => {
    expect(headlineOf({ lines: ['       x <= y -- note)'], column: 22, message: STATEMENT })).toBeUndefined();
  });

  it('for an error that is not a syntax error', () => {
    const capture = { lines: ['       LEDR(0) <= SW(1));'], column: 24, message: 'no declaration for "x"' };
    expect(headlineOf(capture)).toBeUndefined();
  });
});
