// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A student's testbench with the SPI memory (docs/impl_spi_memory.md § 5, D12), on GHDL and on
 * Icarus: one whose only ports are the four wires gets it, and no other does.
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { ServerFrame } from '../protocol.js';
import { backendOptionsFor, icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { writtenBytes } from '../testSupport/spiCommand.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import { withSession } from '../testSupport/withSession.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();
const WAIT_MS = 30_000;
const PINS = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };

/** Writes 5A at 0102, and ends 100 ns after CS_N went high. */
const VHDL_PORTS = 'port (SPI_CS_N, SPI_SCK, SPI_MOSI : out std_logic; SPI_MISO : in std_logic);';
/** `name` is the entity's: any name a student may give it. */
const vhdlBench = (ports: string, signals = '', name = 'bench', ending = 'std.env.finish;') => `library ieee;
use ieee.std_logic_1164.all;
entity ${name} is
  ${ports}
end entity;
architecture sim of ${name} is
  constant COMMAND : std_logic_vector(31 downto 0) := x"0201025A";
  ${signals}
begin
  process begin
    SPI_CS_N <= '1'; SPI_SCK <= '0'; SPI_MOSI <= '0';
    wait for 100 ns;
    SPI_CS_N <= '0';
    for i in COMMAND'range loop
      SPI_MOSI <= COMMAND(i);
      wait for 100 ns; SPI_SCK <= '1';
      wait for 100 ns; SPI_SCK <= '0';
    end loop;
    wait for 100 ns; SPI_CS_N <= '1';
    wait for 100 ns; ${ending}
  end process;
end architecture;
`;

const VERILOG_PORTS = '(output reg SPI_CS_N, output reg SPI_SCK, output reg SPI_MOSI, input SPI_MISO)';
const verilogBench = (ports: string, signals = '', ending = '$finish;') => `\`timescale 1ns/1ps
module bench ${ports};
  ${signals}
  reg [31:0] command = 32'h0201025A;
  integer i;
  initial begin
    SPI_CS_N = 1; SPI_SCK = 0; SPI_MOSI = 0;
    #100 SPI_CS_N = 0;
    for (i = 31; i >= 0; i = i - 1) begin
      SPI_MOSI = command[i];
      #100 SPI_SCK = 1;
      #100 SPI_SCK = 0;
    end
    #100 SPI_CS_N = 1;
    #100 ${ending}
  end
endmodule
`;

/** Turns an empty memory on. */
const sendMemory = (client: WsTestClient): void =>
  client.sendFrame({ verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes: new Uint8Array() } } });

const WRITTEN = [{ address: 0x0102, value: 0x5a }];

const LANGUAGES = [
  {
    language: 'VHDL', skip: ghdl.skip, fileName: 'bench.vhd',
    withPorts: vhdlBench(VHDL_PORTS),
    endless: vhdlBench(VHDL_PORTS, '', 'bench', 'loop wait for 100 ns; end loop;'),
    withoutPorts: vhdlBench('', 'signal SPI_CS_N, SPI_SCK, SPI_MOSI, SPI_MISO : std_logic;'),
  },
  {
    language: 'Verilog', skip: icarus.skip, fileName: 'bench.v',
    withPorts: verilogBench(VERILOG_PORTS),
    endless: verilogBench(VERILOG_PORTS, '', 'forever #100;'),
    withoutPorts: verilogBench('', 'reg SPI_CS_N, SPI_SCK, SPI_MOSI; wire SPI_MISO;'),
  },
];

describe('A testbench with the SPI memory', () => {
  let backend: TestBackend;
  before(async () => {
    backend = await startTestBackend({ ghdlExe: ghdl.exe ?? undefined, ...backendOptionsFor(icarus.tools) });
  });
  after(() => backend.stop());

  /** The frames of a run to its end. */
  const framesOf = async (name: string, content: string): Promise<readonly ServerFrame[]> => {
    let frames: readonly ServerFrame[] = [];
    await withSession(backend.port, async (client: WsTestClient) => {
      sendMemory(client);
      client.run([{ name, content }], name);
      await client.until((frame) => frame.verb === 'DONE' || frame.verb === 'ERROR', WAIT_MS);
      frames = [...client.frames];
    });
    return frames;
  };
  const pinOf = (frames: readonly ServerFrame[]) => frames.flatMap((frame) => (frame.verb === 'SPI-PINS' ? [frame.cs] : []));

  for (const { language, skip, fileName, withPorts, withoutPorts, endless } of LANGUAGES) {
    test(`shows what it has written while it still runs (${language})`, { skip }, async () => {
      await withSession(backend.port, async (client: WsTestClient) => {
        sendMemory(client);
        client.run([{ name: fileName, content: endless }], fileName);
        await client.until((frame) => frame.verb === 'SPI-DATA', WAIT_MS);
        assert.deepEqual(writtenBytes(client.frames), WRITTEN);
      });
    });
    test(`that ends right after a command has its byte in the memory (${language})`, { skip }, async () => {
      assert.deepEqual(writtenBytes(await framesOf(fileName, withPorts)), WRITTEN);
    });
    test(`is connected by its four ports (${language})`, { skip }, async () => assert.deepEqual(pinOf(await framesOf(fileName, withPorts)), ['on']));
    test(`is not connected by signals of those names (${language})`, { skip }, async () => assert.deepEqual(pinOf(await framesOf(fileName, withoutPorts)), ['unused']));
  }

  test('ends without $finish when nothing is left to happen (Verilog)', { skip: icarus.skip }, async () => {
    const frames = await framesOf('bench.v', verilogBench(VERILOG_PORTS, '', ';'));
    assert.deepEqual(frames.at(-1), { verb: 'DONE', reason: 'completed' });
  });

  for (const { language, skip, fileName, withoutPorts } of LANGUAGES) {
    test(`may not be called as the unit around it (${language})`, { skip }, async () => {
      const error = (await framesOf(fileName, withoutPorts.replace(/\bbench\b/g, 'hdl_spi_tb'))).at(-1);
      assert.match(error?.verb === 'ERROR' ? error.text : '', /rename the testbench/);
    });
  }

  test('may be called spi_memory (VHDL)', { skip: ghdl.skip }, async () => {
    assert.deepEqual(writtenBytes(await framesOf('spi_memory.vhd', vhdlBench(VHDL_PORTS, '', 'spi_memory'))), WRITTEN);
  });

  test('that lacks its architecture is told so, at its entity (VHDL)', { skip: ghdl.skip }, async () => {
    const error = (await framesOf('bench.vhd', `library ieee;\nuse ieee.std_logic_1164.all;\nentity bench is\n  ${VHDL_PORTS}\nend entity;\n`)).at(-1);
    assert.match(error?.verb === 'ERROR' ? error.text : '', /^bench\.vhd:3:8:error: bench needs an architecture/);
  });
});
