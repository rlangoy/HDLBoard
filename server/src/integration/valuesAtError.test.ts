// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The values at a runtime error in the real GHDL (docs/impl_values_at_error.md): a
 * board run that fails at its third key press is replayed from its input log, and
 * stops in the same place, with the values it had; a testbench that fails is run again
 * the same way. Only a client of protocol 10 gets them.
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ServerFrame } from '../protocol.js';
import { requireTool } from '../testSupport/requireTool.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';
import { startRun, withSession } from '../testSupport/withSession.js';
import { VALUES_READY_TEXT } from '../values/valuesText.js';

const ghdl = requireTool('ghdl');

/** `STIM` order: SW9 … SW0, then KEY3 … KEY0 (active low: 1 is released). */
const RELEASED = '00000000001111';
const KEY0_DOWN = '00000000001110';
/** Real time for the replay of a short run. */
const VALUES_WAIT_MS = 30_000;

/** Counts KEY0 presses in `antall`, 0 to 9; the third press subtracts 5 from 2. A sub-instance and an FSM state too. */
const BLINK = {
  name: 'blink.vhdl',
  content: `library ieee;
use ieee.std_logic_1164.all;
entity blink is
    port (clk : in std_logic; q : out std_logic);
end entity;
architecture rtl of blink is
    signal level : std_logic := '0';
begin
    process (clk) begin if rising_edge(clk) then level <= not level; end if; end process;
    q <= level;
end architecture;
`,
};

const COUNTER = {
  name: 'DE1_SoC.vhdl',
  content: `library ieee;
use ieee.std_logic_1164.all;
entity DE1_SoC is
    port (
        CLOCK_50    : in  std_logic;
        CLOCK_500Hz : in  std_logic;
        KEY_N       : in  std_logic_vector(3 downto 0);
        LEDR        : out std_logic_vector(9 downto 0)
    );
end entity;
architecture rtl of DE1_SoC is
    type phase_t is (idle, counting);
    signal phase  : phase_t := idle;
    signal antall : integer range 0 to 9 := 0;
begin
    u_blink : entity work.blink port map (clk => CLOCK_500Hz, q => LEDR(9));
    process (KEY_N(0))
    begin
        if falling_edge(KEY_N(0)) then
            phase <= counting;
            if antall = 2 then
                antall <= antall - 5;
            else
                antall <= antall + 1;
            end if;
        end if;
    end process;
    LEDR(8 downto 0) <= (others => '0');
end architecture;
`,
};

/** Steps 100 at each rising edge of the 500 Hz clock: the second edge leaves the range, before any input. */
const STEPPER = {
  name: 'stepper.vhdl',
  content: `library ieee;
use ieee.std_logic_1164.all;
entity stepper is
    port (CLOCK_500Hz : in std_logic; LEDR : out std_logic_vector(9 downto 0));
end entity;
architecture rtl of stepper is
    signal counter : integer range 0 to 124 := 0;
begin
    process (CLOCK_500Hz) begin
        if rising_edge(CLOCK_500Hz) then counter <= counter + 100; end if;
    end process;
    LEDR <= (others => '0');
end architecture;
`,
};

/** Leaves its range at 1 ns, in the survey too: a survey that stopped on the error keeps every signal. */
const AT_ZERO = {
  name: 'at_zero.vhdl',
  content: `library ieee;
use ieee.std_logic_1164.all;
entity at_zero is
    port (CLOCK_500Hz : in std_logic; LEDR : out std_logic_vector(9 downto 0));
end entity;
architecture rtl of at_zero is
    signal level : std_logic := '1';
    signal counter : integer range 0 to 124 := 0;
begin
    process begin
        wait for 1 ns;
        level <= '0';
        counter <= 125;
        wait;
    end process;
    LEDR <= (others => level);
end architecture;
`,
};

/** A testbench that counts to 3 and then fails its own check. */
const FAILING_TESTBENCH = {
  name: 'count_tb.vhdl',
  content: `entity count_tb is end entity;
architecture sim of count_tb is
    signal count : natural := 0;
begin
    process
    begin
        for i in 1 to 3 loop
            wait for 10 ns;
            count <= count + 1;
        end loop;
        wait for 10 ns;
        assert count = 4 report "count is not 4" severity failure;
        wait;
    end process;
end architecture;
`,
};

type ValuesFrame = Extract<ServerFrame, { verb: 'VALUES' }>;

async function valuesOf(client: WsTestClient): Promise<ValuesFrame['values']> {
  const frame = await client.until((next) => next.verb === 'VALUES', VALUES_WAIT_MS);
  return (frame as ValuesFrame).values;
}

const valueAt = (values: ValuesFrame['values'], path: string) => values.signals.find((signal) => signal.path === path)?.value;

/** HELLO as a client of protocol 10. */
async function helloTen(client: WsTestClient): Promise<void> {
  client.sendFrame({ verb: 'HELLO', version: '10' });
  await client.until((frame) => frame.verb === 'WELCOME');
}

async function pressKey0(client: WsTestClient, times: number): Promise<void> {
  for (let press = 0; press < times; press++) {
    client.stim(KEY0_DOWN);
    client.stim(RELEASED);
  }
}

describe('GHDL: the values at a runtime error', { skip: ghdl.skip }, () => {
  let backend: TestBackend;
  before(async () => {
    backend = await startTestBackend({ ghdlExe: ghdl.exe ?? undefined });
  });
  after(() => backend.stop());

  test('a board run is replayed from its inputs and stops where it did, with its values', () =>
    withSession(backend.port, async (client) => {
      await helloTen(client);
      await startRun(client, [BLINK, COUNTER], COUNTER.name);
      client.stim(RELEASED);
      await pressKey0(client, 3);
      await client.until((frame) => frame.verb === 'VALUES-PENDING', VALUES_WAIT_MS);
      await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'runtime', VALUES_WAIT_MS);
      await client.until((frame) => frame.verb === 'LOG' && frame.text === VALUES_READY_TEXT, VALUES_WAIT_MS);
      const values = await valuesOf(client);
      assert.deepEqual(
        { antall: valueAt(values, 'uut.antall'), phase: valueAt(values, 'uut.phase'), keys: valueAt(values, 'uut.key_n') },
        { antall: '10', phase: 'counting', keys: '1111' },
      );
      assert.ok(valueAt(values, 'uut.u_blink.level') !== undefined, 'the sub-instance is recorded');
      // A short replay fits the budget with its 50 MHz clock: it is recorded (recordingPlan.test.ts has the long one).
      assert.deepEqual({ fast: values.fast, clockRecorded: valueAt(values, 'uut.clock_50') !== undefined }, { fast: [], clockRecorded: true });
      assert.deepEqual(values.scopes.slice(0, 2), [{ path: '', entity: 'hdl_board_tb' }, { path: 'uut', entity: 'de1_soc' }]);
    }));

  test('a board run that stops before its first input is replayed with none', () =>
    withSession(backend.port, async (client) => {
      await helloTen(client);
      client.run([STEPPER], STEPPER.name);
      await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'runtime', VALUES_WAIT_MS);
      const values = await valuesOf(client);
      assert.equal(valueAt(values, 'uut.counter'), '1100100');
    }));

  test('a board run that stops within its survey gets the values of every signal', () =>
    withSession(backend.port, async (client) => {
      await helloTen(client);
      client.run([AT_ZERO], AT_ZERO.name);
      await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'runtime', VALUES_WAIT_MS);
      const values = await valuesOf(client);
      assert.deepEqual({ fast: values.fast, level: valueAt(values, 'uut.level') }, { fast: [], level: '1' });
    }));

  test('a testbench that fails is run again, with its values', () =>
    withSession(backend.port, async (client) => {
      await helloTen(client);
      client.run([FAILING_TESTBENCH], FAILING_TESTBENCH.name);
      await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'runtime', VALUES_WAIT_MS);
      const values = await valuesOf(client);
      assert.equal(valueAt(values, 'count'), '11');
    }));

  test('a client of an older protocol gets no values', () =>
    withSession(backend.port, async (client) => {
      client.run([FAILING_TESTBENCH], FAILING_TESTBENCH.name);
      await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'runtime', VALUES_WAIT_MS);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(client.frames.some((frame) => frame.verb.startsWith('VALUES')), false);
    }));
});
