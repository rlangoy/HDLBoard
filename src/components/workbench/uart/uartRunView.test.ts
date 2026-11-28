// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The RS232 Serial card's reading of the run: § 4.2's table (docs/impl_rs232_terminal.md). */

import { describe, expect, it } from 'vitest';
import type { UartPinState } from '../hdlClient';
import { connectionOf, emptyTextOf, sendBlockedOf, type UartRunView } from './uartRunView';
import { DEFAULT_UART_PINS, uartPinProblems, verilogPortLines, vhdlPortLines } from './uartPinNames';

const ON = { kind: 'on', pins: DEFAULT_UART_PINS } as const;
const running = (rx: UartPinState, tx: UartPinState, more: Partial<UartRunView> = {}): UartRunView => ({
  status: 'running',
  request: ON,
  pins: { run: 1, rx, tx },
  idleSeen: true,
  full: false,
  pinsChanged: false,
  ...more,
});

describe('the status table', () => {
  it.each([
    [running('on', 'on'), 'connected', 'Connected', 'Nothing received yet.', undefined],
    [running('on', 'absent'), 'warning', 'Connected — UART_TXD is not in your design', 'UART_TXD is not in your design, so nothing can be received.', undefined],
    [running('absent', 'on'), 'warning', 'Connected — UART_RXD is not in your design', 'Nothing received yet.', 'UART_RXD is not in your design: nothing can be sent.'],
    [running('absent', 'absent'), 'warning', 'Not connected — neither UART_RXD nor UART_TXD is in your design', 'UART_TXD is not in your design, so nothing can be received.', 'UART_RXD is not in your design: nothing can be sent.'],
    [running('unused', 'unused'), 'idle', 'Not connected: a testbench is running', 'Not connected: a testbench is running.', 'A testbench is running: the terminal is not connected.'],
    [{ ...running('on', 'on'), status: 'stopped' }, 'idle', 'Not running', 'Start the simulation to connect the terminal.', 'Start the simulation to send.'],
    [{ ...running('on', 'on'), pins: undefined, request: { kind: 'off' } }, 'idle', 'Restart to connect', 'Stop and Start the simulation to connect the terminal.', 'Stop and Start the simulation to connect the terminal.'],
    [{ ...running('on', 'on'), pins: undefined, request: { kind: 'unsupported' } }, 'idle', 'Older server', "This server's simulator has no RS232 terminal yet.", "This server's simulator has no RS232 terminal yet."],
  ] as const)('%#: %s', (view, tone, text, empty, blocked) => {
    expect(connectionOf(view)).toMatchObject({ tone, text });
    expect(emptyTextOf(view)).toBe(empty);
    expect(sendBlockedOf(view, false)).toBe(blocked);
  });

  it('says how to fix a missing pin in the tooltip', () => {
    expect(connectionOf(running('on', 'absent')).tooltip).toBe('Add UART_TXD : out std_logic to the entity, or change the mapping under ••• › Rx/Tx signals…');
  });

  it('waits for the line to go high before saying nothing came', () => {
    expect(emptyTextOf(running('on', 'on', { idleSeen: false }))).toBe("Waiting for UART_TXD to go high — a UART line idles at '1'.");
  });

  it('adds the receive limit and a pending change of pins', () => {
    expect(connectionOf(running('on', 'on', { full: true, pinsChanged: true })).text).toBe('Connected · receive limit reached · Pins change at the next Start');
  });

  it('disables Send while the last send goes out', () => {
    expect(sendBlockedOf(running('on', 'on'), true)).toBe('Wait for the last send to go out.');
  });

  it('names the pins the run started with', () => {
    const view = running('on', 'absent', { request: { kind: 'on', pins: { rx: 'RsRx', tx: 'RsTx' } } });
    expect(connectionOf(view).text).toBe('Connected — RsTx is not in your design');
  });
});

describe('the Rx/Tx mapping', () => {
  const board = new Set(['clock_50', 'sw', 'key_n', 'ledr']);

  it('takes plain identifiers that are no board port, no reserved word, and differ', () => {
    expect(uartPinProblems(DEFAULT_UART_PINS, board)).toEqual({});
    expect(uartPinProblems({ rx: 'RsRx', tx: 'RsTx' }, board)).toEqual({});
  });

  it('says what is wrong with each pin', () => {
    expect(uartPinProblems({ rx: 'sw', tx: 'UART_TXD' }, board)).toEqual({ rx: 'sw is a port of the board itself' });
    expect(uartPinProblems({ rx: 'signal', tx: 'wire' }, board)).toEqual({ rx: 'signal is a VHDL reserved word', tx: 'wire is a Verilog reserved word' });
    expect(uartPinProblems({ rx: 'rx', tx: 'RX' }, board)).toEqual({ tx: 'RX is already the Rx pin' });
    expect(uartPinProblems({ rx: '', tx: 'a__b' }, board).rx).toMatch(/^An empty name is not a plain identifier/);
    expect(uartPinProblems({ rx: 'rst', tx: 'tx' }, board).rx).toMatch(/reserved/);
  });

  it('gives the port lines to copy, for the names typed', () => {
    expect(vhdlPortLines({ rx: 'rx', tx: 'tx' })).toEqual(['rx : in  std_logic;  -- Rx: from the terminal', 'tx : out std_logic   -- Tx: to the terminal']);
    expect(verilogPortLines({ rx: 'rx', tx: 'tx' })).toEqual(['input  rx,  // Rx: from the terminal', 'output tx   // Tx: to the terminal']);
  });
});
