// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { EntityInterface, InterfaceDeclaration } from '../vhdlEntityInterface';
import { componentDeclaration } from './componentDeclaration';

const declaration = (names: string[], subtype: string, more: Partial<InterfaceDeclaration> = {}): InterfaceDeclaration => ({
  names,
  subtype,
  mode: undefined,
  value: undefined,
  ...more,
});

const HALF_ADDER: EntityInterface = {
  name: 'half_adder',
  start: 0,
  generics: [],
  ports: [declaration(['A', 'B'], 'bit', { mode: 'in' }), declaration(['Sum', 'Cout'], 'bit', { mode: 'out' })],
};

const COUNTER: EntityInterface = {
  name: 'counter',
  start: 0,
  generics: [declaration(['WIDTH'], 'positive', { value: '4' }), declaration(['INIT_VALUE'], 'natural')],
  ports: [declaration(['clk'], 'std_logic'), declaration(['q'], 'unsigned(WIDTH - 1 downto 0)', { mode: 'buffer', value: "(others => '0')" })],
};

describe('componentDeclaration', () => {
  test("writes Rune's half adder example", () => {
    expect(componentDeclaration(HALF_ADDER, '    ')).toBe(
      ['component half_adder', '        port (A, B      : in  bit;', '              Sum, Cout : out bit);', '    end component;'].join('\n'),
    );
  });

  test('writes the generics before the ports, each list in its own columns', () => {
    expect(componentDeclaration(COUNTER, '')).toBe(
      [
        'component counter',
        '    generic (WIDTH      : positive := 4;',
        '             INIT_VALUE : natural);',
        '    port (clk : in     std_logic;',
        "          q   : buffer unsigned(WIDTH - 1 downto 0) := (others => '0'));",
        'end component;',
      ].join('\n'),
    );
  });

  test('indents a tab-indented line with one more tab', () => {
    expect(componentDeclaration(HALF_ADDER, '\t').split('\n')[1]).toBe('\t\tport (A, B      : in  bit;');
  });

  test('writes an entity without generics or ports as an empty declaration', () => {
    expect(componentDeclaration({ name: 'e', start: 0, generics: [], ports: [] }, '  ')).toBe('component e\n  end component;');
  });
});
