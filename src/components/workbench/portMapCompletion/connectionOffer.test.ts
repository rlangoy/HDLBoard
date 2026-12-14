// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { connectionOffer } from './connectionOffer';
import { HALF_ADDER, inArchitecture, placeIn, statementsAfter } from './place.testSupport';

const offerAt = (statements: string, declarations?: string) => connectionOffer(placeIn(inArchitecture(statements, declarations)));
const choices = (statements: string, declarations?: string) => offerAt(statements, declarations)?.options.map(({ label }) => label);
const counter = (association: string) => `u1 : entity work.counter port map (${association});`;
const halfAdder = (association: string) => `u1 : entity work.half_adder port map (${association});`;

const SW_BITS = Array.from({ length: 10 }, (_, bit) => `SW(${bit})`);

describe('what can be connected', () => {
  test('to a one-bit input: names, bits of vectors, then 0 and 1', () => {
    expect(choices(counter('clk => |'))).toEqual(['clk', ...SW_BITS, "'0'", "'1'"]);
  });

  test('to an output: never an input of the design', () => {
    expect(choices(halfAdder('Sum => |'))).toEqual(['done', 'open']);
  });

  test('to a 4-bit input: groups of four bits of a longer vector', () => {
    expect(choices(counter('nibble => |'))).toEqual(['SW(3 downto 0)', 'SW(7 downto 4)']);
  });

  const withWidth = (genericMap: string) => choices(`u1 : entity work.counter ${genericMap} port map (q => |);`);

  test.each(['WIDTH => 5, STEP => 1', '5, 1', '5, STEP => 1'])('to a vector as long as a generic says: (%s)', (generics) => {
    expect(withWidth(`generic map (${generics})`)).toEqual(['LEDR(4 downto 0)', 'LEDR(9 downto 5)', 'open']);
  });

  test.each(['', 'generic map (STEP => 1)', 'generic map (WIDTH => open)'])('or its default with "%s"', (genericMap) => {
    expect(withWidth(genericMap)).toEqual(['LEDR(7 downto 0)', 'open']);
  });

  test.each(['generic map (WIDTH => N)', 'generic map (WIDTH => )', 'generic map (N, 1)'])('or every vector of the type with "%s"', (genericMap) => {
    expect(withWidth(genericMap)).toEqual(['LEDR', 'open']);
  });

  test('to a generic as long as another generic says', () => {
    const project = { 'reg.vhd': 'entity reg is generic (WIDTH : positive := 8; INIT : bit_vector(WIDTH - 1 downto 0)); end entity;' };
    const constants = 'constant LONG : bit_vector(7 downto 0) := x"00"; constant SHORT : bit_vector(3 downto 0) := x"0";';
    const place = placeIn(inArchitecture('u1 : entity work.reg generic map (WIDTH => 4, INIT => |);', constants), project);
    expect(connectionOffer(place)?.options[0].label).toBe('SHORT');
  });

  test('no bit of a vector that has none', () => {
    expect(choices(halfAdder('A => |'), 'signal empty : bit_vector(0 downto 1);')).toEqual(['go', "'0'", "'1'"]);
  });

  test('to an output of no fixed length: not open', () => {
    expect(choices(counter('any => |'))).toEqual(['LEDR']);
  });

  test('to an input with a default: open', () => {
    expect(choices(counter('en => |'))?.slice(-1)).toEqual(['open']);
  });

  test('the bits of a vector that counts up, in its own direction', () => {
    expect(choices(counter('nibble => |'), 'signal up : std_logic_vector(1 to 8);')).toContain('up(5 to 8)');
  });

  test('signals of the architecture', () => {
    expect(choices(halfAdder('A => |'), 'signal carry : bit; signal wide : integer;')).toEqual(['carry', 'go', "'0'", "'1'"]);
  });

  test('a type of its own, by name', () => {
    const project = { 'fsm.vhd': 'entity fsm is port (s : in state_t); end entity;' };
    const place = placeIn(inArchitecture('u1 : entity work.fsm port map (s => |);', 'signal now : state_t; signal other : mode_t;'), project);
    expect(connectionOffer(place)?.options.map(({ label }) => label)).toEqual(['now']);
  });

  test('the name of the port itself first', () => {
    expect(choices(halfAdder('A => |'), 'signal b : bit; signal a : bit;')?.[0]).toBe('a');
  });

  test('constants and the default to a generic', () => {
    const offer = offerAt('u1 : entity work.counter generic map (WIDTH => |) port map (clk => clk);', 'constant N : integer := 4; signal n2 : integer;');
    expect(offer?.options.map(({ label, detail }) => [label, detail])).toEqual([
      ['N', 'constant, integer'],
      ['open', 'use the default: 8'],
    ]);
  });
});

test('a generic map without its bracket ends at the port map', () => {
  expect(choices('u1 : entity work.counter generic map (WIDTH => |\n port map (clk => clk);')).toEqual(['open']);
});

describe('what is visible', () => {
  test('nothing of another architecture in the file', () => {
    const other = '\narchitecture other of top is\n signal hidden : bit;\nbegin\nend architecture;\n';
    const place = placeIn(other + inArchitecture(halfAdder('A => |'), 'signal shown : bit;'));
    expect(connectionOffer(place)?.options.map(({ label }) => label)).toEqual(['shown', 'go', "'0'", "'1'"]);
  });

  test('not the ports of a component declared in the architecture', () => {
    const component = 'component half_adder port (A, B : in bit; Sum, Cout : out bit); end component;';
    expect(choices('u1 : half_adder port map (A => |);', component)).toEqual(['go', "'0'", "'1'"]);
  });

  test.each(['-- signal carry : bit;', '/* signal carry : bit; */', '/*\nsignal carry : bit;\n*/'])('no signal in a comment: %j', (comment) => {
    expect(choices(halfAdder('A => |'), comment)).toEqual(['go', "'0'", "'1'"]);
  });

  test('a signal hides a port by its name', () => {
    expect(choices(halfAdder('A => |'), 'signal go : integer;')).toEqual(["'0'", "'1'"]);
  });

  test('the ports of an entity in another file', () => {
    const project = { 'half_adder.vhd': HALF_ADDER, 'top_entity.vhd': 'entity top is port (key : in bit); end entity;' };
    const place = placeIn('architecture rtl of top is\nbegin\n u1 : entity work.half_adder port map (A => |);\nend architecture;', project);
    expect(connectionOffer(place)?.options[0].label).toBe('key');
  });
});

describe('while typing', () => {
  test('only what starts as typed, in any case', () => {
    expect(choices(counter('clk => sw|'))).toEqual(SW_BITS);
  });

  test.each([
    ['one typed in full', counter('clk => clk|')],
    ['a name that starts nothing', counter('clk => xyz|')],
    ['an expression', counter('clk => not c|')],
    ['a space after the name', counter('clk => c |')],
    ['the caret in front of the rest of a name', counter('clk => c|lk')],
    ['an open bracket', counter('clk => SW(|')],
    ['a comment', counter('clk => -- c|\n')],
    ['a formal that is no port', counter('nothing => |')],
  ])('nothing for %s', (_what, statements) => {
    expect(offerAt(statements)).toBeUndefined();
  });

  test('nothing when two files disagree about the unit', () => {
    const project = { 'a.vhd': HALF_ADDER, 'b.vhd': HALF_ADDER.replace('A,B ', 'A,C ') };
    expect(connectionOffer(placeIn(inArchitecture(halfAdder('A => |')), project))).toBeUndefined();
  });
});

describe('the popup', () => {
  test('says what the port is', () => {
    expect(offerAt(halfAdder('A => |'))?.title).toBe('`A : in bit`');
  });

  test('says it as declared, also when a generic sets its length', () => {
    expect(offerAt(counter('q => |'))?.title).toBe('`q : out std_logic_vector(WIDTH - 1 downto 0)`');
  });

  test('explains when nothing fits', () => {
    const project = { 'fsm.vhd': 'entity fsm is port (s : in state_t); end entity;' };
    const offer = connectionOffer(placeIn(inArchitecture('u1 : entity work.fsm port map (s => |);'), project));
    expect(offer?.note).toBe('Nothing here fits s. Type a value, or declare a signal of type `state_t` first.');
  });

  test('a generic needs a constant, not a signal', () => {
    const offer = offerAt('u1 : entity work.counter generic map (STEP => |);');
    expect(offer?.note).toContain('declare a constant of type `integer`');
    expect(offer?.keys).toBe('Tab: next');
  });

  test('promises Tab only where it goes somewhere', () => {
    expect(offerAt(halfAdder('A => |'))?.keys).toBe('Enter: connect, Tab: next');
    expect(offerAt('u1 : entity work.half_adder port map (A => |')?.keys).toBe('Enter: connect');
  });

  test('a comment right after the arrow stays whole', () => {
    const place = placeIn(inArchitecture('u1 : entity work.half_adder port map (A =>|-- keep\n, B => );'));
    expect(statementsAfter(place, connectionOffer(place))).toBe('u1 : entity work.half_adder port map (A => go-- keep\n, B => |);');
  });

  test('a choice is written and the caret goes to the next empty value', () => {
    const place = placeIn(inArchitecture(halfAdder('A => g|, B => , Sum => ')));
    expect(statementsAfter(place, connectionOffer(place))).toBe(halfAdder('A => go, B => |, Sum => '));
  });

  test('in front of an association without its comma, the comma is written too', () => {
    const place = placeIn(inArchitecture('u1 : entity work.half_adder port map (\n A => |\n B => go,\n Sum => done);'));
    expect(connectionOffer(place)?.title).toBe('`A : in bit`');
    expect(statementsAfter(place, connectionOffer(place))).toBe('u1 : entity work.half_adder port map (\n A => go,\n B => go,\n Sum => done);|');
  });

  test('after the last one the caret goes past the instance', () => {
    const place = placeIn(inArchitecture(halfAdder('A =>|')));
    expect(statementsAfter(place, connectionOffer(place))).toBe(`${halfAdder('A => go')}|`);
  });
});

test('a space in the value leaves the popup the same one, with the choice made in it', () => {
  expect(offerAt(counter('clk => |'))?.name).toBe(offerAt(counter('clk =>|'))?.name);
});
