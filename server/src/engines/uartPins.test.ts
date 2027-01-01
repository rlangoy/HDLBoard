// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Which ports the RS232 terminal connects to (docs/impl_rs232_terminal.md § 7.1). */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PortCandidate } from './devicePins.js';
import { resolveUartPins } from './uartPins.js';
import { rejectUartFileNames } from './sourceNames.js';

const PINS = { rx: 'UART_RXD', tx: 'UART_TXD' };

const vhdlPort = (name: string, direction: PortCandidate['direction'], { type = 'std_logic', width = 1 } = {}): PortCandidate => ({
  name,
  direction,
  width,
  logicType: type === 'std_logic' || type === 'std_ulogic',
  type,
  location: 'top.vhd:7:5:',
});
const verilogPort = (name: string, direction: PortCandidate['direction'], width = 1): PortCandidate => ({ name, direction, width, logicType: true });
const vhdlTop = (...ports: PortCandidate[]) => ({ name: 'top', language: 'vhdl', ports }) as const;
const verilogTop = (name: string, ...ports: PortCandidate[]) => ({ name, language: 'verilog', ports }) as const;

describe('the terminal pins', () => {
  test('both found, as the design spells them', () => {
    const top = vhdlTop(vhdlPort('CLOCK_50', 'in'), vhdlPort('uart_rxd', 'in'), vhdlPort('UART_TXD', 'out', { type: 'std_ulogic' }));
    assert.deepEqual(resolveUartPins(PINS, top), { ok: true, connection: { rx: 'uart_rxd', tx: 'UART_TXD' } });
  });

  test('a pin the design lacks is simply absent', () => {
    assert.deepEqual(resolveUartPins(PINS, vhdlTop(vhdlPort('UART_TXD', 'out'))), { ok: true, connection: { tx: 'UART_TXD' } });
    assert.deepEqual(resolveUartPins(PINS, verilogTop('top')), { ok: true, connection: {} });
  });

  test('VHDL buffer is an output; a [0:0] Verilog port is one bit', () => {
    assert.deepEqual(resolveUartPins(PINS, vhdlTop(vhdlPort('UART_TXD', 'out'))).ok, true);
    assert.deepEqual(resolveUartPins(PINS, verilogTop('top', verilogPort('UART_RXD', 'in', 1))), { ok: true, connection: { rx: 'UART_RXD' } });
  });

  test('the exact spelling wins; two that differ only in case are ambiguous', () => {
    const exact = verilogTop('top', verilogPort('uart_rxd', 'in'), verilogPort('UART_RXD', 'in'));
    assert.deepEqual(resolveUartPins(PINS, exact), { ok: true, connection: { rx: 'UART_RXD' } });
    const ambiguous = resolveUartPins({ rx: 'Uart_Rxd', tx: 'UART_TXD' }, exact);
    assert.equal(ambiguous.ok, false);
    if (!ambiguous.ok) assert.match(ambiguous.text, /`uart_rxd` and `UART_RXD` in module top differ only in case/);
  });

  test('a VHDL pin declared the wrong way is refused at its declaration, with the fix', () => {
    const cases: Array<[PortCandidate, RegExp]> = [
      [vhdlPort('UART_TXD', 'in'), /^top\.vhd:7:5:error: `UART_TXD` is an input, but it is mapped as the RS232 terminal's Tx pin.*declare it `UART_TXD : out std_logic`, or change the mapping under ••• › Rx\/Tx signals\.$/],
      [vhdlPort('UART_RXD', 'out'), /`UART_RXD` is an output, but it is mapped as the RS232 terminal's Rx pin.*`UART_RXD : in std_logic`/],
      [vhdlPort('UART_RXD', 'inout'), /is an inout/],
      [vhdlPort('UART_RXD', 'in', { type: 'std_logic_vector', width: 8 }), /is 8 bits wide.*which is one bit/],
      [vhdlPort('UART_RXD', 'in', { type: 'bit' }), /is of type bit, but the RS232 terminal's Rx pin.*must be std_logic/],
      [vhdlPort('UART_RXD', 'in', { type: 'my_logic' }), /is of type my_logic/],
    ];
    for (const [port, pattern] of cases) {
      const result = resolveUartPins(PINS, vhdlTop(port));
      assert.equal(result.ok, false, port.name);
      if (!result.ok) assert.match(result.text, pattern);
    }
  });

  test('a Verilog pin declared the wrong way names its module', () => {
    const result = resolveUartPins(PINS, verilogTop('echo', verilogPort('UART_TXD', 'in')));
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.text, /^Error: `UART_TXD` is an input, .* \(module echo\): declare it `output UART_TXD`/);
  });
});

describe('the terminal file names', () => {
  test('are refused as source names; names merely like them are not', () => {
    for (const name of ['uart-in-1.txt', 'uart-in-12.txt.tmp', 'uart-ack-3.txt', 'UART-RX-4.TXT']) assert.ok(rejectUartFileNames(name), name);
    for (const name of ['uart-rx.v', 'uart_in.vhd', 'uart-in-1.vhd', 'my-uart-rx-1.txt']) assert.equal(rejectUartFileNames(name), undefined, name);
  });
});
