// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import { tokenizeSource } from '../highlight';
import type { Language } from '../fileKinds';
import { bracketLanguageOf } from './bracketLanguage';
import { pairBrackets, type BracketMap } from './bracketPairs';

function mapOf(source: string, language: Language = 'vhdl'): BracketMap {
  return pairBrackets(tokenizeSource(language, source.split('\n')), bracketLanguageOf(language));
}

/** The partner of the bracket on `offset` of `line`, as `line:offset`. */
function partnerOf(map: BracketMap, line: number, offset: number): string | undefined {
  const pair = map.pairAt({ line, offset });
  const other = pair && (pair.open.line === line && pair.open.offset === offset ? pair.close : pair.open);
  return other && `${other.line}:${other.offset}`;
}

function unmatchedOf(map: BracketMap): string[] {
  return map.unmatched.map((bracket) => `${bracket.char}${bracket.line}:${bracket.offset}`);
}

describe('pairBrackets', () => {
  it('pairs the brackets of one line', () => {
    expect(partnerOf(mapOf('LEDR(0) <= SW(1);'), 0, 4)).toBe('0:6');
  });

  it('pairs the outer brackets around nested ones', () => {
    expect(partnerOf(mapOf('x <= (others => SW(1));'), 0, 5)).toBe('0:21');
  });

  it('pairs a closer inside a run of punctuation', () => {
    expect(partnerOf(mapOf('x <= f(g(1));'), 0, 6)).toBe('0:11');
  });

  it('pairs across lines', () => {
    expect(partnerOf(mapOf('port map (\n  a => b\n);'), 0, 9)).toBe('2:0');
  });

  it('marks the extra closing bracket of the bug report', () => {
    expect(unmatchedOf(mapOf('       LEDR(0) <= SW(1));'))).toEqual([')0:23']);
  });

  it('marks an opening bracket never closed', () => {
    expect(unmatchedOf(mapOf('x <= (a;'))).toEqual(['(0:5']);
  });

  it('ignores a bracket in a comment', () => {
    expect(unmatchedOf(mapOf('x <= a; -- (see note'))).toEqual([]);
  });

  it('ignores a bracket in a string', () => {
    expect(unmatchedOf(mapOf('report "a (b";'))).toEqual([]);
  });

  it('ignores a VHDL character literal', () => {
    expect(unmatchedOf(mapOf("c <= '(';"))).toEqual([]);
  });

  it('a keyword in an extended identifier is no barrier', () => {
    expect(unmatchedOf(mapOf('x <= f(\\end\\);'))).toEqual([]);
  });

  it('ignores a bracket in a string right after a bracket', () => {
    expect(unmatchedOf(mapOf('x <= f("(");'))).toEqual([]);
  });

  it('a keyword in a string right after a bracket is no barrier', () => {
    expect(unmatchedOf(mapOf('report("end");'))).toEqual([]);
  });

  it('reads the code between two strings', () => {
    expect(unmatchedOf(mapOf('report("value: " & integer\'image(x) & " done");'))).toEqual([]);
  });

  it('a bracket in a string still being typed is not code', () => {
    expect(unmatchedOf(mapOf('report("hello )'))).toEqual(['(0:6']);
  });

  it('a "--" inside a string starts no comment', () => {
    expect(unmatchedOf(mapOf('report("error -- retry");'))).toEqual([]);
  });

  it('a comment right after punctuation ends the code of its line', () => {
    expect(unmatchedOf(mapOf('LEDR <= SW;-- end (todo'))).toEqual([]);
  });

  it('counts offsets in UTF-16 units, as the textarea does', () => {
    expect(mapOf('x <= ("\u{1F60A}");').pairAt({ line: 0, offset: 5 })?.close.offset).toBe(10);
  });

  it('ignores a bracket in a Verilog escaped name', () => {
    expect(unmatchedOf(mapOf('assign \\a(b = c;', 'verilog'))).toEqual([]);
  });

  it('ignores a bracket in an extended identifier', () => {
    expect(unmatchedOf(mapOf('x <= \\a(b\\;'))).toEqual([]);
  });

  it('pairs the brackets of a qualified expression', () => {
    expect(partnerOf(mapOf("x <= std_logic'('1');"), 0, 15)).toBe('0:19');
  });

  it('leaves the opener open when a closer of another kind comes', () => {
    expect(unmatchedOf(mapOf('x <= (a];'))).toEqual(['(0:5', ']0:7']);
  });

  it('closes past an unclosed inner opener of another kind', () => {
    expect(partnerOf(mapOf('x = (a[1);', 'verilog'), 0, 4)).toBe('0:8');
  });

  it('a barrier word leaves the open bracket unclosed at its own statement', () => {
    expect(unmatchedOf(mapOf('x <= (a;\nbegin\ny <= (b);'))).toEqual(['(0:5']);
  });

  it('a barrier word is found in any case in VHDL', () => {
    expect(unmatchedOf(mapOf('x <= (a;\nBEGIN\n);'))).toEqual(['(0:5', ')2:0']);
  });

  it('Verilog words are case-sensitive', () => {
    expect(unmatchedOf(mapOf('x = (a,\nBEGIN);', 'verilog'))).toEqual([]);
  });

  it('pairs Verilog braces', () => {
    expect(partnerOf(mapOf('assign y = {a, b[3:0]};', 'verilog'), 0, 11)).toBe('0:21');
  });

  it('ignores a bracket in a Verilog block comment', () => {
    expect(unmatchedOf(mapOf('/* ( */ x = 1;', 'verilog'))).toEqual([]);
  });
});

describe('BracketMap.enclosing', () => {
  const map = mapOf('x <= f(a, g(b));');

  it('is the innermost pair around the caret', () => {
    expect(map.enclosing({ line: 0, offset: 12 })?.open.offset).toBe(11);
  });

  it('is the outer pair between the inner pairs', () => {
    expect(map.enclosing({ line: 0, offset: 9 })?.open.offset).toBe(6);
  });

  it('is none outside every pair', () => {
    expect(map.enclosing({ line: 0, offset: 2 })).toBeUndefined();
  });

  it('includes a caret just before the closer', () => {
    expect(map.enclosing({ line: 0, offset: 13 })?.open.offset).toBe(11);
  });

  it('excludes a caret just before the opener', () => {
    expect(map.enclosing({ line: 0, offset: 11 })?.open.offset).toBe(6);
  });
});
