// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { entityNameOffer } from './entityNameOffer';
import { inArchitecture, placeIn, statementsAfter } from './place.testSupport';

const offered = (statements: string) => entityNameOffer(placeIn(inArchitecture(statements)));
const labels = (statements: string) => offered(statements)?.options.map(({ label }) => label);

const ALL = ['work.counter', 'work.half_adder'];

describe('the entities after `u1 : entity`', () => {
  test.each(['u1 : entity|', 'u1 : entity |', 'u1: ENTITY w|', 'u1 : entity work.|'])('all but its own from %s', (typed) => {
    expect(labels(typed)).toEqual(ALL);
  });

  test.each(['u1 : entity ha|', 'u1 : entity work.HA|', 'u1 : entity work . ha|'])('by the start of the name from %s', (typed) => {
    expect(labels(typed)).toEqual(['work.half_adder']);
  });

  test.each(['    u1 : entity|', '    u1 : entity |', '    u1 : entity wo|', '    u1 : entity  ha|'])('are written with their library from "%s"', (typed) => {
    const place = placeIn(inArchitecture(typed));
    expect(statementsAfter(place, entityNameOffer(place), typed.includes('ha') ? 0 : 1)).toBe('    u1 : entity work.half_adder|');
  });

  test('also in front of a map already written', () => {
    expect(labels('u1 : entity |\n port map (A => go);')).toEqual(ALL);
  });

  test.each([
    ['of another library', 'u1 : entity ieee.|'],
    ['when the name is there', 'u1 : entity work.half_adder|'],
    ['in a comment', '-- u1 : entity |'],
    ['in a comment after the word', 'u1 : entity -- |'],
    ['in front of code', 'u1 : entity | port map'],
    ['after a name in quotes', 'u1 : entity work."half_adder"|'],
    ['without a label', 'entity |'],
    ['for a component', 'u1 : component |'],
  ])('nothing %s', (_when, statements) => {
    expect(offered(statements)).toBeUndefined();
  });

  test('the one a testbench is named after comes first', () => {
    const entity = (name: string) => `entity ${name} is port (a : in bit); end entity;\n`;
    const place = placeIn('architecture sim of invters_tb is\nbegin\n uut : entity |\nend architecture;', {
      'all.vhd': ['de1_soc', 'inv', 'invters', 'zero'].map(entity).join(''),
    });
    expect(entityNameOffer(place)?.options.map(({ label }) => label)).toEqual(['work.invters', 'work.inv', 'work.de1_soc', 'work.zero']);
  });

  test('nothing outside an architecture', () => {
    expect(entityNameOffer(placeIn('u1 : entity |'))).toBeUndefined();
  });
});
