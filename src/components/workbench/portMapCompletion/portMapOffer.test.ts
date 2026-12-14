// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { HALF_ADDER, inArchitecture, placeIn, statementsAfter } from './place.testSupport';
import { portMapOffer } from './portMapOffer';

const HALF_ADDER_COMPONENT = `  component half_adder
    port (A, B : in bit; Sum, Cout : out bit);
  end component;`;

const offered = (statements: string, declarations?: string) => portMapOffer(placeIn(inArchitecture(statements, declarations)));
const written = (statements: string, declarations?: string) => {
  const place = placeIn(inArchitecture(statements, declarations));
  return statementsAfter(place, portMapOffer(place));
};
const labels = (statements: string, declarations?: string) => offered(statements, declarations)?.options.map(({ label }) => label);

const WHOLE = `    u1 : half_adder
        port map (
            A    => |,
            B    => ,
            Sum  => ,
            Cout => 
        );`;

describe('the whole port map', () => {
  test.each(['port map', 'PORT MAP ', 'port map (', 'port map ()', 'port map();', 'port map;'])('from %s', (typed) => {
    const caret = /\)/.test(typed) ? typed.replace(')', '|)') : `${typed.replace(';', '')}|${typed.endsWith(';') ? ';' : ''}`;
    expect(written(`    u1 : half_adder ${caret}`, HALF_ADDER_COMPONENT)).toBe(WHOLE);
  });

  test('from an empty line in the brackets', () => {
    expect(written('    u1 : half_adder port map (\n            |\n        );', HALF_ADDER_COMPONENT)).toBe(WHOLE);
  });

  test('on a line of its own keeps its indent', () => {
    expect(written('  u1 : half_adder\n    port map|')).toBe(
      '  u1 : half_adder\n    port map (\n        A    => |,\n        B    => ,\n        Sum  => ,\n        Cout => \n    );',
    );
  });

  test('a tab a level where the line is indented with tabs', () => {
    expect(written('\tu1 : half_adder port map|')).toBe('\tu1 : half_adder\n\t\tport map (\n\t\t\tA    => |,\n\t\t\tB    => ,\n\t\t\tSum  => ,\n\t\t\tCout => \n\t\t);');
  });

  test.each(['\n    ;', '\n    -- keep\n    ;'])('a semicolon below stays and is not written twice: %j', (below) => {
    expect(written(`    u1 : half_adder port map|${below}`, HALF_ADDER_COMPONENT)).toBe(`${WHOLE.slice(0, -1)}${below}`);
  });

  test('the next statement is left alone', () => {
    expect(written('    u1 : half_adder port map|\n    u2 : half_adder port map (A => go);')).toBe(`${WHOLE}\n    u2 : half_adder port map (A => go);`);
  });
});

describe('after the name of an entity', () => {
  test.each(['', ';'])('the whole map, also in front of "%s"', (after) => {
    expect(written(`    u1 : entity work.half_adder|${after}`)).toBe(WHOLE.replace('half_adder', 'entity work.half_adder'));
  });

  test('with its generics', () => {
    expect(labels('u1 : entity work.counter|')).toEqual(['Generic map and port map of counter']);
  });

  test.each([
    ['with a map below', 'u1 : entity work.half_adder|\n port map (A => go);'],
    ['with its architecture below', 'u1 : entity work.half_adder|\n (rtl)\n port map (A => go);'],
    ['of another library', 'u1 : entity other.half_adder|'],
    ['not known', 'u1 : entity work.half|'],
    ['in a comment', '-- u1 : entity work.half_adder|'],
  ])('nothing for one %s', (_which, statements) => {
    expect(offered(statements)).toBeUndefined();
  });
});

describe('the generic map', () => {
  const GENERIC = '    u1 : entity work.counter\n        generic map (\n            WIDTH => |,\n            STEP  => \n        )\n        port map (';

  test.each(['port map|', 'generic map|', 'generic map (|)'])('comes first from %s', (typed) => {
    expect(written(`    u1 : entity work.counter ${typed}`)).toContain(GENERIC);
  });

  test('is not written twice', () => {
    expect(labels('u1 : entity work.counter generic map (STEP => 1) port map|')).toEqual(['Port map of counter']);
  });

  test.each(['generic map|', 'generic map (|'])('alone, without a semicolon, in front of a port map, from %s', (typed) => {
    expect(written(`    u1 : entity work.counter\n        ${typed}\n        port map (clk => clk);`)).toBe(
      '    u1 : entity work.counter\n        generic map (\n            WIDTH => |,\n            STEP  => \n        )\n        port map (clk => clk);',
    );
  });
});

describe('the associations still missing', () => {
  test('are added after those written, which stay', () => {
    expect(written('    u1 : half_adder port map (\n        B => go, -- the button\n|\n    );')).toBe(
      '    u1 : half_adder port map (\n        B => go, -- the button\n        A    => |,\n        Sum  => ,\n        Cout => \n    );',
    );
  });

  test('close a map that is not closed', () => {
    expect(written('    u1 : half_adder port map (\n        B => go,\n        |')).toBe(
      '    u1 : half_adder port map (\n        B => go,\n        A    => |,\n        Sum  => ,\n        Cout => \n    );',
    );
  });

  test.each(['\n    ;', '\n    -- keep\n    ;'])('close it without a second semicolon: %j', (below) => {
    expect(written(`    u1 : half_adder port map (\n        B => go,\n        |${below}`)).toContain(`Cout => \n    )${below}`);
  });

  test.each(['', ';', '\n    ;'])('of a unit with generics only end the statement once: %j', (after) => {
    const project = { 'child.vhd': 'entity child is generic (A, B : integer); end entity;' };
    const place = placeIn(inArchitecture('    u1 : entity work.child generic map (\n        A => 1,\n        |' + after), project);
    expect(statementsAfter(place, portMapOffer(place))).toBe('    u1 : entity work.child generic map (\n        A => 1,\n        B => |\n    )' + (after || ';'));
  });

  test('of a generic map end no statement when the ports come next', () => {
    expect(written('    u1 : entity work.counter generic map (\n        STEP => 1,\n        |')).toBe(
      '    u1 : entity work.counter generic map (\n        STEP => 1,\n        WIDTH => |\n    )',
    );
  });

  test('are offered after an aggregate, in a map that is not closed', () => {
    expect(labels("u1 : entity work.counter port map (nibble => (others => '0'),\n|")).toEqual(['The 4 ports left: clk, en, q, any']);
  });

  test('are named in the list', () => {
    expect(labels('u1 : half_adder port map (A => go, B => go,\n|\n);')).toEqual(['The 2 ports left: Sum, Cout']);
  });

  test('leaves out those after a missing comma too', () => {
    expect(labels('u1 : half_adder port map (A => go\n B => go,\n|\n);')).toEqual(['The 2 ports left: Sum, Cout']);
  });

  test('after ports given by position', () => {
    expect(labels('u1 : half_adder port map (go, go, done,\n|\n);')).toEqual(['The port left: Cout']);
  });

  test.each([
    ['one part of a port', 'A(0) => go,\n|'],
    ['an unknown port', 'X => go,\n|'],
    ['a port given twice', 'A => go, a => go,\n|'],
    ['a position after a name', 'A => go, go,\n|'],
    ['no comma', 'A => go\n|'],
    ['no comma earlier on a line', 'A => go B => go,\n|'],
    ['the caret on the same line', 'A => go,|'],
    ['nothing missing', 'go, go, done, done,\n|'],
  ])('are not offered with %s', (_why, inside) => {
    expect(offered(`u1 : half_adder port map (${inside}\n);`)).toBeUndefined();
  });
});

describe('not offered', () => {
  test.each([
    ['in front of a map already written', 'u1 : half_adder port map|\n (A => go);'],
    ['in front of associations', 'u1 : half_adder port map (|\n A => go);'],
    ['after the map', 'u1 : half_adder port map ()|;'],
    ['for an unknown unit', 'u1 : nothing port map|'],
    ['over a comment', 'u1 : half_adder port map ( -- note\n|);'],
    ['over a comment in front of the bracket', 'u1 : half_adder port map -- keep\n (|);'],
    ['over a comment between the words', 'u1 : half_adder port -- keep\n map|'],
    ['in a block comment', 'u1 : half_adder port map (A => go, /* wiring\n|\n*/\n);'],
    ['in a comment after the map', 'u1 : half_adder port map -- keep|'],
    ['in a comment', '-- u1 : half_adder port map|'],
    ['with code after it on the line', 'u1 : half_adder port map| x'],
  ])('%s', (_where, statements) => {
    expect(offered(statements)).toBeUndefined();
  });
});

describe('the unit', () => {
  test('a component has the ports of its declaration, not of the entity', () => {
    const declaration = 'component half_adder port (first : in bit); end component;';
    expect(written('u1 : half_adder port map|', declaration)).toContain('first => |');
  });

  test('a component not declared yet is said to be', () => {
    expect(offered('u1 : half_adder port map|')?.options[0].detail).toBe('half_adder.vhd: component not declared yet');
  });

  test('a component declared in a package', () => {
    const project = { 'parts.vhd': 'package parts is\n component p port (pin : in bit); end component;\nend package;' };
    const place = placeIn(`use work.parts.all;\n${inArchitecture('u1 : p port map|')}`, project);
    expect(portMapOffer(place)?.options[0].detail).toBe('parts.vhd');
  });

  test.each([
    ['', false],
    ['use work.parts.p;', true],
    ['use work.parts.k;', false],
    ['/*\nuse work.parts.all;\n*/', false],
    ['use other.parts.all;', false],
    ['use work.parts.all;\nentity first is end entity;', false],
  ])('a component of a package is seen with "%s": %s', (clauses, isSeen) => {
    const project = { 'parts.vhd': 'package parts is\n component p port (pin : in bit); end component;\nend package;' };
    const place = placeIn(`${clauses}\n${inArchitecture('u1 : p port map|')}`, project);
    expect(portMapOffer(place) !== undefined).toBe(isSeen);
  });

  test('not an entity of another library', () => {
    expect(offered('u1 : entity other.half_adder port map|')).toBeUndefined();
  });

  test('declared in two files, it is offered from each', () => {
    const place = placeIn(inArchitecture('u1 : entity work.half_adder port map|'), { 'a.vhd': HALF_ADDER, 'b.vhd': HALF_ADDER });
    expect(portMapOffer(place)?.options.map(({ detail }) => detail)).toEqual(['a.vhd', 'b.vhd']);
  });
});
