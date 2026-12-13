// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { argumentsOn } from './callArguments';

/** `callee.formal = value` of each argument found on `line`. */
function argumentTexts(lines: readonly string[], line = 1): string[] {
  return argumentsOn(lines, line).map(({ callee, formal, value }) => `${callee.kind} ${callee.name}.${formal} = ${value.text}`);
}

describe('argumentsOn', () => {
  test.each([
    ['by position', 'y <= f(a, b);', ['subprogram f.0 = a', 'subprogram f.1 = b']],
    ['by name', 'y <= f(x => a);', ['subprogram f.x = a']],
    ['a call in a call', 'y <= f(g(a));', ['subprogram f.0 = g(a)', 'subprogram g.0 = a']],
    ['a comma in an inner call', 'y <= f(g(a, b), c);', ['subprogram f.0 = g(a, b)', 'subprogram f.1 = c', 'subprogram g.0 = a', 'subprogram g.1 = b']],
    ['a procedure call', 'p(a, q);', ['subprogram p.0 = a', 'subprogram p.1 = q']],
    ['a comma and a parenthesis in a string', 'y <= f("a,)", b);', ['subprogram f.0 = "a,)"', 'subprogram f.1 = b']],
    ['a call of one package\'s function: which it is, is not read', 'y <= work.tools.f(a);', []],
    ['a condition is no call', 'if (a) then y <= b; end if;', []],
  ])('%s', (_, line, expected) => {
    expect(argumentTexts([line])).toEqual(expected);
  });

  test.each([
    ['a port map by name', 'u1 : entity work.sub port map (a => x, y => z);', ['entity sub.a = x', 'entity sub.y = z']],
    ['a port map by position', 'u1 : sub port map (x, z);', ['component sub.0 = x', 'component sub.1 = z']],
    ['an architecture and a generic map before it', 'u1 : entity work.sub(rtl) generic map (N => 4) port map (a => x);', ['entity sub.a = x']],
    ['one part of a port is skipped', 'u1 : sub port map (a(0) => x, y => z);', ['component sub.y = z']],
  ])('%s', (_, line, expected) => {
    expect(argumentTexts([line]).filter((text) => !text.startsWith('subprogram'))).toEqual(expected);
  });

  test('a call over several lines: the arguments on each line', () => {
    const lines = ['u1 : entity work.sub port map (', '  a => x, -- the input, all of it', '  y => z', ');'];
    expect(argumentTexts(lines, 2)).toEqual(['entity sub.a = x']);
    expect(argumentTexts(lines, 3)).toEqual(['entity sub.y = z']);
  });

  test('an argument that goes on on the next line is not complete', () => {
    expect(argumentsOn(['y <= f(a', '  (2 downto 0));'], 1)[0].isComplete).toBe(false);
  });
});
