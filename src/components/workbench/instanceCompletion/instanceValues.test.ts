// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { Direction } from '../codeCompletion/valueForm';
import { neighbourConnection } from './instanceValues';
import { inModule } from './place.testSupport';

/** What Tab, or Shift+Tab, selects from `|`, or from `[…]` selected, shown between `«` and `»`. */
function after(items: string, direction: Direction = 'next'): string | undefined {
  const marked = inModule(items);
  const from = marked.search(/[|<]/);
  const text = marked.replace(/[|<>]/g, '');
  const selected = /<([^>]*)>/.exec(marked)?.[1].length ?? 0;
  const found = neighbourConnection(text, { from, to: from + selected }, direction);
  if (found === undefined) return undefined;
  const shown = `${text.slice(0, found.from)}«${text.slice(found.from, found.to)}»${text.slice(found.to)}`;
  return shown.slice(shown.indexOf('// items\n') + '// items\n'.length, shown.lastIndexOf('\nendmodule'));
}

describe('Tab', () => {
  test.each([
    ['goes to the next empty value', 'half u1 (.a(|), .b());', 'half u1 (.a(), .b(«»));'],
    ['selects the next value', 'half u1 (.a(x|), .b(SW[3:0]));', 'half u1 (.a(x), .b(«SW[3:0]»));'],
    ['goes from the parameters to the ports', 'half #(.W(4|)) u1 (.a());', 'half #(.W(4)) u1 (.a(«»));'],
    ['goes past the instance after the last', 'half u1 (.a(|));', 'half u1 (.a());«»'],
    ['goes on from a selected value', 'half u1 (.a(<x>), .b());', 'half u1 (.a(x), .b(«»));'],
    ['goes over a missing comma', 'half u1 (.a(x|) .b());', 'half u1 (.a(x) .b(«»));'],
    ['goes over a missing bracket', 'half u1 (\n.a(x|\n.b());', 'half u1 (\n.a(x\n.b(«»));'],
  ])('%s', (_what, items, expected) => expect(after(items)).toBe(expected));

  test('selects a concatenation whole', () => {
    expect(after('half u1 (.a(|), .b({x, y}));')).toBe('half u1 (.a(), .b(«{x, y}»));');
  });

  test.each([
    ['in front of the list', 'half u1| (.a());'],
    ['between the connections', 'half u1 (.a(), | .b());'],
    ['in an always block', 'always @(*) begin half u1 (.a(|), .b()); end'],
    ['in a comment', 'half u1 (.a(x /* | */), .b());'],
    ['in connections by position', 'half u1 (a|, b);'],
    ['to a value that is not finished', 'half u1 (.a(|), .b(SW[));'],
    ['to a value that the next connection follows', 'half u1 (.a(|), .b(.sum(y));'],
    ['to a value with the next connection right after it', 'half u1 (.a(|),.b(x.sum(y));'],
    ['over a connection without its dot', 'half u1 (.a(x|), b(y), .c());'],
    ['over the connections behind a bracket too many', 'half u1 (.a(x|)), .b(y), .c());'],
    ['over a parameter without its dot', 'counter #(.STEP(1|), WIDTH(4)) u1 (.q(w));'],
    ['to two values in one pair of brackets', 'half u1 (.a(|), .b(x, y));'],
  ])('is an ordinary Tab %s', (_what, items) => expect(after(items)).toBeUndefined());
});

test('Shift+Tab goes back', () => {
  expect(after('half u1 (.a(x), .b(|));', 'previous')).toBe('half u1 (.a(«x»), .b());');
});
