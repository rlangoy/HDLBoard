// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { DEFAULT_SPI_PINS, spiPinProblems, verilogSpiPortLines, vhdlSpiPortLines } from './spiPinNames';

const TAKEN = { board: new Set(['sw', 'ledr']), terminal: new Set(['uart_rxd']) };

describe('a pin name', () => {
  test('may be a default one', () => expect(spiPinProblems(DEFAULT_SPI_PINS, TAKEN)).toEqual({}));
  test.each([
    ['LEDR', 'LEDR is a port of the board itself'],
    ['UART_RXD', 'UART_RXD is a pin of the RS232 terminal'],
    ['spi_cs_n', 'spi_cs_n is already the CS pin'],
    ['wire', 'wire is a Verilog reserved word'],
  ])('may not be %s', (miso, problem) => expect(spiPinProblems({ ...DEFAULT_SPI_PINS, miso }, TAKEN)).toEqual({ miso: problem }));
});

describe('the port lines to copy', () => {
  test('in VHDL', () => expect(vhdlSpiPortLines(DEFAULT_SPI_PINS)).toEqual([
    'SPI_CS_N : out std_logic;', 'SPI_SCK  : out std_logic;', 'SPI_MOSI : out std_logic;', 'SPI_MISO : in  std_logic',
  ]));
  test('in Verilog', () => expect(verilogSpiPortLines(DEFAULT_SPI_PINS)).toEqual(['output SPI_CS_N,', 'output SPI_SCK,', 'output SPI_MOSI,', 'input  SPI_MISO']));
});
