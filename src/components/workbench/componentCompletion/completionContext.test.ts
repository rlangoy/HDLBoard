// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { componentCompletionAt } from './completionContext';

/** `source` without its `|`, and the caret where the `|` was. */
function withCaret(source: string) {
  const caret = source.indexOf('|');
  return { text: source.slice(0, caret) + source.slice(caret + 1), caret };
}

function contextAt(source: string) {
  const { text, caret } = withCaret(source);
  return componentCompletionAt(text, caret);
}

const FULL_ADDER = (declarations: string, statements = '') => `library ieee;
use ieee.std_logic_1164.all;

entity full_adder is
    port (A, B, Cin : in  bit;
          Sum, Cout : out bit);
end entity;

architecture full_adder_arch of full_adder is
${declarations}
begin
${statements}
end architecture;
`;

describe('componentCompletionAt: offered', () => {
  test('just after `component` in the declarative part', () => {
    expect(contextAt(FULL_ADDER('    component|'))).toMatchObject({ filter: '', indent: '    ', ownEntity: 'full_adder' });
  });

  test('replaces `component` and the name typed after it', () => {
    const { text, caret } = withCaret(FULL_ADDER('    component ha|'));
    const context = componentCompletionAt(text, caret);
    expect(context && text.slice(context.start, context.end)).toBe('component ha');
  });

  test('with the start of a name typed', () => {
    expect(contextAt(FULL_ADDER('    component ha|'))?.filter).toBe('ha');
  });

  test('in capitals', () => {
    expect(contextAt(FULL_ADDER('    COMPONENT|'))).toBeDefined();
  });

  test('with white space after the caret', () => {
    expect(contextAt(FULL_ADDER('    component |  '))).toBeDefined();
  });

  test('in the second architecture of a file', () => {
    const source = `${FULL_ADDER('')}\narchitecture other of full_adder is\n  component|\nbegin\nend;`;
    expect(contextAt(source)?.indent).toBe('  ');
  });

  test('after a function body declared above', () => {
    const declarations = '    function f(x : bit) return bit is\n    begin\n        return x;\n    end function;\n    component|';
    expect(contextAt(FULL_ADDER(declarations))).toBeDefined();
  });

  test('above a component declared below it', () => {
    expect(contextAt(FULL_ADDER('    component|\n    component x\n        port (a : in bit);\n    end component;'))).toBeDefined();
  });

  test('lists the components declared above', () => {
    const declarations = '    component half_adder\n        port (a : in bit);\n    end component;\n    -- component in_a_comment\n    component|';
    expect(contextAt(FULL_ADDER(declarations))?.declared).toEqual(['half_adder']);
  });

  test('lists the components declared below, but not an instance of one', () => {
    const declarations = '    component|\n    component half_adder\n        port (a : in bit);\n    end component;';
    expect(contextAt(FULL_ADDER(declarations, '    u : component not_declared port map (a => b);'))?.declared).toEqual(['half_adder']);
  });

  test('lists a component declared below a function body', () => {
    const declarations = '    component|\n    function f return bit is\n    begin\n        return \'0\';\n    end;\n    component half_adder\n    end component;';
    expect(contextAt(FULL_ADDER(declarations))?.declared).toEqual(['half_adder']);
  });

  test('does not list a component of the next architecture', () => {
    const source = `${FULL_ADDER('    component|')}\narchitecture other of full_adder is\n    component half_adder\n    end component;\nbegin\nend;`;
    expect(contextAt(source)?.declared).toEqual([]);
  });

  test('reads the own entity of a header spread over lines', () => {
    expect(contextAt('entity top is port (a : in bit); end;\narchitecture rtl\n    of top\n    is\n    component|\nbegin\nend;')?.ownEntity).toBe('top');
  });
});

describe('componentCompletionAt: not offered', () => {
  test('inside a block comment', () => {
    expect(contextAt(FULL_ADDER('    /*\n    component|\n    */'))).toBeUndefined();
  });

  test('after the architecture`s begin', () => {
    expect(contextAt(FULL_ADDER('', '    component|'))).toBeUndefined();
  });

  test('for an instance in the statements', () => {
    expect(contextAt(FULL_ADDER('', '    u1 : component|'))).toBeUndefined();
  });

  test('inside a process', () => {
    expect(contextAt(FULL_ADDER('', '    process\n    component|\n    begin\n    end process;'))).toBeUndefined();
  });

  test('inside a function body', () => {
    expect(contextAt(FULL_ADDER('    function f return bit is\n    component|\n    begin\n    return 0;\n    end;'))).toBeUndefined();
  });

  test('inside an entity', () => {
    expect(contextAt('entity e is\n    component|\nend;')).toBeUndefined();
  });

  test('in a comment', () => {
    expect(contextAt(FULL_ADDER('    -- component|'))).toBeUndefined();
  });

  test('with text after the caret', () => {
    expect(contextAt(FULL_ADDER('    component| half_adder'))).toBeUndefined();
  });

  test('in a longer word', () => {
    expect(contextAt(FULL_ADDER('    components|'))).toBeUndefined();
  });

  test('on the first line of a declaration already written', () => {
    expect(contextAt(FULL_ADDER('    component half_adder|\n        port (a : in bit);\n    end component;'))).toBeUndefined();
  });

  test('on the first line of a declaration with generics, a comment in between', () => {
    expect(contextAt(FULL_ADDER('    component counter|\n        -- a counter\n        generic (N : natural);\n    end component;'))).toBeUndefined();
  });

  test('on a declaration written with `is`', () => {
    expect(contextAt(FULL_ADDER('    component half_adder| is\n    end component;'))).toBeUndefined();
  });

  test('on a declaration without ports', () => {
    expect(contextAt(FULL_ADDER('    component empty|\n    end component;'))).toBeUndefined();
  });
});
