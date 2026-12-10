// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { sourceText } from './testbenchTemplate/sourceText';
import { entityInterfaces } from './vhdlEntityInterface';

const HALF_ADDER = `library ieee;
use ieee.std_logic_1164.all;

entity half_adder is
    port (
    A,B       : in  bit;
    Sum, Cout : out  bit
    );
end entity;

architecture rtl of half_adder is
begin
  Sum <= A xor B;
  Cout <= A and B;
end architecture;
`;

const COUNTER = `entity Counter is
    generic (
        WIDTH : positive := 4;  -- bits; not a declaration
        INIT  : string := "--"
    );
    port (
        clk, rst : in std_logic;
        count    : buffer unsigned(WIDTH - 1 downto 0); -- the value
        pad      : linkage bit;
        data     : inout std_logic_vector(7 downto 0) := (others => 'Z')
    );
end Counter;
`;

const read = (source: string) => entityInterfaces(sourceText('vhdl', source));

describe('entityInterfaces', () => {
  test('keeps a group of names together, as declared', () => {
    expect(read(HALF_ADDER)[0].ports).toEqual([
      { names: ['A', 'B'], mode: 'in', subtype: 'bit', value: undefined },
      { names: ['Sum', 'Cout'], mode: 'out', subtype: 'bit', value: undefined },
    ]);
  });

  test('reads the name as written', () => {
    expect(read(COUNTER)[0].name).toBe('Counter');
  });

  test('reads generics with their defaults, a "--" in a string kept', () => {
    expect(read(COUNTER)[0].generics).toEqual([
      { names: ['WIDTH'], mode: undefined, subtype: 'positive', value: '4' },
      { names: ['INIT'], mode: undefined, subtype: 'string', value: '"--"' },
    ]);
  });

  test('keeps buffer and linkage, vectors and defaults; leaves comments out', () => {
    expect(read(COUNTER)[0].ports.map(({ mode, subtype, value }) => [mode, subtype, value])).toEqual([
      ['in', 'std_logic', undefined],
      ['buffer', 'unsigned(WIDTH - 1 downto 0)', undefined],
      ['linkage', 'bit', undefined],
      ['inout', 'std_logic_vector(7 downto 0)', "(others => 'Z')"],
    ]);
  });

  test('reads every entity of a file, in order', () => {
    const source = `${HALF_ADDER}\nentity other is port (q : out bit); end;\nentity third is port (r : in bit); end entity third;`;
    expect(read(source).map((entity) => entity.name)).toEqual(['half_adder', 'other', 'third']);
  });

  test('reads a header and clause spread over lines', () => {
    expect(read('entity\n  e\nis\n  port\n  (\n a : in bit\n );\nend;')[0].ports).toHaveLength(1);
  });

  test('reads an entity without ports', () => {
    expect(read('entity tb is end entity tb;')).toEqual([{ name: 'tb', start: 0, generics: [], ports: [] }]);
  });

  test('does not read an instance as an entity', () => {
    expect(read('architecture a of e is begin u : entity work.x port map (a => b); end;')).toEqual([]);
  });

  test('leaves out an entity with a generic type', () => {
    expect(read('entity e is generic (type T); port (a : in bit); end;')).toEqual([]);
  });

  test('leaves out an entity whose generic clause misses its semicolon', () => {
    expect(read('entity e is generic (N : integer := 4) port (a : in bit); end;')).toEqual([]);
  });

  test('leaves out an entity whose port clause misses its semicolon', () => {
    expect(read('entity e is port (a : in bit) end;')).toEqual([]);
  });

  test('leaves out an entity whose port clause is still being typed', () => {
    expect(read('entity e is generic (N : integer := 4); port')).toEqual([]);
  });

  test('leaves out an entity whose port list is not finished', () => {
    expect(read('entity e is port (a : in bit_vector(3 downto 0)')).toEqual([]);
  });
});
