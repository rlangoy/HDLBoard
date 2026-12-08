// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { readVhdlInterface } from './vhdlInterface';

const AND_GATE = `library ieee;
use ieee.std_logic_1164.all;

entity and_gate is
    port (
        a : in  std_logic;
        b : in  std_logic;
        y : out std_logic
    );
end entity and_gate;

architecture rtl of and_gate is
begin
    y <= a and b;
end architecture rtl;
`;

const COUNTER = `-- A counter
library IEEE;
use IEEE.std_logic_1164.all;
use IEEE.numeric_std.all;

entity Counter is
    generic (
        WIDTH : positive := 4;  -- bits
        INIT  : std_logic_vector(3 downto 0) := "0101"
    );
    port (
        clk, rst : in std_logic;
        count    : buffer unsigned(WIDTH - 1 downto 0); -- the value
        bus_io   : inout std_logic_vector(7 downto 0) := (others => 'Z')
    );
end Counter;
`;

describe('readVhdlInterface', () => {
  test('reads the ports of a plain entity, in declaration order', () => {
    expect(readVhdlInterface(AND_GATE, 'and_gate')?.ports).toEqual([
      { name: 'a', mode: 'in', type: 'std_logic' },
      { name: 'b', mode: 'in', type: 'std_logic' },
      { name: 'y', mode: 'out', type: 'std_logic' },
    ]);
  });

  test('copies the context clause before the entity', () => {
    expect(readVhdlInterface(COUNTER, 'counter')?.context).toEqual(['library IEEE;', 'use IEEE.std_logic_1164.all;', 'use IEEE.numeric_std.all;']);
  });

  test('gives the IEEE basics when the entity has no context clause', () => {
    expect(readVhdlInterface('entity e is port (a : in bit); end;', 'e')?.context).toEqual(['library ieee;', 'use ieee.std_logic_1164.all;']);
  });

  test('finds the entity whatever its case, and keeps the name as written', () => {
    expect(readVhdlInterface(COUNTER, 'counter')?.name).toBe('Counter');
  });

  test('splits a name list, reads buffer as out, and leaves defaults and comments out of the type', () => {
    expect(readVhdlInterface(COUNTER, 'Counter')?.ports).toEqual([
      { name: 'clk', mode: 'in', type: 'std_logic' },
      { name: 'rst', mode: 'in', type: 'std_logic' },
      { name: 'count', mode: 'out', type: 'unsigned(WIDTH - 1 downto 0)' },
      { name: 'bus_io', mode: 'inout', type: 'std_logic_vector(7 downto 0)' },
    ]);
  });

  test('reads generics with their default values, strings included', () => {
    expect(readVhdlInterface(COUNTER, 'Counter')?.parameters).toEqual([
      { name: 'WIDTH', type: 'positive', value: '4', standIn: false },
      { name: 'INIT', type: 'std_logic_vector(3 downto 0)', value: '"0101"', standIn: false },
    ]);
  });

  test('gives a generic without a default a stand-in value, marked as one', () => {
    const source = 'entity e is generic (N : natural); port (a : in bit); end;';
    expect(readVhdlInterface(source, 'e')?.parameters).toEqual([{ name: 'N', type: 'natural', value: '1', standIn: true }]);
  });

  test('reads an entity without ports', () => {
    expect(readVhdlInterface('entity e is end entity;', 'e')).toEqual({ name: 'e', parameters: [], ports: [], context: ['library ieee;', 'use ieee.std_logic_1164.all;'] });
  });

  test('reads the named entity of a file with several', () => {
    const source = `${AND_GATE}\nlibrary ieee;\nuse ieee.std_logic_1164.all;\nentity other is port (q : out std_logic); end;`;
    expect(readVhdlInterface(source, 'other')?.ports).toEqual([{ name: 'q', mode: 'out', type: 'std_logic' }]);
  });

  test('gives up on a port it could not declare a signal for', () => {
    expect(readVhdlInterface('entity e is port (a : in std_logic_vector); end;', 'e')).toBeUndefined();
    expect(readVhdlInterface('entity e is port (a : linkage bit); end;', 'e')).toBeUndefined();
  });

  test('gives up on a generic it could not declare a constant for', () => {
    expect(readVhdlInterface('entity e is generic (type T); port (a : in bit); end;', 'e')).toBeUndefined();
    expect(readVhdlInterface('entity e is generic (MODE : my_mode); port (a : in bit); end;', 'e')).toBeUndefined();
  });

  test('keeps attributes, character literals and the spaces of a string as written', () => {
    const source = `entity e is generic (S : string := "a  b"); port (n : in integer range 0 to integer'high; c : in bit_vector(character'pos('A') downto 0)); end;`;
    const read = readVhdlInterface(source, 'e');
    expect(read?.parameters[0].value).toBe('"a  b"');
    expect(read?.ports.map((port) => port.type)).toEqual(["integer range 0 to integer'high", "bit_vector(character'pos('A') downto 0)"]);
  });

  test('gives up on a generic without a default when a constraint may rule out a stand-in', () => {
    expect(readVhdlInterface('entity e is generic (N : integer range 5 to 10); end;', 'e')).toBeUndefined();
    expect(readVhdlInterface("entity e is generic (G : bit range '1' to '1'); end;", 'e')).toBeUndefined();
    expect(readVhdlInterface('entity e is generic (G : bit_vector); end;', 'e')).toBeUndefined();
    expect(readVhdlInterface('entity e is generic (G : bit_vector(3 downto 0)); end;', 'e')?.parameters[0].value).toBe("(others => '0')");
  });

  test('gives up when the entity is not in the source', () => {
    expect(readVhdlInterface(AND_GATE, 'or_gate')).toBeUndefined();
  });
});
