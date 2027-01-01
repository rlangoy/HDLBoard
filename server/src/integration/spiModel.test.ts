// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory's model in both languages (docs/impl_spi_memory.md § 5), each run by its own
 * test bench in docs/impl_files_for_spi_memory: they answer and report the same, command by
 * command. That the generated testbenches have these models word for word is spiText.test.ts's.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { repoRoot } from '../testSupport/fixture.js';
import { icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { makeTempDir, type TempDir } from '../testSupport/sessionDir.js';
import { compilerFlags, runtimeFlags } from '../verilog/toolPaths.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();
const TOOL_TIMEOUT_MS = 60_000;
/** `Hi`, as the server writes a run's first bytes. */
const SEED = '0 72\n1 105\n';
const SEED_FILE = 'seed.txt';
const LOG_FILE = 'log.txt';
const NO_LIMIT = 1_000_000;
/** The second group of writes crosses it. */
const LOW_LIMIT = 2;

/** What each command of the test bench reads (`got`), and the state after it: the 12 numbers, and the changes not logged yet. */
const EXPECTED = [
  'before cs is high: 0 0 0 0 0 0 0 0 0 0 0 0 0',
  'got 48', 'got 69', 'read 2: 2 0 3 0 24 2 0 0 0 0 0 0 0',
  'write 21 at 2: 2 0 2 2 24 1 0 0 0 0 0 0 0',
  'got 48', 'got 69', 'got 21', 'read back: 2 0 3 0 24 3 0 0 0 0 0 0 0',
  'wrap write: 2 0 2 65535 24 2 0 0 0 0 0 0 0',
  'got a5', 'got 3c', 'got 69', 'wrap read: 2 0 3 65535 24 3 0 0 0 0 0 0 0',
  '7 bit write: 2 0 2 5 24 0 7 0 0 0 0 0 0',
  'byte and 3 bits: 2 0 2 6 24 1 3 0 0 0 0 0 0',
  'got 00', 'got 77', 'check partials: 2 0 3 5 24 2 0 0 0 0 0 0 0',
  'command 05: 2 0 5 0 8 0 0 0 0 0 0 0 0',
  '5 clocks: 2 0 0 0 5 0 0 0 0 0 0 0 0',
  'no clocks: 2 0 0 0 0 0 0 0 0 0 0 0 0',
  'got 3c', '25 mhz: 2 0 3 0 24 1 0 1 0 0 0 0 0',
  'mosi late, with cs: 2 0 2 0 24 0 1 1 1 0 0 0 0',
  'mosi on rise: 2 0 85 0 8 0 0 1 1 0 0 0 0',
  'got 3c', 'sck idles high: 2 0 3 0 24 1 0 1 1 1 0 0 0',
  'unknown mosi: 2 0 0 0 4 0 0 1 1 1 1 0 0',
  'got 3c', 'recovers: 2 0 3 0 24 1 0 1 1 1 1 0 0',
  'unknown sck: 2 0 0 0 0 0 0 1 1 1 1 0 0',
];
const WRITES_BEFORE_THE_LIMIT = ['2 33', '.', '65535 165', '0 60', '.'];
const ALL_WRITES = [...WRITES_BEFORE_THE_LIMIT, '6 119', '.'];

const benchFile = (name: string): string => join(repoRoot(), 'docs', 'impl_files_for_spi_memory', name);

function runTool(cwd: string, tool: string, args: readonly string[]): string {
  const { status, stdout, stderr } = spawnSync(tool, args, { cwd, encoding: 'utf8', timeout: TOOL_TIMEOUT_MS });
  assert.equal(status, 0, `${tool} ${args.join(' ')}\n${stdout}${stderr}`);
  return stdout;
}

interface ModelBench {
  readonly name: string;
  readonly skip: string | false;
  readonly compile: (dir: string) => void;
  /** Runs the bench, which logs about `maxWrites` changed bytes, and gives what it printed. */
  readonly run: (dir: string, maxWrites: number) => string;
}

const GHDL_EXE = ghdl.exe ?? '';
const BENCHES: readonly ModelBench[] = [
  {
    name: 'VHDL',
    skip: ghdl.skip,
    compile: (dir) => {
      runTool(dir, GHDL_EXE, ['-a', '--std=08', benchFile('spi_memory_tb.vhd')]);
      runTool(dir, GHDL_EXE, ['-e', '--std=08', 'spi_memory_tb']);
    },
    run: (dir, maxWrites) => runTool(dir, GHDL_EXE, ['-r', '--std=08', 'spi_memory_tb', `-gspi_max_writes=${maxWrites}`]),
  },
  {
    name: 'Verilog',
    skip: icarus.skip,
    compile: (dir) => void runTool(dir, icarus.tools.iverilog, [...compilerFlags(icarus.tools), '-g2001', '-o', 'bench.vvp', benchFile('spi_memory_tb.v')]),
    run: (dir, maxWrites) => runTool(dir, icarus.tools.vvp, [...runtimeFlags(icarus.tools), 'bench.vvp', `+max=${maxWrites}`]),
  },
];

/** The bench's own lines, without the simulators' ways with spaces, capitals and their last words. */
const reportsIn = (output: string): string[] =>
  output.split(/\r?\n/).map((line) => line.trim().replace(/ +/g, ' ').toLowerCase()).filter((line) => /^got |: \d/.test(line));

for (const { name, skip, compile, run } of BENCHES) {
  describe(`the SPI memory's model in ${name}`, { skip }, () => {
    let dir: TempDir;
    before(() => {
      dir = makeTempDir('hdl-spi-model-');
      compile(dir.path);
    });
    after(() => dir.cleanup());

    /** One run from the same first bytes: what it printed, and its log. */
    const play = (maxWrites: number) => {
      writeFileSync(join(dir.path, SEED_FILE), SEED);
      writeFileSync(join(dir.path, LOG_FILE), '');
      const reports = reportsIn(run(dir.path, maxWrites));
      return { reports, log: readFileSync(join(dir.path, LOG_FILE), 'utf8').trim().split(/\r?\n/) };
    };

    test('answers each command, and reports it', () => assert.deepEqual(play(NO_LIMIT).reports, EXPECTED));
    test('logs what was written, in groups', () => assert.deepEqual(play(NO_LIMIT).log, ALL_WRITES));
    test('stops logging at the limit, after a whole group', () => assert.deepEqual(play(LOW_LIMIT).log, WRITES_BEFORE_THE_LIMIT));
    test('still holds what it no longer logs', () => assert.ok(play(LOW_LIMIT).reports.includes('got 77')));
    test('says that it stopped logging', () => assert.equal(play(LOW_LIMIT).reports.at(-1), 'unknown sck: 2 0 0 0 0 0 0 1 1 1 1 1 0'));
  });
}
