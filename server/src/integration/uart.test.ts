// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal end to end, on GHDL and on Icarus (docs/impl_rs232_terminal.md § 10.2):
 * the generated models compile, send and receive at 115200 8N1 in simulated time, and the
 * session's queue, acknowledgement and log carry it all, in order, to the right run.
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ServerFrame, VhdlFileInput } from '../protocol.js';
import type { UartItem } from '../uart/uartItems.js';
import { readFixture, type FixtureLanguage } from '../testSupport/fixture.js';
import { backendOptionsFor, icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import { withSession as withSessionOn } from '../testSupport/withSession.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();

/** A run compiles and then simulates far behind real time: generous, for a slow machine. */
const RUN_WAIT_MS = 60_000;
/** How long "nothing arrives" is watched for. */
const QUIET_MS = 1_500;

const ON = { enabled: true, pins: { rx: 'UART_RXD', tx: 'UART_TXD' } } as const;
const SW_OFF = '0000000000';
const KEYS_UP = '1111';
const KEY0_DOWN = '1110';
const KEY1_DOWN = '1101';

interface Language {
  readonly name: FixtureLanguage;
  readonly skip: string | false;
  readonly backend: () => Promise<TestBackend>;
  readonly echo: VhdlFileInput[];
  readonly keyUartTx: VhdlFileInput[];
  readonly uartRxLeds: VhdlFileInput[];
  readonly uartRxTestbench: VhdlFileInput[];
  /** A design that drives `UART_TXD` low for ever. */
  readonly idleLow: VhdlFileInput;
  /** A design whose transmit pin is declared as an input. */
  readonly wrongDirection: VhdlFileInput;
  /** A design that sends 0x5A on its own, then ends the simulation 20 µs after the stop bit. */
  readonly sendThenFinish: VhdlFileInput;
  /** A design that ends the simulation half a bit after the stop bit of the first byte it receives. */
  readonly finishAfterReceive: VhdlFileInput;
}

const VHDL: Language = {
  name: 'vhdl',
  skip: ghdl.skip,
  backend: () => startTestBackend({ ghdlExe: ghdl.exe ?? undefined }),
  echo: [{ name: 'uart_echo.vhd', content: readFixture('vhdl', 'uart/uart_echo.vhd') }],
  keyUartTx: [
    { name: 'UART_Tx.vhdl', content: readFixture('vhdl', 'UART_Tx.vhdl') },
    { name: 'keyUartTx.vhdl', content: readFixture('vhdl', 'keyUartTx.vhdl') },
  ],
  uartRxLeds: [
    { name: 'UART_Rx.vhdl', content: readFixture('vhdl', 'UART_Rx.vhdl') },
    { name: 'uartRxLeds.vhdl', content: readFixture('vhdl', 'uartRxLeds.vhdl') },
  ],
  uartRxTestbench: [
    { name: 'UART_Rx.vhdl', content: readFixture('vhdl', 'UART_Rx.vhdl') },
    { name: 'UART_Rx_tb.vhd', content: readFixture('vhdl', 'UART_Rx_tb.vhd') },
  ],
  idleLow: {
    name: 'idle_low.vhd',
    content: `library ieee;
use ieee.std_logic_1164.all;
entity idle_low is
  port (CLOCK_50 : in std_logic; UART_TXD : out std_logic);
end entity;
architecture rtl of idle_low is
begin
  UART_TXD <= '0';
end architecture;
`,
  },
  wrongDirection: {
    name: 'wrong_dir.vhd',
    content: `library ieee;
use ieee.std_logic_1164.all;
entity wrong_dir is
  port (
    CLOCK_50 : in std_logic;
    UART_TXD : in std_logic
  );
end entity;
architecture rtl of wrong_dir is
begin
end architecture;
`,
  },
  sendThenFinish: {
    name: 'send_finish.vhd',
    content: `library ieee;
use ieee.std_logic_1164.all;
entity send_finish is
  port (CLOCK_50 : in std_logic; UART_TXD : out std_logic := '1');
end entity;
architecture sim of send_finish is
  constant BIT_TIME : time := 8680556 ps;
  constant BYTE : std_logic_vector(7 downto 0) := x"5A";
begin
  process
  begin
    wait for 1 us;
    UART_TXD <= '0';
    wait for BIT_TIME;
    for i in 0 to 7 loop
      UART_TXD <= BYTE(i);
      wait for BIT_TIME;
    end loop;
    UART_TXD <= '1';
    wait for BIT_TIME + 20 us;
    std.env.finish;
  end process;
end architecture;
`,
  },
  finishAfterReceive: {
    name: 'finish_rx.vhd',
    content: `library ieee;
use ieee.std_logic_1164.all;
entity finish_rx is
  port (CLOCK_50 : in std_logic; UART_RXD : in std_logic);
end entity;
architecture sim of finish_rx is
  constant BIT_TIME : time := 8680556 ps;
begin
  process
  begin
    wait until UART_RXD = '0';
    wait for 10 * BIT_TIME + BIT_TIME / 2;
    std.env.finish;
  end process;
end architecture;
`,
  },
};

const VERILOG: Language = {
  name: 'verilog',
  skip: icarus.skip,
  backend: () => startTestBackend(backendOptionsFor(icarus.tools)),
  echo: [{ name: 'uart_echo.v', content: readFixture('verilog', 'uart/uart_echo.v') }],
  keyUartTx: [
    { name: 'UART_Tx.v', content: readFixture('verilog', 'UART_Tx.v') },
    { name: 'keyUartTx.v', content: readFixture('verilog', 'keyUartTx.v') },
  ],
  uartRxLeds: [
    { name: 'UART_Rx.v', content: readFixture('verilog', 'UART_Rx.v') },
    { name: 'uartRxLeds.v', content: readFixture('verilog', 'uartRxLeds.v') },
  ],
  uartRxTestbench: [
    { name: 'UART_Rx.v', content: readFixture('verilog', 'UART_Rx.v') },
    { name: 'UART_Rx_tb.v', content: readFixture('verilog', 'UART_Rx_tb.v') },
  ],
  idleLow: { name: 'idle_low.v', content: 'module idle_low(input CLOCK_50, output UART_TXD);\n  assign UART_TXD = 1\'b0;\nendmodule\n' },
  wrongDirection: { name: 'wrong_dir.v', content: 'module wrong_dir(input CLOCK_50, input UART_TXD);\nendmodule\n' },
  sendThenFinish: {
    name: 'send_finish.v',
    content: `\`timescale 1ns/1ps
module send_finish(input CLOCK_50, output reg UART_TXD = 1'b1);
  localparam real BIT_TIME = 8680.556;
  reg [7:0] byte_out = 8'h5A;
  integer i;
  initial begin
    #1000;
    UART_TXD = 1'b0;
    #(BIT_TIME);
    for (i = 0; i < 8; i = i + 1) begin
      UART_TXD = byte_out[i];
      #(BIT_TIME);
    end
    UART_TXD = 1'b1;
    #(BIT_TIME + 20000);
    $finish;
  end
endmodule
`,
  },
  finishAfterReceive: {
    name: 'finish_rx.v',
    content: `\`timescale 1ns/1ps
module finish_rx(input CLOCK_50, input UART_RXD);
  localparam real BIT_TIME = 8680.556;
  initial begin
    wait (UART_RXD === 1'b0);
    #(10.5 * BIT_TIME);
    $finish;
  end
endmodule
`,
  },
};

/** The items of every `UART-RECV` received so far, in order. */
function receivedItems(client: WsTestClient): UartItem[] {
  return client.frames.flatMap((frame) => (frame.verb === 'UART-RECV' ? frame.items : []));
}

const receivedBytes = (client: WsTestClient): number[] =>
  receivedItems(client).flatMap((item) => (item.kind === 'byte' ? [item.value] : []));

/** Waits until `predicate` holds over all frames received, however they were split. */
async function untilFrames(client: WsTestClient, predicate: () => boolean, timeoutMs = RUN_WAIT_MS): Promise<void> {
  if (predicate()) return;
  await client.until(() => predicate(), timeoutMs);
}

const uartPins = (frame: ServerFrame): frame is Extract<ServerFrame, { verb: 'UART-PINS' }> => frame.verb === 'UART-PINS';

/** Turns the terminal on, runs `files` with `top`, and returns the run's `UART-PINS`. */
async function startWithTerminal(client: WsTestClient, files: VhdlFileInput[], top: string): Promise<Extract<ServerFrame, { verb: 'UART-PINS' }>> {
  client.sendFrame({ verb: 'UART', uart: { ok: true, settings: ON } });
  client.run(files, top);
  const pins = await client.until(uartPins, RUN_WAIT_MS);
  await client.until((frame) => frame.verb === 'READY', RUN_WAIT_MS);
  return pins as Extract<ServerFrame, { verb: 'UART-PINS' }>;
}

for (const language of [VHDL, VERILOG]) {
  describe(`RS232 terminal — ${language.name}`, { skip: language.skip }, () => {
    let backend: TestBackend;
    before(async () => {
      backend = await language.backend();
    });
    after(() => backend.stop());
    const withSession = (body: (client: WsTestClient) => Promise<void>) => withSessionOn(backend.port, body);
    const topOf = (files: readonly VhdlFileInput[]) => files[files.length - 1]?.name ?? '';

    test('the textbook echo returns every byte, in order, and every send completes', () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, language.echo, topOf(language.echo));
        assert.deepEqual([pins.rx, pins.tx], ['on', 'on']);
        const bytes = [0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x0d, 0x0a, 0x00, 0xff, 0x55, 0xaa];
        const sentAt = Date.now();
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes });
        await client.until((frame) => frame.verb === 'UART-SENT' && frame.id === 1 && frame.count === bytes.length, RUN_WAIT_MS);
        await untilFrames(client, () => receivedBytes(client).length >= bytes.length);
        console.log(`  ${language.name}: 11 bytes echoed in ${Date.now() - sentAt} ms`);
        assert.deepEqual(receivedBytes(client), bytes);
        assert.ok(receivedItems(client).some((item) => item.kind === 'idle'));
        assert.equal(receivedItems(client).filter((item) => item.kind !== 'byte' && item.kind !== 'idle').length, 0);
      }));

    test("the received byte reaches the design: 'A' shows on LEDR", () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, language.echo, topOf(language.echo));
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes: [0x41] });
        await client.untilState((state) => state.ledr === '0001000001', RUN_WAIT_MS);
      }));

    test('one send at a time; a send for another run is refused, and an id must grow', () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, language.echo, topOf(language.echo));
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 5, bytes: Array(64).fill(0x41) });
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 6, bytes: [0x42] });
        client.sendFrame({ verb: 'UART-SEND', run: pins.run + 1, id: 7, bytes: [0x42] });
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 7, bytes: [0x42] });
        await client.until((frame) => frame.verb === 'UART-REFUSED' && frame.id === 6 && frame.reason === 'busy');
        await client.until((frame) => frame.verb === 'UART-REFUSED' && frame.id === 7 && frame.reason === 'idle');
        await client.until((frame) => frame.verb === 'ERROR' && frame.stage === 'protocol' && /greater than the last/.test(frame.text));
      }));

    test('the shipped keyUartTx example: KEY0 sends A, KEY1 sends B', () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, language.keyUartTx, topOf(language.keyUartTx));
        assert.deepEqual([pins.rx, pins.tx], ['absent', 'on']);
        for (const [down, expected] of [[KEY0_DOWN, 0x41], [KEY1_DOWN, 0x42]] as const) {
          client.stim(SW_OFF + down);
          client.stim(SW_OFF + KEYS_UP);
          await untilFrames(client, () => receivedBytes(client).includes(expected));
        }
        assert.deepEqual(receivedBytes(client), [0x41, 0x42]);
      }));

    test('the shipped uartRxLeds example shows each byte sent on LEDR7..0, LEDR9 toggling at every byte', () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, language.uartRxLeds, topOf(language.uartRxLeds));
        assert.deepEqual([pins.rx, pins.tx], ['on', 'absent']);
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes: [0x41] });
        await client.untilState((state) => state.ledr === '1001000001', RUN_WAIT_MS);
        await client.until((frame) => frame.verb === 'UART-SENT' && frame.id === 1 && frame.count === 1, RUN_WAIT_MS);
        // The same byte again: only LEDR9 tells it came.
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 2, bytes: [0x41] });
        await client.untilState((state) => state.ledr === '0001000001', RUN_WAIT_MS);
        await client.until((frame) => frame.verb === 'UART-SENT' && frame.id === 2 && frame.count === 1, RUN_WAIT_MS);
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 3, bytes: [0x48, 0x69, 0x55] });
        await client.untilState((state) => state.ledr === '1001010101', RUN_WAIT_MS);
      }));

    test('the shipped UART_Rx testbench runs to its end without a FAIL', () =>
      withSession(async (client) => {
        client.run(language.uartRxTestbench, topOf(language.uartRxTestbench));
        const done = await client.until((frame) => frame.verb === 'DONE' || frame.verb === 'ERROR', RUN_WAIT_MS);
        assert.deepEqual(done, { verb: 'DONE', reason: 'completed' });
        const output = client.frames.flatMap((frame) => (frame.verb === 'LOG' ? [frame.text] : [])).join('\n');
        assert.match(output, /Done: Data still holds 'A'/);
        assert.doesNotMatch(output, /FAIL/);
      }));

    test('the example at 9600 baud gives framing errors, never a byte', () =>
      withSession(async (client) => {
        const files = language.keyUartTx.map((file) => ({ ...file, content: file.content.replace('115_200', '9_600') }));
        await startWithTerminal(client, files, topOf(files));
        client.stim(SW_OFF + KEY0_DOWN);
        client.stim(SW_OFF + KEYS_UP);
        await untilFrames(client, () => receivedItems(client).some((item) => item.kind === 'framing'));
        await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
        assert.deepEqual(receivedBytes(client), []);
      }));

    test('a line held low starts nothing', () =>
      withSession(async (client) => {
        await startWithTerminal(client, [language.idleLow], language.idleLow.name);
        await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
        assert.deepEqual(receivedItems(client), []);
      }));

    test('a design without the pins runs as before, its pins absent', () =>
      withSession(async (client) => {
        const files = [{ name: language.name === 'vhdl' ? 'DE1_SoC.vhdl' : 'DE1_SoC.v', content: readFixture(language.name, language.name === 'vhdl' ? 'DE1_SoC.vhdl' : 'DE1_SoC.v') }];
        const pins = await startWithTerminal(client, files, files[0]?.name ?? '');
        assert.deepEqual([pins.rx, pins.tx], ['absent', 'absent']);
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes: [0x41] });
        await client.until((frame) => frame.verb === 'UART-REFUSED' && frame.id === 1 && frame.reason === 'idle');
      }));

    test('a transmit pin declared as an input refuses the run, saying how to fix it', () =>
      withSession(async (client) => {
        client.sendFrame({ verb: 'UART', uart: { ok: true, settings: ON } });
        client.run([language.wrongDirection], language.wrongDirection.name);
        const error = await client.until((frame) => frame.verb === 'ERROR', RUN_WAIT_MS);
        assert.ok(error.verb === 'ERROR' && error.stage === 'elaborate', JSON.stringify(error));
        assert.match(error.text, /`UART_TXD` is an input, but it is mapped as the RS232 terminal's Tx pin/);
        if (language.name === 'vhdl') assert.match(error.text, /^wrong_dir\.vhd:6:5:error: /);
      }));

    test('bytes the design sent just before it ends the simulation arrive before DONE', () =>
      withSession(async (client) => {
        await startWithTerminal(client, [language.sendThenFinish], language.sendThenFinish.name);
        await client.until((frame) => frame.verb === 'DONE', RUN_WAIT_MS);
        assert.deepEqual(receivedBytes(client), [0x5a]);
      }));

    test('a byte the design had whole before it ended the simulation is counted sent', () =>
      withSession(async (client) => {
        const pins = await startWithTerminal(client, [language.finishAfterReceive], language.finishAfterReceive.name);
        client.sendFrame({ verb: 'UART-SEND', run: pins.run, id: 1, bytes: [0x41] });
        await client.until((frame) => frame.verb === 'DONE', RUN_WAIT_MS);
        assert.ok(client.frames.some((frame) => frame.verb === 'UART-SENT' && frame.id === 1 && frame.count === 1));
      }));

    test('Stop during a long send, then Start: the new run sends nothing of the old one', () =>
      withSession(async (client) => {
        const first = await startWithTerminal(client, language.echo, topOf(language.echo));
        client.sendFrame({ verb: 'UART-SEND', run: first.run, id: 1, bytes: Array(1024).fill(0x55) });
        await client.until((frame) => frame.verb === 'UART-SENT' && frame.id === 1, RUN_WAIT_MS);
        client.stop();
        await client.until((frame) => frame.verb === 'DONE', RUN_WAIT_MS);
        const second = await startWithTerminal(client, language.echo, topOf(language.echo));
        assert.ok(second.run > first.run);
        const before = client.frames.length;
        await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
        // The new run's own line going high (IDLE) is news; a byte or an acknowledgement of the old send is not.
        const later = client.frames.slice(before);
        assert.deepEqual(later.filter((frame) => frame.verb === 'UART-SENT'), []);
        assert.deepEqual(later.flatMap((frame) => (frame.verb === 'UART-RECV' ? frame.items : [])).filter((item) => item.kind !== 'idle'), []);
      }));

    test('with the terminal off there is no UART-PINS, and the design runs as before', () =>
      withSession(async (client) => {
        client.run(language.echo, topOf(language.echo));
        await client.until((frame) => frame.verb === 'READY', RUN_WAIT_MS);
        assert.equal(client.frames.some((frame) => frame.verb === 'UART-PINS'), false);
        client.sendFrame({ verb: 'UART-SEND', run: 1, id: 1, bytes: [0x41] });
        await client.until((frame) => frame.verb === 'UART-REFUSED' && frame.reason === 'idle');
      }));

    test('two sessions at once each receive only their own bytes', () =>
      withSession((one) =>
        withSession(async (two) => {
          const [pinsOne, pinsTwo] = await Promise.all([
            startWithTerminal(one, language.echo, topOf(language.echo)),
            startWithTerminal(two, language.echo, topOf(language.echo)),
          ]);
          one.sendFrame({ verb: 'UART-SEND', run: pinsOne.run, id: 1, bytes: [0x31, 0x31] });
          two.sendFrame({ verb: 'UART-SEND', run: pinsTwo.run, id: 1, bytes: [0x32, 0x32, 0x32] });
          await Promise.all([untilFrames(one, () => receivedBytes(one).length >= 2), untilFrames(two, () => receivedBytes(two).length >= 3)]);
          await new Promise((resolve) => setTimeout(resolve, 300));
          assert.deepEqual(receivedBytes(one), [0x31, 0x31]);
          assert.deepEqual(receivedBytes(two), [0x32, 0x32, 0x32]);
        }),
      ));
  });
}
