// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Rx/Tx signals dialog as drawn (docs/impl_rs232_terminal.md § 4.6). *Use defaults*,
 * *Cancel* and *Apply* are clicked in the browser test (§ 10.4); here: what it shows for a
 * mapping, and that *Apply* waits until both names can be used.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UartPinsDialog } from './UartPinsDialog';
import type { UartPins } from './uartPinNames';

const BOARD = new Set(['clock_50', 'sw', 'key', 'ledr']);
const render = (pins: UartPins) => renderToStaticMarkup(<UartPinsDialog pins={pins} boardPorts={BOARD} onCancel={() => {}} onApply={() => {}} />);

describe('the Rx/Tx signals dialog', () => {
  it('labels each pin with its direction and shows the port lines to copy', () => {
    const html = render({ rx: 'RsRx', tx: 'RsTx' });
    expect(html).toContain('<strong>Rx</strong> — your design&#x27;s receive pin (input)');
    expect(html).toContain('<strong>Tx</strong> — your design&#x27;s transmit pin (output)');
    expect(html).toContain('RsRx : in  std_logic;  -- Rx: from the terminal');
    expect(html).toContain('output RsTx   // Tx: to the terminal');
    expect(html).toMatch(/<button type="submit">Apply<\/button>/);
    expect(html).not.toContain('role="alert"');
  });

  it.each([
    [{ rx: 'SW', tx: 'UART_TXD' }, 'SW is a port of the board itself'],
    [{ rx: 'UART_RXD', tx: 'uart_rxd' }, 'uart_rxd is already the Rx pin'],
    [{ rx: '', tx: 'UART_TXD' }, 'An empty name is not a plain identifier'],
    [{ rx: 'UART_RXD', tx: 'signal' }, 'signal is a VHDL reserved word'],
    [{ rx: 'wire', tx: 'UART_TXD' }, 'wire is a Verilog reserved word'],
  ])('keeps Apply disabled for %o and says why', (pins, message) => {
    const html = render(pins);
    expect(html).toMatch(/<button type="submit" disabled="">Apply<\/button>/);
    expect(html).toContain(message);
    expect(html).toContain('aria-invalid="true"');
  });
});
