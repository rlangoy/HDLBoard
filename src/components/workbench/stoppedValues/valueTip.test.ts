// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { tokenizeSource } from '../highlight';
import { buildSymbolIndex } from '../symbols/symbolIndex';
import type { StoppedValues } from './stoppedValues';
import { entityAround, formatValue, nestingLabels, stoppedValueTip, timeText } from './valueTip';

const DESIGN = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity DE1_SoC is
    port (
        KEY_N  : in  std_logic_vector(3 downto 0);
        HEX0_N : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of DE1_SoC is
    type phase_t is (idle, counting);
    signal phase  : phase_t := idle;
    signal antall : integer range 0 to 9 := 0;
    signal done   : boolean := false;
    signal level  : std_logic;
    signal offset : signed(3 downto 0);
begin
    process (KEY_N(0))
        variable steps : natural := 0;
    begin
        if falling_edge(KEY_N(0)) then
            antall <= antall - 1;
        end if;
    end process;
end architecture;

library ieee;
use ieee.std_logic_1164.all;
entity blink is
    port (clk : in std_logic);
end entity;
architecture rtl of blink is
    signal inner : std_logic;
begin
end architecture;
`;

/** A board run with two `blink`s and a generate, as the backend sends it, stopped at 28.005 ms. */
const VALUES: StoppedValues = {
  timeFs: '28005000000000',
  scopes: [
    { path: '', entity: 'hdl_board_tb' },
    { path: 'uut', entity: 'de1_soc' },
    { path: 'uut.u1', entity: 'blink' },
    { path: 'uut.u2', entity: 'blink' },
  ],
  signals: [
    { path: 'uut.key_n', type: 'reg', width: 4, value: '1111' },
    { path: 'uut.hex0_n', type: 'reg', width: 7, value: '1111001' },
    { path: 'uut.phase', type: 'string', width: 8, value: 'counting' },
    { path: 'uut.antall', type: 'integer', width: 32, value: '0' },
    { path: 'uut.done', type: 'reg', width: 1, value: '1' },
    { path: 'uut.level', type: 'reg', width: 1, value: 'U' },
    { path: 'uut.offset', type: 'reg', width: 4, value: '1110' },
    { path: 'uut.u1.inner', type: 'reg', width: 1, value: '1' },
    { path: 'uut.u2.inner', type: 'reg', width: 1, value: '0' },
  ],
  unrecorded: [],
};

const LINES = DESIGN.split('\n');
const INDEX = buildSymbolIndex('vhdl', tokenizeSource('vhdl', LINES));

/** The tooltip on the `nth` occurrence of `word` in the line that holds `text`. */
function tipAt(text: string, word: string, values: StoppedValues = VALUES) {
  const line = LINES.findIndex((candidate) => candidate.includes(text));
  const symbol = INDEX.symbolAt(line, LINES[line].indexOf(word));
  return symbol && stoppedValueTip(symbol, LINES, values);
}

const shown = (tip: ReturnType<typeof tipAt>) => tip?.rows.map((row) => (row.instance === undefined ? row.value : `${row.instance}: ${row.value}`));

describe('the tooltip on a name after a run stopped on an error', () => {
  test("the student's integer, where it is used, and when", () => {
    expect(tipAt('antall <= antall - 1', 'antall')).toEqual({
      name: 'antall',
      rows: [{ value: '0' }],
      note: 'The last value before 28.005 ms, when the run stopped.',
    });
  });

  test.each([
    { name: 'an input port of the board', line: 'KEY_N  : in', word: 'KEY_N', rows: ['"1111" (15)'] },
    { name: 'an output port', line: 'HEX0_N : out', word: 'HEX0_N', rows: ['"1111001" (121)'] },
    { name: 'an FSM state, by name', line: 'signal phase', word: 'phase', rows: ['counting'] },
    { name: 'a boolean', line: 'signal done', word: 'done', rows: ['true'] },
    { name: 'a std_logic never driven', line: 'signal level', word: 'level', rows: ["'U'"] },
    { name: 'a signed vector, as a negative number', line: 'signal offset', word: 'offset', rows: ['"1110" (-2)'] },
    { name: 'a signal of a component, in each instance', line: 'signal inner', word: 'inner', rows: ["u1: '1'", "u2: '0'"] },
  ])('$name', ({ line, word, rows }) => {
    expect(shown(tipAt(line, word))).toEqual(rows);
  });

  test('a variable says it is not recorded', () => {
    expect(tipAt('variable steps', 'steps')).toEqual({ name: 'steps', rows: [], note: 'A variable is not recorded; only signals and ports are.' });
  });

  test('a type, or an entity the run has no instance of, gets no tooltip', () => {
    const withoutBlink = { ...VALUES, scopes: VALUES.scopes.slice(0, 2) };
    expect({ type: tipAt('type phase_t', 'phase_t'), notRun: tipAt('signal inner', 'inner', withoutBlink) }).toEqual({ type: undefined, notRun: undefined });
  });

  test('a record GHDL could not record says so', () => {
    const recordless = { ...VALUES, signals: VALUES.signals.filter((signal) => signal.path !== 'uut.phase'), unrecorded: ['uut.phase'] };
    expect(shown(tipAt('signal phase', 'phase', recordless))).toEqual(['not recorded']);
  });

  test('in a testbench for the SPI memory, instances are named from the testbench down', () => {
    const inBench = (path: string) => path.replace(/^uut/, 'de1_soc');
    const values: StoppedValues = {
      ...VALUES,
      scopes: VALUES.scopes.map(({ path, entity }) => ({ path: inBench(path), entity: entity === 'hdl_board_tb' ? 'hdl_spi_tb' : entity })),
      signals: VALUES.signals.map((signal) => ({ ...signal, path: inBench(signal.path) })),
    };
    expect(shown(tipAt('signal inner', 'inner', values))).toEqual(["u1: '1'", "u2: '0'"]);
  });

  test('a testbench run names each instance by its full path', () => {
    const testbench: StoppedValues = { ...VALUES, scopes: [{ path: '', entity: 'tb' }, { path: 'dut', entity: 'de1_soc' }], signals: [{ path: 'dut.antall', type: 'integer', width: 32, value: '11' }] };
    expect(shown(tipAt('antall <= antall - 1', 'antall', testbench))).toEqual(['dut: 3']);
  });
});

describe('a recorded value as VHDL writes it', () => {
  test.each([
    { name: 'a negative integer', signal: { type: 'integer', width: 32, value: '1'.repeat(32) }, type: 'integer', text: '-1' },
    { name: 'an integer in fewer digits than its width', signal: { type: 'integer', width: 32, value: '111' }, type: 'natural', text: '7' },
    { name: 'a vector with an unknown bit has no number', signal: { type: 'reg', width: 4, value: '10X1' }, type: 'std_logic_vector', text: '"10X1"' },
    { name: 'a vector written short is left-extended', signal: { type: 'reg', width: 4, value: '1' }, type: 'unsigned', text: '"0001" (1)' },
    { name: 'a character', signal: { type: 'string', width: 8, value: "'a'" }, type: 'character', text: "'a'" },
  ])('$name', ({ signal, type, text }) => {
    expect(formatValue({ path: 'x', ...signal }, type)).toBe(text);
  });
});

describe('the time the run stopped', () => {
  test.each([
    ['30000000', '30 ns'],
    ['28005000000000', '28.005 ms'],
    ['1500000000000000', '1.5 s'],
    ['999', '999 fs'],
    ['1234567891234', '1.234567 ms'],
  ])('%s fs is %s', (timeFs, text) => {
    expect(timeText(timeFs)).toBe(text);
  });
});

describe('names the replay left out, and names declared twice', () => {
  const GENERATE = `entity top is
    port (CLOCK_50 : in bit);
end entity;
architecture rtl of top is
    signal count : integer := 0;
begin
    gen : for i in 0 to 1 generate
        signal count : integer := 0;
    begin
    end generate;
end architecture;
`;
  const lines = GENERATE.split('\n');
  const index = buildSymbolIndex('vhdl', tokenizeSource('vhdl', lines));
  const values: StoppedValues = {
    scopes: [{ path: '', entity: 'hdl_board_tb' }, { path: 'uut', entity: 'top' }],
    signals: [
      { path: 'uut.count', type: 'integer', width: 32, value: '101' },
      { path: 'uut.gen(0).count', type: 'integer', width: 32, value: '1' },
      { path: 'uut.gen(1).count', type: 'integer', width: 32, value: '10' },
    ],
    unrecorded: [],
    fast: ['uut.clock_50'],
  };
  const tipOn = (line: number, word: string) => {
    const symbol = index.symbolAt(line, lines[line].indexOf(word));
    return shown(symbol && stoppedValueTip(symbol, lines, values));
  };

  test('a clock says it changes too often to be recorded', () => {
    expect(tipOn(1, 'CLOCK_50')).toEqual(['not recorded: it changes too often, like a clock']);
  });

  test("the architecture's signal is not the generate's, nor the other way round", () => {
    expect({ architecture: tipOn(4, 'count'), generate: tipOn(7, 'count') }).toEqual({ architecture: ['5'], generate: ['gen(0): 1', 'gen(1): 2'] });
  });
});

describe('sibling generates that declare the same name', () => {
  const SIBLINGS = `entity top is
end entity;
architecture rtl of top is
begin
    first : for i in 0 to 1
    generate
        signal count : integer := 0;
    begin
    end generate;
    second : if true generate
        signal count : integer := 0;
    begin
        check : process begin
            inner : if count = 0 then report "zero"; end if;
            wait;
        end process;
    end generate;
end architecture;
`;
  const lines = SIBLINGS.split('\n');
  const index = buildSymbolIndex('vhdl', tokenizeSource('vhdl', lines));
  const values: StoppedValues = {
    scopes: [{ path: '', entity: 'tb' }, { path: 'dut', entity: 'top' }],
    signals: [
      { path: 'dut.first(0).count', type: 'integer', width: 32, value: '1' },
      { path: 'dut.first(1).count', type: 'integer', width: 32, value: '10' },
      { path: 'dut.second.count', type: 'integer', width: 32, value: '11' },
    ],
    unrecorded: [],
  };
  const tipOn = (line: number) => {
    const symbol = index.symbolAt(line, lines[line].indexOf('count'));
    return shown(symbol && stoppedValueTip(symbol, lines, values));
  };

  test('each shows its own generate, a head over two lines included', () => {
    expect({ first: tipOn(6), second: tipOn(10) }).toEqual({ first: ['dut.first(0): 1', 'dut.first(1): 2'], second: ['dut.second: 3'] });
  });

  test('a labelled if inside a process is no generate', () => {
    expect(nestingLabels(lines, { line: 15, start: 0 })).toEqual(['second']);
  });

  test('a generate head on the declaration\'s own line counts', () => {
    expect(nestingLabels(['architecture rtl of top is', 'begin', '    gen : if true generate signal count : integer;'], { line: 2, start: 37 })).toEqual(['gen']);
  });
});

describe('the entity a line belongs to', () => {
  const WITH_COMPONENT = `architecture rtl of top is
    component counter is
        port (q : out std_logic); -- line 2
    end component;
    signal q : std_logic; -- line 4
begin
end architecture;`.split('\n');

  test('a port in a component declaration belongs to the component', () => {
    expect(entityAround(WITH_COMPONENT, 2)).toBe('counter');
  });

  test('a signal after a component declaration belongs to the architecture', () => {
    expect(entityAround(WITH_COMPONENT, 4)).toBe('top');
  });

  test('a component that ends on the line of its ports', () => {
    const lines = ['architecture rtl of top is', '    component counter', '        port (q : out std_logic); end component;', '    signal q : std_logic;', 'begin'];
    expect([entityAround(lines, 2), entityAround(lines, 3)]).toEqual(['counter', 'top']);
  });

  test('"end component" in a string is no end', () => {
    const lines = ['architecture rtl of top is', '    component counter', '        generic (note : string := "end component"); -- end component', '        port (q : out std_logic);', '    end component;', 'begin'];
    expect(entityAround(lines, 3)).toBe('counter');
  });

  test('a component declared on one line', () => {
    const lines = ['architecture rtl of top is', '    component counter port (q : out std_logic); end component;', '    signal q : std_logic;', 'begin'];
    expect(entityAround(lines, 2)).toBe('top');
  });
});
