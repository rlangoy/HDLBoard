// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { assignedValueAt, assignedValuesOn } from './assignmentValue';

/** `target value` of each value found on `line`. */
function valuesOn(lines: readonly string[], line = 1): string[] {
  return assignedValuesOn(lines, line).map(({ target, operator, value }) => `${target.text} ${operator} ${value.text}`);
}

describe('assignedValuesOn', () => {
  test.each([
    ['a plain assignment', 'y <= a;', ['y <= a']],
    ['a label and a slice', 'set: y(3 downto 0) <= a(7 downto 4);', ['y(3 downto 0) <= a(7 downto 4)']],
    ['every value of when/else', "y <= a when s = '1' else b when t <= 3 else c;", ['y <= a', 'y <= b', 'y <= c']],
    ['every value of with/select', "with s select y <= a when '1', b when others;", ['y <= a', 'y <= b']],
    ['a waveform', 'y <= a after 5 ns, b after 10 ns;', ['y <= a', 'y <= b']],
    ['a comma inside a call is no separator', 'y <= resize(a, 8);', ['y <= resize(a, 8)']],
    ['an if: its condition is no assignment', 'if a <= b then y <= c; end if;', ['y <= c']],
    ['after else', 'if s then y := a; else y := b; end if;', ['y := a', 'y := b']],
    ['a case choice', 'case s is when "00" => y <= a; when others => y <= b; end case;', ['y <= a', 'y <= b']],
    ['a semicolon in a string', 'y <= ";"; z <= b;', ['y <= ";"', 'z <= b']],
    ['a comment', 'y <= a; -- z <= b;', ['y <= a']],
    ['a declaration', 'signal y : bit := a;', []],
  ])('%s', (_, line, expected) => {
    expect(valuesOn([line])).toEqual(expected);
  });

  test('a value on a later line than its target', () => {
    expect(valuesOn(["y <= a when s = '1' else", '     b;'], 2)).toEqual(['y <= b']);
  });

  test('a comment before the value is not part of it', () => {
    expect(valuesOn(["y <= a when s = '1' else -- the rest", '     b;'], 2)).toEqual(['y <= b']);
  });

  test('a comment before the value does not move the value to its own line', () => {
    expect(valuesOn(["y <= a when s = '1' else -- the rest", '     b;'], 1)).toEqual(['y <= a']);
  });

  test('a value that started on the line before is not of this line', () => {
    expect(valuesOn(['y <= a &', '     b;'], 2)).toEqual([]);
  });

  test('a value that goes on is not complete', () => {
    expect(assignedValuesOn(['y <= a &', '     b;'], 1)[0].isComplete).toBe(false);
  });

  test('a statement without its ; has no values', () => {
    expect(valuesOn(['y <= a'])).toEqual([]);
  });

  test.each([
    ['the only value', 'y <= a;', true],
    ['a value with a delay', 'y <= a after 5 ns;', true],
    ['a value with a condition', "y <= a when s = '1';", false],
    ['one of two', "y <= a when s = '1' else b;", false],
  ])('%s', (_, line, expected) => {
    expect(assignedValuesOn([line], 1)[0].isOnlyValue).toBe(expected);
  });
});

describe('assignedValueAt', () => {
  const LINE = "  y <= a when s = '1' else b;";

  test('the value the caret is in, with its place on the line', () => {
    const start = LINE.indexOf('b;');
    expect(assignedValueAt([LINE], 1, start)?.value).toEqual({ text: 'b', start, end: start + 1 });
  });

  test('none in a condition', () => {
    expect(assignedValueAt([LINE], 1, LINE.indexOf('s ='))).toBeUndefined();
  });

  test('a value after another statement on the line', () => {
    const line = 'x <= c; y <= a;';
    expect(assignedValueAt([line], 1, line.indexOf('a;'))?.value.start).toBe(line.indexOf('a;'));
  });
});
