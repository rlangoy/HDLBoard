// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { parseOperations, type Expression } from './vhdlOperations';

/** The tree as text, every operation in brackets: `[a + [b * c]]`. */
function treeOf(expression: Expression, text: string): string {
  if (expression.kind === 'operand') return text.slice(expression.start, expression.end);
  const operands = expression.operands.map((operand) => treeOf(operand, text));
  const [first, second] = operands;
  return second === undefined ? `[${expression.operator} ${first}]` : `[${first} ${expression.operator} ${second}]`;
}

function parsed(text: string): string | undefined {
  const expression = parseOperations(text);
  return expression && treeOf(expression, text);
}

describe('parseOperations', () => {
  test.each([
    ['a + b * c', '[a + [b * c]]'],
    ['a - b + c', '[[a - b] + c]'],
    ['a & b ror 1', '[[a & b] ror 1]'],
    ['a and b ror 1', '[a and [b ror 1]]'],
    ['(a and b) ror 1', '[[a and b] ror 1]'],
    ['not a and b', '[[not a] and b]'],
    ['- a * b + c', '[[- [a * b]] + c]'],
    ['a XOR b', '[a xor b]'],
    ['a+1', '[a + 1]'],
    ['a = b', '[a = b]'],
    ['a <= b + 1', '[a <= [b + 1]]'],
    ['a /= b', '[a /= b]'],
    ['a = 3 and b', '[[a = 3] and b]'],
    ['a sll 1 >= b', '[[a sll 1] >= b]'],
    ['(a = b) = c', '[[a = b] = c]'],
  ])('%s', (text, tree) => {
    expect(parsed(text)).toBe(tree);
  });

  test.each(['sw(3 downto 0)', 'resize(a + b, 8)', 'mem (1)', 'x"AB"', '"and"', "'+'", '1_000'])('`%s` is one operand', (text) => {
    expect(parsed(text)).toBe(text);
  });

  test('a node includes the parentheses around it', () => {
    expect(parseOperations('a and ((b ror 1))')).toMatchObject({ operands: [{ start: 0, end: 1 }, { start: 6, end: 17 }] });
  });

  test.each([
    'a = b = c', 'a ?= b', 'a => b', 'a ** 2', 'a +', '+ a', 'a b', '(a', 'a)', 'sw(1', '', "a'length", 'rec.field + 1', 'mem(1)(2)', '1.5 * a',
    "(others => '0')", 'transport a', 'a, b',
  ])('`%s` is not read', (text) => {
    expect(parsed(text)).toBeUndefined();
  });
});
