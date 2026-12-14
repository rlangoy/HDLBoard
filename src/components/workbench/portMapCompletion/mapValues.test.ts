// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { Direction } from '../codeCompletion/valueForm';
import { caretAfterWriting, neighbourValue } from './mapValues';

/** What is selected after the key, between `[` and `]`; the selection before it is `|` or `<…>`. */
function after(marked: string, direction: Direction): string | undefined {
  const caret = marked.indexOf('|');
  const from = caret < 0 ? marked.indexOf('<') : caret;
  const text = caret < 0 ? marked.replace('<', '').replace('>>', '') : marked.replace('|', '');
  const to = caret < 0 ? marked.indexOf('>>') - 1 : caret;
  const value = neighbourValue(text, { from, to }, direction);
  return value && `${text.slice(0, value.from)}[${text.slice(value.from, value.to)}]${text.slice(value.to)}`;
}

describe('Tab', () => {
  test.each([
    ['u : x port map (a => |, b => );', 'u : x port map (a => , b => []);'],
    ['u : x port map (a => |, b => clk);', 'u : x port map (a => , b => [clk]);'],
    ['u : x port map (a => SW(|0), b => );', 'u : x port map (a => SW(0), b => []);'],
    ["u : x port map (a => f('0')|, b => );", "u : x port map (a => f('0'), b => []);"],
    ['u : x port map (a => <go>>, b => );', 'u : x port map (a => go, b => []);'],
    ['u : x generic map (N => |) port map (a => );', 'u : x generic map (N => ) port map (a => []);'],
    ['u : x generic map (N => |\n port map (a => );', 'u : x generic map (N => \n port map (a => []);'],
    ['u : x port map (a => , b => |\n);\nv <= w;', 'u : x port map (a => , b => \n);[]\nv <= w;'],
    ['u : x port map (a => b and -- note\n c|, d => e);', 'u : x port map (a => b and -- note\n c, d => [e]);'],
    ['u : x port map (a => |, b => c /* d);\ny <= z;', 'u : x port map (a => , b => [c] /* d);\ny <= z;'],
    ['u : x port map (a => |\n b => c\n d => e);', 'u : x port map (a => \n b => [c]\n d => e);'],
    ['u : x port map (a => |, b => /* note */ rst, c => z);', 'u : x port map (a => , b => /* note */ [rst], c => z);'],
    ['u : x port map (a => , b => /* note */ <rst>>, c => z);', 'u : x port map (a => , b => /* note */ rst, c => [z]);'],
    ['u : x port map (a => <clk>>', 'u : x port map (a => clk[]'],
    ['u : x port map (a => <clk>>, b => SW(, c => d);', 'u : x port map (a => clk[], b => SW(, c => d);'],
    ['u : x port map (a => b|)', 'u : x port map (a => b)[]'],
  ])('%s', (code, expected) => {
    expect(after(code, 'next')).toBe(expected);
  });

  test.each([
    ['in front of =>', 'u : x port map (a| => b);'],
    ['between two associations', 'u : x port map (a => b,\n| c => d);'],
    ['on the line of the closing bracket', 'u : x port map (a => b\n  |);'],
    ['in a value with a bracket open', 'u : x port map (a => SW(|, b => c);'],
    ['in front of a value with a bracket open', 'u : x port map (z => |, a => SW(, b => c);'],
    ['in front of a value without its comma', 'u : x port map (a => |, b => c d => e);'],
    ['in front of a bracket that may hold the next association', 'u : x port map (a => |, b => (x and y, c => z);'],
    ['in front of a value that runs into the next instance', 'u : x port map (a => |, b => y u2 : x port map (c => z);'],
    ['in front of a square bracket left open', 'u : x port map (a => |, b => SW[0, c => z);'],
    ['in front of a string without its end', 'u : x port map (a => |, b => "10, c => d);'],
    ['in front of a value of several lines', 'u : x port map (a => |, b => c\n and d);'],
    ['in front of a value with a comment in it', 'u : x port map (a => |, b => c -- note\n and d);'],
    ['in a comment inside a value', 'u : x port map (a => b and -- note|\n c, d => e);'],
    ['in a comment after a value', 'u : x port map (a => b -- note|\n);'],
    ['outside a map', 'y <= f(a => |b);'],
    ['with several lines selected', 'u : x port map (a => <b,\n c =>> d);'],
    ['in the last value of a map that is not closed', 'u : x port map (a => b|'],
  ])('is an ordinary Tab %s', (_where, code) => {
    expect(after(code, 'next')).toBeUndefined();
  });
});

describe('Shift+Tab', () => {
  test('goes back', () => {
    expect(after('u : x port map (a => clk, b => |);', 'previous')).toBe('u : x port map (a => [clk], b => );');
  });

  test('goes back from an aggregate in a map that is not closed', () => {
    expect(after("u : x port map (a => clk, b => (others => '0')|", 'previous')).toBe("u : x port map (a => [clk], b => (others => '0')");
  });

  test('stays in the first value', () => {
    expect(after('u : x port map (a => |, b => c);', 'previous')).toBe('u : x port map (a => [], b => c);');
  });
});

describe('after writing', () => {
  const caretAt = (marked: string) => {
    const text = marked.replace('|', '');
    const caret = caretAfterWriting(text, marked.indexOf('|'));
    return `${text.slice(0, caret)}|${text.slice(caret)}`;
  };

  test('the next empty value', () => {
    expect(caretAt('u : x port map (a => b|, c => d, e => );')).toBe('u : x port map (a => b, c => d, e => |);');
  });

  test('past the instance when none is left', () => {
    expect(caretAt('u : x port map (a => , c => d|);')).toBe('u : x port map (a => , c => d);|');
  });
});
