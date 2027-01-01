// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory in both generated testbenches (docs/impl_spi_memory.md § 5): the tested model,
 * word for word, with all four pins, and nothing at all without. That it compiles and runs is
 * the integration tests' to show (integration/spi.test.ts).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { generateTestbench } from '../tbTemplate.js';
import { readFixture, repoRoot } from '../testSupport/fixture.js';
import { buildBoardTestbench } from '../verilog/testbench.js';
import { spiBenchText as verilogBench } from '../verilog/spiText.js';
import { DEFAULT_BOARD_IO } from './boardPorts.js';
import { spiBenchText as vhdlBench } from './vhdlSpiText.js';

const SPI = { cs: 'SPI_CS_N', sck: 'Spi_Sck', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
const DEFAULT_TOP_PORTS = new Set(['clock_50', 'sw', 'key_n', 'ledr', 'hex0_n', 'hex1_n', 'hex2_n', 'hex3_n', 'hex4_n', 'hex5_n']);
const SPELLINGS = new Map([['clock_50', 'CLOCK_50'], ['ledr', 'LEDR']]);

const vhdl = (spi?: typeof SPI) => generateTestbench('DE1_SoC', DEFAULT_TOP_PORTS, DEFAULT_BOARD_IO, { spi });
const verilog = (spi?: typeof SPI) => buildBoardTestbench({ top: 'echo', spellings: SPELLINGS, spi }, DEFAULT_BOARD_IO);

/** The part of a reference file that the testbench gets. */
function referenceModel(fileName: string, comment: string): string {
  const text = readFileSync(join(repoRoot(), 'docs', 'impl_files_for_spi_memory', fileName), 'utf8').replace(/\r\n/g, '\n');
  const [, rest = ''] = text.split(`  ${comment} MODEL\n`);
  return rest.split(`  ${comment} TEST BENCH`)[0]?.trimEnd() ?? '';
}

describe('the VHDL testbench with the memory', () => {
  test('has the tested model, word for word', () => {
    const model = referenceModel('spi_memory_tb.vhd', '--');
    assert.ok(model.length > 1000);
    assert.ok(vhdl(SPI).includes(model));
  });

  test('takes the file names as generics and connects the four pins', () => {
    assert.match(vhdl(SPI), /spi_seed_file    : string  := "";\n    spi_log_file     : string  := "";\n    spi_state_file   : string  := "";\n    spi_max_writes   : integer := 1000000;\n    spi_flush_commands : boolean := false\n  \);/);
    assert.match(vhdl(SPI), /spi_cs_n => spi_cs_sig,\n      spi_sck => spi_sck_sig,\n      spi_mosi => spi_mosi_sig,\n      spi_miso => spi_miso_sig\n    \)/);
  });

  test('without the memory it is the testbench it always was', () => {
    assert.equal(vhdl(), readFixture('vhdl', 'golden/hdl_board_tb.DE1_SoC.vhdl'));
  });
});

describe("the unit around a student's testbench", () => {
  test('has the tested model in VHDL', () => assert.ok(vhdlBench('my_tb', SPI).includes(referenceModel('spi_memory_tb.vhd', '--'))));
  test('has the tested model in Verilog', () => assert.ok(verilogBench('my_tb', SPI).includes(referenceModel('spi_memory_tb.v', '//'))));
  test('instantiates the testbench by its own name in VHDL', () => assert.match(vhdlBench('my_tb', SPI), /\n  my_tb : entity work\.my_tb\n/));
  test('instantiates the testbench by its own name in Verilog', () => assert.match(verilogBench('my_tb', SPI), /\n  my_tb my_tb \(\.SPI_CS_N\(spi_cs_sig\), /));
});

describe('the Verilog wrapper with the memory', () => {
  test('has the tested model, word for word', () => {
    const model = referenceModel('spi_memory_tb.v', '//');
    assert.ok(model.length > 1000);
    assert.ok(verilog(SPI).includes(model));
  });

  test('takes the file names as plusargs and connects the four pins by their spelling', () => {
    assert.match(verilog(SPI), /\$value\$plusargs\("spi_seed_file=%s", spi_seed_file\)/);
    assert.match(verilog(SPI), /\.SPI_CS_N\(spi_cs_sig\), \.Spi_Sck\(spi_sck_sig\), \.SPI_MOSI\(spi_mosi_sig\), \.SPI_MISO\(spi_miso_sig\)\);/);
  });

  test('without the memory there is no trace of it', () => {
    assert.doesNotMatch(verilog(), /spi/i);
  });
});
