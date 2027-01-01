// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory example as each board has it (docs/impl_spi_memory.md § 8), on GHDL and on
 * Icarus: each press reads one byte, or writes the switches' byte with SW8 on, shows it on the
 * LEDs and goes to the next address. The panel would show no hint about the signals. Its
 * testbench is connected to the same memory, and writes a ! after the HELLO there.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BoardIo } from '../engines/boardPorts.js';
import { stimFields } from '../engines/boardShape.js';
import type { ServerFrame, VhdlFileInput } from '../protocol.js';
import { BASYS3_BOARD_IO, boardFromFrame, DE10_LITE_BOARD_IO, NEXYS_A7_BOARD_IO } from '../testSupport/boards.js';
import { readFixture, repoRoot, type FixtureLanguage } from '../testSupport/fixture.js';
import { backendOptionsFor, icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { writtenBytes, hasHint, isOneByteCommand, SPI_READ, SPI_WRITE } from '../testSupport/spiCommand.js';
import { fetchWave, vcdValues } from '../testSupport/fetchWave.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import { withSession } from '../testSupport/withSession.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();
const SKIP: Readonly<Record<FixtureLanguage, string | false>> = { vhdl: ghdl.skip, verilog: icarus.skip };

const WAIT_MS = 30_000;
const PRESS_MS = 200;
const PINS = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
/** The byte is on the eight LEDs to the right. */
const BYTE_BITS = 8;

const EXTENSIONS: Readonly<Record<FixtureLanguage, string>> = { vhdl: 'vhdl', verilog: 'v' };
const BOARDS: Readonly<Record<string, BoardIo>> = {
  default: boardFromFrame('default'), basys3: BASYS3_BOARD_IO, 'nexys-a7': NEXYS_A7_BOARD_IO, 'de10-lite': DE10_LITE_BOARD_IO,
};

/** A file as the Examples pane copies it: the Default board's is a fixture, the others have one of their own. */
function fileOn(boardId: string, language: FixtureLanguage, name: string): VhdlFileInput {
  if (boardId === 'default') return { name, content: readFixture(language, name) };
  return { name, content: readFileSync(join(repoRoot(), 'src/components/workbench/boardExamples', boardId, language, name), 'utf8') };
}

const designOn = (boardId: string, language: FixtureLanguage): VhdlFileInput => fileOn(boardId, language, `spiMemory.${EXTENSIONS[language]}`);

/** What the testbench example copies. */
function testbenchFiles(boardId: string, language: FixtureLanguage) {
  return {
    testbench: fileOn(boardId, language, `spiMemory_tb.${language === 'vhdl' ? 'vhd' : 'v'}`),
    design: designOn(boardId, language),
  };
}

/** The example's buttons, by their bit: KEY0 and KEY1, or the board's own names for the first two. */
const STEP_KEY = 0b01;
const RESET_KEY = 0b10;
/** SW8, on to write. The byte is on the switches below it. */
const WRITE_MODE = 0x100;

/** `switches` on, as a number, and the buttons in `pressed` down. */
function stimFor(board: BoardIo, switches: number, pressed = 0): string {
  const levels = (down: number, { width, activeLow }: { width: number; activeLow: boolean }): string => {
    const allUp = activeLow ? 2 ** width - 1 : 0;
    return (down ^ allUp).toString(2).padStart(width, '0');
  };
  return stimFields(board).map(({ role, width }) => {
    if (role === 'switches') return switches.toString(2).padStart(width, '0');
    if (role === 'buttons') return levels(pressed, { width, activeLow: board.pushbuttons.activeLow });
    return levels(0, { width, activeLow: board.resetButton?.activeLow ?? true });
  }).join('');
}

/** What the LEDs show of a board's state, in which they come first. */
const ledsOf = (board: BoardIo, bits: string): string => bits.slice(0, board.leds.count);
const ledsWith = (board: BoardIo, value: number): string => value.toString(2).padStart(BYTE_BITS, '0').padStart(board.leds.count, '0');

/** Bytes that a bit too many or too few would change, and no two alike in a row. */
const FIRST_BYTES = [0x48, 0x01, 0x80, 0xff, 0x3c] as const;
const MEMORY = Uint8Array.from({ length: 256 }, (_, address) => FIRST_BYTES[address] ?? 0);

/** What the testbench example writes: the ! after HELLO. */
const HELLO = new TextEncoder().encode('HELLO');
const EXCLAMATION_MARK = { address: 5, value: 0x21 };
/** The LEDs' first 00, HELLO read, and the ! written. A waveform has changes only, so the two Ls are one. */
const LETTERS_IN_WAVE = '\0HELO!';
const WIRES = Object.values(PINS);

/** The characters of a byte's known values. */
const charactersOf = (values: readonly string[]): string => String.fromCharCode(...values.filter((bits) => /^[01]+$/.test(bits)).map((bits) => parseInt(bits, 2)));

interface Byte { readonly address: number; readonly value: number }
interface Press { readonly switches?: number; readonly key: number; readonly isDone: () => Promise<unknown> }

describe('The SPI memory example', () => {
  let backend: TestBackend;
  const savedFormat = process.env.HDL_WAVE_VHDL_FORMAT;
  before(async () => {
    process.env.HDL_WAVE_VHDL_FORMAT = 'vcd'; // text a test can read, as Verilog's
    backend = await startTestBackend({ ghdlExe: ghdl.exe ?? undefined, ...backendOptionsFor(icarus.tools) });
  });
  after(async () => {
    if (savedFormat === undefined) delete process.env.HDL_WAVE_VHDL_FORMAT;
    else process.env.HDL_WAVE_VHDL_FORMAT = savedFormat;
    await backend.stop();
  });

  /** Starts the design on a board, with `MEMORY` in the memory. */
  const startDesign = async (client: WsTestClient, boardId: string, language: FixtureLanguage): Promise<BoardIo> => {
    const board = BOARDS[boardId] ?? assert.fail(boardId);
    const design = designOn(boardId, language);
    client.board(board);
    client.sendFrame({ verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes: MEMORY } } });
    client.run([design], design.name);
    await client.until((frame) => frame.verb === 'READY', WAIT_MS);
    return board;
  };

  /** Waits until the LEDs show `value`, unless they do already. */
  const ledsShow = async (client: WsTestClient, board: BoardIo, value: number): Promise<void> => {
    const isShown = (frame: ServerFrame | undefined): boolean => frame?.verb === 'STATE' && ledsOf(board, frame.bits) === ledsWith(board, value);
    if (!isShown(client.frames.filter(({ verb }) => verb === 'STATE').at(-1))) await client.until(isShown, WAIT_MS);
  };

  /** Presses a button with `switches` on, until `isDone`, and lets go. */
  const press = async (client: WsTestClient, board: BoardIo, { switches = 0, key, isDone }: Press): Promise<void> => {
    client.stim(stimFor(board, switches));
    client.stim(stimFor(board, switches, key));
    await isDone();
    client.stim(stimFor(board, switches));
  };

  const read = async (client: WsTestClient, board: BoardIo, { address, value }: Byte): Promise<void> => {
    await press(client, board, { key: STEP_KEY, isDone: () => client.until(isOneByteCommand(SPI_READ, address), WAIT_MS) });
    await ledsShow(client, board, value);
  };

  const write = async (client: WsTestClient, board: BoardIo, { address, value }: Byte): Promise<void> => {
    await press(client, board, { switches: WRITE_MODE + value, key: STEP_KEY, isDone: () => client.until(isOneByteCommand(SPI_WRITE, address), WAIT_MS) });
    await ledsShow(client, board, value);
  };

  /** The address is on no output, so the design gets the time to see the button: the next command tells. */
  const resetAddress = (client: WsTestClient, board: BoardIo): Promise<void> => press(client, board, { key: RESET_KEY, isDone: () => sleep(PRESS_MS) });

  const readOnly = (boardId: string, language: FixtureLanguage) => withSession(backend.port, async (client: WsTestClient) => {
    const board = await startDesign(client, boardId, language);
    for (const [address, value] of FIRST_BYTES.entries()) await read(client, board, { address, value });
    await resetAddress(client, board);
    await read(client, board, { address: 0, value: FIRST_BYTES[0] });
    assert.deepEqual(client.frames.filter((frame) => frame.verb === 'SPI-DATA'), [], 'it writes nothing');
  });

  const writeAndReadBack = (boardId: string, language: FixtureLanguage) => withSession(backend.port, async (client: WsTestClient) => {
    const board = await startDesign(client, boardId, language);
    await write(client, board, { address: 0, value: 0xa5 });
    await write(client, board, { address: 1, value: 0x3d });
    await read(client, board, { address: 2, value: FIRST_BYTES[2] });
    await resetAddress(client, board);
    await read(client, board, { address: 0, value: 0xa5 });
    await read(client, board, { address: 1, value: 0x3d });
    assert.deepEqual(writtenBytes(client.frames), [{ address: 0, value: 0xa5 }, { address: 1, value: 0x3d }]);
    assert.deepEqual(client.frames.filter(hasHint), []);
  });

  /** Runs the testbench to its end, with HELLO in the memory. */
  const runTestbench = async (client: WsTestClient, boardId: string, language: FixtureLanguage): Promise<void> => {
    const { testbench, design } = testbenchFiles(boardId, language);
    client.board(BOARDS[boardId] ?? assert.fail(boardId));
    client.sendFrame({ verb: 'WAVE', on: true });
    client.sendFrame({ verb: 'SPI', spi: { ok: true, settings: { enabled: true, pins: PINS, bytes: HELLO } } });
    client.run([testbench, design], testbench.name);
    const end = await client.until((frame) => frame.verb === 'DONE' || frame.verb === 'ERROR', WAIT_MS);
    assert.deepEqual(end, { verb: 'DONE', reason: 'completed' });
  };

  const addExclamationMark = (boardId: string, language: FixtureLanguage) => withSession(backend.port, async (client: WsTestClient) => {
    await runTestbench(client, boardId, language);
    assert.deepEqual(writtenBytes(client.frames), [EXCLAMATION_MARK]);
    const lastState = client.frames.filter((frame) => frame.verb === 'SPI-STATE').at(-1);
    assert.ok(lastState !== undefined && isOneByteCommand(SPI_WRITE, EXCLAMATION_MARK.address)(lastState), 'the ! is written last, and no hint shows');
    assert.doesNotMatch(client.frames.flatMap((frame) => (frame.verb === 'LOG' ? [frame.text] : [])).join('\n'), /warning|error/i);
  });

  /** The waveform of the testbench's run, as VCD text. */
  const waveformOf = async (language: FixtureLanguage): Promise<string> => {
    let vcd = '';
    await withSession(backend.port, async (client: WsTestClient) => {
      await runTestbench(client, 'default', language);
      const ready = client.frames.find((frame) => frame.verb === 'WAVE-READY');
      assert.ok(ready?.verb === 'WAVE-READY');
      vcd = (await fetchWave(client, ready.run)).toString();
    });
    return vcd;
  };

  for (const language of ['vhdl', 'verilog'] as const) {
    test(`the waveform has the letters and the four wires (${language})`, { skip: SKIP[language] }, async () => {
      const vcd = await waveformOf(language);
      assert.equal(charactersOf(vcdValues(vcd, 'data')), LETTERS_IN_WAVE);
      for (const wire of WIRES) assert.ok(vcdValues(vcd, wire).length > 1, `${wire} changes`);
    });
    test(`a second run of the testbench (${language}) ends as the first`, { skip: SKIP[language] }, () => withSession(backend.port, async (client: WsTestClient) => {
      await runTestbench(client, 'default', language);
      await runTestbench(client, 'default', language);
      assert.deepEqual(writtenBytes(client.frames), [EXCLAMATION_MARK, EXCLAMATION_MARK]);
    }));
  }
  for (const boardId of Object.keys(BOARDS)) {
    for (const language of ['vhdl', 'verilog'] as const) test(`the testbench for ${boardId} (${language}) writes ! after the HELLO in the memory`, { skip: SKIP[language] }, () => addExclamationMark(boardId, language));
    for (const language of ['vhdl', 'verilog'] as const) test(`${boardId} (${language}) reads the next byte at each press, and from 00 after a reset`, { skip: SKIP[language] }, () => readOnly(boardId, language));
    for (const language of ['vhdl', 'verilog'] as const) test(`${boardId} (${language}) writes the switches' byte once for each press while SW8 is on, and reads it back`, { skip: SKIP[language] }, () => writeAndReadBack(boardId, language));
  }
});
