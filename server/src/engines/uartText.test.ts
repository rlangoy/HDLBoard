// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's models in both generated testbenches (docs/impl_rs232_terminal.md § 5):
 * present exactly for the pins the design has, absent otherwise. That they compile and run is
 * the integration tests' to show (integration/uart.test.ts).
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_BOARD_IO } from './boardPorts.js';
import { generateTestbench } from '../tbTemplate.js';
import { buildBoardTestbench } from '../verilog/testbench.js';
import { readFixture } from '../testSupport/fixture.js';

const PORTS = new Set(['clock_50', 'key_n', 'ledr', 'uart_rxd', 'uart_txd']);
const SPELLINGS = new Map([['clock_50', 'CLOCK_50'], ['key_n', 'KEY_N'], ['ledr', 'LEDR']]);
const DEFAULT_TOP_PORTS = new Set(['clock_50', 'sw', 'key_n', 'ledr', 'hex0_n', 'hex1_n', 'hex2_n', 'hex3_n', 'hex4_n', 'hex5_n']);

const vhdl = (uart?: { rx?: string; tx?: string }) => generateTestbench('echo', PORTS, DEFAULT_BOARD_IO, { uart });
const verilog = (uart?: { rx?: string; tx?: string }) => buildBoardTestbench({ top: 'echo', spellings: SPELLINGS, uart }, DEFAULT_BOARD_IO);

describe('the VHDL testbench with the terminal', () => {
  test('both pins: the generics, the lines, the port map and both models', () => {
    const text = vhdl({ rx: 'UART_RXD', tx: 'Uart_Txd' });
    assert.match(text, /replay_file      : string  := "";\n    uart_in_file     : string  := "";\n    uart_ack_file    : string  := "";\n    uart_rx_file     : string  := "";\n    uart_max_events  : integer := 1000000\n  \);/);
    assert.match(text, /signal uart_rxd_sig : std_logic := '1';/);
    assert.match(text, /constant UART_BIT   : time := 8680556 ps;/);
    assert.match(text, /uart_rxd => uart_rxd_sig,\n      uart_txd => uart_txd_sig\n    \)/);
    assert.match(text, /uart_to_design : process/);
    assert.match(text, /uart_from_design : process/);
    assert.match(text, /for attempt in 1 to 20 loop/);
  });

  test('one pin, one model', () => {
    assert.doesNotMatch(vhdl({ rx: 'UART_RXD' }), /uart_from_design/);
    assert.doesNotMatch(vhdl({ tx: 'UART_TXD' }), /uart_to_design/);
    assert.match(vhdl({ tx: 'UART_TXD' }), /uart_txd => uart_txd_sig\n/);
  });

  test('without the terminal, or with neither pin, the testbench it always was', () => {
    const golden = readFixture('vhdl', 'golden/hdl_board_tb.DE1_SoC.vhdl');
    assert.equal(generateTestbench('DE1_SoC', DEFAULT_TOP_PORTS, DEFAULT_BOARD_IO, { uart: {} }), golden);
    assert.equal(generateTestbench('DE1_SoC', DEFAULT_TOP_PORTS, DEFAULT_BOARD_IO, { uart: undefined }), golden);
  });
});

describe('the Verilog wrapper with the terminal', () => {
  test('both pins: the lines, the plusargs, the connections by spelling and both models', () => {
    const text = verilog({ rx: 'UART_RXD', tx: 'Uart_Txd' });
    assert.match(text, /reg  uart_rxd_sig = 1'b1;/);
    assert.match(text, /localparam real UART_BIT = 8680\.556;/);
    assert.match(text, /\$value\$plusargs\("uart_in_file=%s", uart_in_file\)/);
    assert.match(text, /uart_max_events = 1000000;/);
    assert.match(text, /echo uut \(\.CLOCK_50\(clk_sig\), \.KEY_N\(key_sig\), \.LEDR\(ledr_sig\), \.UART_RXD\(uart_rxd_sig\), \.Uart_Txd\(uart_txd_sig\)\);/);
    assert.match(text, /uart_rxd_sig <= 1'b0;/, 'nonblocking drives');
    assert.match(text, /wait \(uart_txd_sig === 1'b1\);/);
    assert.ok(text.trimEnd().endsWith('endmodule'));
  });

  test('one pin, one model', () => {
    assert.doesNotMatch(verilog({ rx: 'UART_RXD' }), /uart_log\(/);
    assert.doesNotMatch(verilog({ tx: 'UART_TXD' }), /uart_write_ack/);
  });

  test('without the terminal, or with neither pin, the wrapper it always was', () => {
    assert.equal(verilog({}), verilog());
    assert.doesNotMatch(verilog(), /uart/);
  });
});
