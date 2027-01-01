// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory end to end, on GHDL and on Icarus (docs/impl_spi_memory.md § 9): a design that
 * writes and reads uses the generated model's bytes through the session's files, and the panel
 * would show no hint about it. The shipped example has spiExample.test.ts.
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ServerFrame, VhdlFileInput } from '../protocol.js';
import type { SpiByte } from '../spi/spiState.js';
import { readFixture, type FixtureLanguage } from '../testSupport/fixture.js';
import { backendOptionsFor, icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { isOneByteCommand, SPI_READ, SPI_WRITE } from '../testSupport/spiCommand.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import { withSession as withSessionOn } from '../testSupport/withSession.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();

const RUN_WAIT_MS = 60_000;
const PINS = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
const KEYS_UP = '1111';
const KEY0_DOWN = '1110';
const KEY1_DOWN = '1101';
const SW_H = '0001001000';
const SW_OFF = '0000000000';
const ONE_WRITE = isOneByteCommand(SPI_WRITE, 0);
const ONE_READ = isOneByteCommand(SPI_READ, 0);
const READ_LAST = isOneByteCommand(SPI_READ, 0xffff);

interface Language {
  readonly name: FixtureLanguage;
  readonly skip: string | false;
  readonly backend: () => Promise<TestBackend>;
  /** Writes the switches to the memory, and reads them back to the LEDs. */
  readonly design: VhdlFileInput[];
  /** The same with the RS232 echo beside it. */
  readonly withEcho: VhdlFileInput[];
  /** A design whose MISO pin is declared as an output. */
  readonly wrongMiso: VhdlFileInput;
  /** A design that stops with an error once it has read `H` at address 0; VHDL only. */
  readonly failsOnH?: VhdlFileInput[];
}

const fixture = (language: FixtureLanguage) => (name: string): VhdlFileInput => ({ name, content: readFixture(language, name) });
const vhdlFile = fixture('vhdl');
const verilogFile = fixture('verilog');

const VHDL_PORTS = `    CLOCK_50 : in  std_logic;
    KEY_N    : in  std_logic_vector(3 downto 0);
    SW       : in  std_logic_vector(9 downto 0);
    LEDR     : out std_logic_vector(9 downto 0);
    SPI_CS_N, SPI_SCK, SPI_MOSI : out std_logic;
    SPI_MISO : in  std_logic`;
const VHDL_DESIGN_INSTANCE = '  memory : entity work.spiMemoryLeds port map (CLOCK_50, KEY_N, SW, leds, SPI_CS_N, SPI_SCK, SPI_MOSI, SPI_MISO);';
const vhdlTop = (name: string, { ports, body }: { ports: string; body: string }): VhdlFileInput => ({
  name: `${name}.vhd`,
  content: `library ieee;
use ieee.std_logic_1164.all;
entity ${name} is
  port (
${ports}
  );
end entity;
architecture rtl of ${name} is
  signal leds : std_logic_vector(9 downto 0);
begin
  LEDR <= leds;
${VHDL_DESIGN_INSTANCE}
${body}
end architecture;
`,
});

const VHDL_DESIGN = [vhdlFile('SpiMaster.vhdl'), vhdlFile('spiMemoryLeds.vhdl')];
const VERILOG_DESIGN = [verilogFile('SpiMaster.v'), verilogFile('spiMemoryLeds.v')];

const VHDL: Language = {
  name: 'vhdl',
  skip: ghdl.skip,
  backend: () => startTestBackend({ ghdlExe: ghdl.exe ?? undefined }),
  design: VHDL_DESIGN,
  withEcho: [...VHDL_DESIGN, vhdlTop('both', { ports: `    UART_RXD : in std_logic;\n    UART_TXD : out std_logic;\n${VHDL_PORTS}`, body: '  UART_TXD <= UART_RXD;' })],
  wrongMiso: {
    name: 'wrong_miso.vhd',
    content: 'library ieee;\nuse ieee.std_logic_1164.all;\nentity wrong_miso is\n  port (CLOCK_50 : in std_logic; SPI_MISO : out std_logic);\nend entity;\narchitecture rtl of wrong_miso is\nbegin\nend architecture;\n',
  },
  failsOnH: [...VHDL_DESIGN, vhdlTop('fails', { ports: VHDL_PORTS, body: '  assert leds(7 downto 0) /= x"48" report "read H" severity failure;' })],
};

const VERILOG: Language = {
  name: 'verilog',
  skip: icarus.skip,
  backend: () => startTestBackend(backendOptionsFor(icarus.tools)),
  design: VERILOG_DESIGN,
  wrongMiso: { name: 'wrong_miso.v', content: 'module wrong_miso(input CLOCK_50, output SPI_MISO);\nendmodule\n' },
  withEcho: [...VERILOG_DESIGN, {
    name: 'both.v',
    content: `module both(input CLOCK_50, input [3:0] KEY_N, input [9:0] SW, output [9:0] LEDR, input UART_RXD, output UART_TXD,
  output SPI_CS_N, output SPI_SCK, output SPI_MOSI, input SPI_MISO);
  assign UART_TXD = UART_RXD;
  spiMemoryLeds memory(CLOCK_50, KEY_N, SW, LEDR, SPI_CS_N, SPI_SCK, SPI_MOSI, SPI_MISO);
endmodule
`,
  }],
};

/** The design, reading and writing address FFFF instead of 0. */
const atLastAddress = (files: readonly VhdlFileInput[]): VhdlFileInput[] =>
  files.map((file) => ({ ...file, content: file.content.replace(/(ADDRESS +(?:=|:.*:=) (?:16'h|x"))0000/, '$1FFFF') }));

const topOf = (files: readonly VhdlFileInput[]) => files.at(-1)?.name ?? '';
const changedBytes = (client: WsTestClient): SpiByte[] => client.frames.flatMap((frame) => (frame.verb === 'SPI-DATA' ? frame.items : []));

/** Runs `files` with the memory on, holding `bytes`. */
async function startWithMemory(client: WsTestClient, files: VhdlFileInput[], bytes = new Uint8Array()): Promise<ServerFrame> {
  client.sendFrame({ verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes } } });
  client.run(files, topOf(files));
  const pins = await client.until((frame) => frame.verb === 'SPI-PINS', RUN_WAIT_MS);
  await client.until((frame) => frame.verb === 'READY', RUN_WAIT_MS);
  return pins;
}

/** Presses and releases a key with the switches at `switches`, and waits for the command it gives. */
async function press(client: WsTestClient, { switches, key, command }: { switches: string; key: string; command: (frame: ServerFrame) => boolean }): Promise<void> {
  client.stim(switches + KEYS_UP);
  client.stim(switches + key);
  client.stim(switches + KEYS_UP);
  await client.until(command, RUN_WAIT_MS);
}

for (const language of [VHDL, VERILOG]) {
  describe(`SPI memory — ${language.name}`, { skip: language.skip }, () => {
    let backend: TestBackend;
    before(async () => {
      backend = await language.backend();
    });
    after(() => backend.stop());
    const withSession = (body: (client: WsTestClient) => Promise<void>) => withSessionOn(backend.port, body);

    test('a design writes the switches and reads them back, without a hint', () =>
      withSession(async (client) => {
        const pins = await startWithMemory(client, language.design);
        assert.ok(pins.verb === 'SPI-PINS' && pins.cs === 'on' && pins.miso === 'on');
        await press(client, { switches: SW_H, key: KEY0_DOWN, command: ONE_WRITE });
        assert.deepEqual(changedBytes(client), [{ address: 0, value: 0x48 }]);
        await press(client, { switches: SW_OFF, key: KEY1_DOWN, command: ONE_READ });
        await client.untilState((state) => state.ledr === SW_H, RUN_WAIT_MS);
      }));

    test('a run starts with its bytes up to the last address', () =>
      withSession(async (client) => {
        const bytes = new Uint8Array(65_536).fill(0x69);
        bytes[0xffff] = 0x48;
        await startWithMemory(client, atLastAddress(language.design), bytes);
        await press(client, { switches: SW_OFF, key: KEY1_DOWN, command: READ_LAST });
        await client.untilState((state) => state.ledr === SW_H, RUN_WAIT_MS);
      }));

    test('the next run starts with its own bytes', () =>
      withSession(async (client) => {
        await startWithMemory(client, language.design, new Uint8Array(65_536).fill(0x69));
        await press(client, { switches: SW_OFF, key: KEY1_DOWN, command: ONE_READ });
        await client.untilState((state) => state.ledr === '0001101001', RUN_WAIT_MS);
        client.stop();
        await client.until((frame) => frame.verb === 'DONE', RUN_WAIT_MS);
        await startWithMemory(client, language.design, new Uint8Array([0x21]));
        await press(client, { switches: SW_OFF, key: KEY1_DOWN, command: ONE_READ });
        await client.untilState((state) => state.ledr === '0000100001', RUN_WAIT_MS);
        assert.deepEqual(changedBytes(client), []);
      }));

    test('the RS232 terminal and the memory work together', () =>
      withSession(async (client) => {
        client.sendFrame({ verb: 'UART', uart: { ok: true, settings: { enabled: true, pins: { rx: 'UART_RXD', tx: 'UART_TXD' } } } });
        const pins = await startWithMemory(client, language.withEcho);
        assert.ok(pins.verb === 'SPI-PINS');
        await press(client, { switches: SW_H, key: KEY0_DOWN, command: ONE_WRITE });
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes: [0x41] });
        await client.until((frame) => frame.verb === 'UART-RECV' && frame.items.some((item) => item.kind === 'byte' && item.value === 0x41), RUN_WAIT_MS);
      }));

    test('a design without MISO runs without the memory', () =>
      withSession(async (client) => {
        const without = language.design.map((file) => ({ ...file, content: file.content.replaceAll('SPI_MISO', 'OTHER_IN') }));
        const pins = await startWithMemory(client, without);
        assert.ok(pins.verb === 'SPI-PINS');
        assert.deepEqual([pins.cs, pins.sck, pins.mosi, pins.miso], ['on', 'on', 'on', 'absent']);
      }));

    test('MISO declared as an output refuses the run, saying how to fix it', () =>
      withSession(async (client) => {
        client.sendFrame({ verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes: new Uint8Array() } } });
        client.run([language.wrongMiso], language.wrongMiso.name);
        const error = await client.until((frame) => frame.verb === 'ERROR', RUN_WAIT_MS);
        assert.ok(error.verb === 'ERROR' && error.stage === 'elaborate', JSON.stringify(error));
        assert.match(error.text, /`SPI_MISO` is an output, but it is mapped as the SPI memory's MISO pin.*••• › SPI signals/);
      }));

    test('a run that stops on an error is replayed with the bytes it started with', { skip: language.failsOnH === undefined && 'GHDL only' }, () =>
      withSession(async (client) => {
        client.sendFrame({ verb: 'HELLO', version: '12' });
        await startWithMemory(client, language.failsOnH ?? [], new Uint8Array([0x48]));
        client.stim(SW_OFF + KEYS_UP);
        client.stim(SW_OFF + KEY1_DOWN);
        await client.until((frame) => frame.verb === 'LOG' && /read H/.test(frame.text), RUN_WAIT_MS);
        const values = await client.until((frame) => frame.verb === 'VALUES' || frame.verb === 'VALUES-NONE', RUN_WAIT_MS);
        assert.equal(values.verb, 'VALUES');
      }));
  });
}
