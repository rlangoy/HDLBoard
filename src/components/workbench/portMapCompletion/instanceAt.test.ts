// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { sourceText } from '../testbenchTemplate/sourceText';
import { instanceAt } from './instanceAt';

const at = (marked: string) => {
  const text = marked.replace('|', '');
  return { text, instance: instanceAt(sourceText('vhdl', text), marked.indexOf('|')) };
};
const unit = (marked: string) => at(marked).instance?.unit;
const component = (name: string) => ({ kind: 'component', library: undefined, name });
const entity = (name: string) => ({ kind: 'entity', library: 'work', name });
const associations = (marked: string) => {
  const { instance } = at(marked);
  return instance?.maps.flatMap((map) => map.list?.associations ?? []) ?? [];
};
const written = (marked: string) => {
  const { text } = at(marked);
  return associations(marked).map(({ value }) => value && text.slice(value.written.from, value.written.to));
};

describe('the unit', () => {
  test.each([
    ['u1 : half_adder port map|', component('half_adder')],
    ['u1 : component half_adder port map|', component('half_adder')],
    ['u1 : entity work.half_adder port map|', entity('half_adder')],
    ['u1: ENTITY work.half_adder(rtl)\n  PORT MAP (|', entity('half_adder')],
    ['begin\n u0 : a port map (x => y);\n u1 : b port map (|', component('b')],
    ['g : for i in 0 to 3 generate\n u1 : b port map (|', component('b')],
  ])('%s', (code, expected) => {
    expect(unit(code)).toEqual(expected);
  });

  test.each([
    'u1 : half_adder |',
    'port map|',
    'u1 : half_adder port map (a => b);|',
    '-- u1 : half_adder port map|',
    'for all : x use entity work.y port map|',
  ])('nothing at %s', (code) => {
    expect(unit(code)).toBeUndefined();
  });

  test('the unfinished one the caret is in, not the one before it', () => {
    expect(unit('u1 : a port map (\nu2 : b port map (|')?.name).toBe('b');
  });

  test('the unfinished one the caret is in, not the one after it', () => {
    expect(unit('u1 : a port map (|\nu2 : b port map (x => y);')?.name).toBe('a');
  });
});

describe('the associations', () => {
  test('brackets, commas and arrows inside a value belong to it', () => {
    expect(written("u : x port map (|a => f(b, c), d => (others => '0'));")).toEqual(['f(b, c)', "(others => '0')"]);
  });

  test('comments hold no structure', () => {
    expect(written('u : x port map (|a => b, -- ), c => d;\n e => g);')).toEqual(['b', 'g']);
  });

  test('a literal is a value, though blanked code has spaces there', () => {
    expect(associations(`u : x port map (|a => '0', b => "10", c => );`).map(({ value }) => value?.isEmpty)).toEqual([false, false, true]);
  });

  test('a string with a bracket in it', () => {
    expect(written('u : x port map (|a => ")", b => c);')).toEqual(['")"', 'c']);
  });

  test('an unclosed map ends before the next instance', () => {
    expect(written('u1 : a port map (|\n  x => y,\n  z =>\n u2 : b port map (p => q);')).toEqual(['y', '']);
  });

  test('an association on the next line ends a value without its comma', () => {
    const values = associations('u : x port map (a => |\n b(0) => c -- note\n d => e and\n f, g => h);').map(({ formal, value }) => [formal, value?.text, value?.lacksComma]);
    expect(values).toEqual([['a', '', true], ['b(0)', 'c', true], ['d', 'e and\n f', false], ['g', 'h', false]]);
  });

  test.each([
    ['a bracket is open', 'a => SW(|, b => c', false],
    ['an index is open', 'a => SW(0|, b => c', false],
    ['the comma is missing', 'a => c| b => d', false],
    ['the comma after a comparison is missing', "a => (c) = '1'| b => d", false],
    ['it is a comparison', "a => (c) = '1'|, b => d", true],
    ['a string is open', 'a => "10|, b => c', false],
    ['it is a string', 'a => "10"|, b => c', true],
    ['it is an aggregate', "a => (others => '0')|, b => c", true],
  ])('a value is finished, when %s: %s', (_what, inside, isFinished) => {
    expect(associations(`u : x port map (${inside});`)[0].value?.isFinished).toBe(isFinished);
  });

  test('a comparison is no arrow', () => {
    expect(associations('u : x port map (|a >= b);')[0].value).toBeUndefined();
  });
});
