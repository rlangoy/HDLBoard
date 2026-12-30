// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Memory files (docs/impl_hex_editor.md § 5) on the real compilers: the code the page
 * generates loads the same bytes in both languages, and a run only finds the files it was
 * sent. `tests/fixtures/memory/` holds that code; a unit test of the page keeps it so.
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { VhdlFileInput } from '../protocol.js';
import { readFixture, type FixtureDirectory } from '../testSupport/fixture.js';
import { backendOptionsFor, icarusForTests } from '../testSupport/icarus.js';
import { playBoardScenario } from '../testSupport/playScenario.js';
import { requireTool } from '../testSupport/requireTool.js';
import { startTestBackend, type TestBackend } from '../testSupport/testBackend.js';
import { startRun, withSession as withSessionOn } from '../testSupport/withSession.js';
import type { WsTestClient } from '../testSupport/WsTestClient.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();
const skip = ghdl.skip || icarus.skip;

const fixture = (directory: FixtureDirectory, name: string): VhdlFileInput => ({ name, content: readFixture(directory, name) });

const PATTERN = fixture('memory', 'pattern.hex');
/** The files of the ROM to LEDs example, the design first. */
const EXAMPLES = [
  [fixture('vhdl', 'romToLeds.vhdl'), PATTERN, fixture('vhdl', 'pattern_pkg.vhd')],
  [fixture('verilog', 'romToLeds.v'), PATTERN],
];
/** A student's own VHDL that reads the memory file with TEXTIO. */
const LOAD_HEX = fixture('memory', 'load_hex.vhd');
/** The designs that read the memory file themselves, in each language. */
const READERS = [LOAD_HEX, fixture('verilog', 'romToLeds.v')];
/** Three addresses of pattern.hex and the LEDs that show their bytes. */
const STEPS = [
  { name: 'address 0', sw: '0000000000', key: '1111', expect: { ledr: '0000000001' } },
  { name: 'address 8', sw: '0000001000', key: '1111', expect: { ledr: '0010000001' } },
  { name: 'address 9', sw: '0000001001', key: '1111', expect: { ledr: '0001000010' } },
];

const VHDL_HEAD = 'library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n';
const VHDL_ENTITY = 'entity rom is port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0)); end entity;\n';
const VHDL_BODY = 'begin\nLEDR <= "00" & pattern_mem(to_integer(unsigned(SW(3 downto 0))));\nend architecture;\n';
const VERILOG_ENDS = ['module rom (input wire [9:0] SW, output wire [9:0] LEDR);\n', "assign LEDR = {2'b00, pattern_mem[SW[3:0]]};\nendmodule\n"];

/** The generated code, pasted where its first line says. */
const generated: Readonly<Record<string, VhdlFileInput[]>> = {
  'Verilog $readmemh': [{ name: 'rom.v', content: VERILOG_ENDS.join(readFixture('memory', 'readmemh.v')) }, PATTERN],
  'the VHDL package, which needs no memory file': [
    {
      name: 'rom.vhd',
      content: `${VHDL_HEAD}use work.pattern_pkg.all;\n${VHDL_ENTITY}architecture rtl of rom is\nsignal pattern_mem : pattern_mem_t := PATTERN_DATA;\n${VHDL_BODY}`,
    },
    fixture('vhdl', 'pattern_pkg.vhd'),
    ...['one_pkg.vhd', 'short_pkg.vhd'].map((name) => fixture('memory', name)),
  ],
};

describe('memory files', { skip }, () => {
  let backend: TestBackend;

  before(async () => {
    backend = await startTestBackend({ ghdlExe: ghdl.exe ?? undefined, ...backendOptionsFor(icarus.tools) });
  });

  after(() => backend.stop());

  const withSession = (body: (client: WsTestClient) => Promise<void>) => withSessionOn(backend.port, body);

  for (const files of [...EXAMPLES, [LOAD_HEX, PATTERN]]) {
    const top = files[0]?.name ?? '';
    test(`${top} shows the bytes`, () =>
      withSession(async (client) => {
        await startRun(client, files, top);
        await playBoardScenario(client, STEPS);
      }));
  }

  for (const design of READERS) {
    test(`${design.name} does not find a file that was deleted after the last run`, () =>
      withSession(async (client) => {
        await startRun(client, [design, PATTERN], design.name);
        client.run([design], design.name);
        await client.until((frame) => /(cannot open file|unable to open)[^\n]*pattern\.hex/i.test('text' in frame ? String(frame.text) : ''));
      }));
  }

  for (const [name, files] of Object.entries(generated)) {
    test(`${name} loads the bytes`, () =>
      withSession(async (client) => {
        await startRun(client, files, files[0]?.name ?? '');
        await playBoardScenario(client, STEPS);
      }));
  }

  test('the synthesis check accepts the package', () =>
    withSession(async (client) => {
      const files = generated['the VHDL package, which needs no memory file'] ?? [];
      client.sendFrame({ verb: 'SYNTH-CHECK', id: 1, top: 'rom', files: files.map((file) => file.name) });
      await startRun(client, files, 'rom.vhd');
      const result = await client.until((frame) => frame.verb === 'SYNTH-RESULT');
      assert.ok(result.verb === 'SYNTH-RESULT' && result.outcome.kind === 'exit' && result.outcome.code === 0, JSON.stringify(result));
    }));

  test('the synthesis check finds the memory file load_hex reads', () =>
    withSession(async (client) => {
      client.sendFrame({ verb: 'SYNTH-CHECK', id: 2, top: 'romToLeds', files: [LOAD_HEX.name] });
      await startRun(client, [LOAD_HEX, PATTERN], LOAD_HEX.name);
      const result = await client.until((frame) => frame.verb === 'SYNTH-RESULT');
      assert.ok(result.verb === 'SYNTH-RESULT' && !/cannot open|not found/i.test(result.text), JSON.stringify(result));
    }));
});
