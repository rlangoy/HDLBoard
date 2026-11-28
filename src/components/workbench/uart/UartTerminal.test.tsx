// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The RS232 Serial card as drawn (docs/impl_rs232_terminal.md § 4.2), and where its settings are kept (§ 4.7). */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseDisplaySettings, withUartSettings } from '../../../project/displaySettings';
import type { Diagnostic } from '../../../project/types';
import { UartTerminal, type UartTerminalProps } from './UartTerminal';
import { EMPTY_TRANSCRIPT, withReceived } from './uartTranscript';

const PROPS: UartTerminalProps = {
  connection: { tone: 'connected', text: 'Connected' },
  view: 'both',
  onViewChange: () => {},
  transcript: withReceived(EMPTY_TRANSCRIPT, [{ kind: 'byte', value: 0x48 }, { kind: 'byte', value: 0x69 }]),
  emptyText: 'Nothing received yet.',
  pins: { rx: 'UART_RXD', tx: 'UART_TXD' },
  sendMode: 'text',
  onSendModeChange: () => {},
  draft: { current: '' },
  lineEnding: 'none',
  onSend: () => true,
  onClear: () => {},
  headerAction: null,
};

const render = (props: Partial<UartTerminalProps> = {}) => renderToStaticMarkup(<UartTerminal {...PROPS} {...props} />);

describe('the RS232 Serial card', () => {
  it('names the panel and the fixed line, and the pins from the design\'s side', () => {
    const html = render();
    expect(html).toContain('RS232 Serial');
    expect(html).toContain('115200 baud · 8N1');
    expect(html).toContain('to UART_RXD');
    expect(html).toContain('from UART_TXD');
    expect(html).toContain('Connected');
  });

  it('shows Both as the ASCII pane above the HEX pane, and one pane for each other view', () => {
    const both = render();
    expect(both.indexOf('aria-label="ASCII, received from UART_TXD"')).toBeLessThan(both.indexOf('aria-label="HEX, received from UART_TXD"'));
    expect(both).toContain('<span>Hi</span>');
    expect(both).toContain('<span class="pb-uart__bytes">48 69 </span>');
    expect(render({ view: 'ascii' })).not.toContain('aria-label="HEX');
    expect(render({ view: 'hex' })).not.toContain('aria-label="ASCII');
  });

  it('counts framing errors, red and with the baud hint once there is one', () => {
    expect(render()).toContain('Framing errors: <output>0</output>');
    const bad = render({ transcript: withReceived(EMPTY_TRANSCRIPT, [{ kind: 'framing', value: 0 }]) });
    expect(bad).toContain('pb-uart__errors is-bad');
    expect(bad).toContain('<div class="pb-uart__errors-hint">Check that your design sends at 115200 baud.</div>');
  });

  it('shows what the panes say while empty', () => {
    expect(render({ transcript: EMPTY_TRANSCRIPT, emptyText: 'Start the simulation to connect the terminal.' })).toContain('Start the simulation to connect the terminal.');
  });

  it('disables Send with the reason, and shows it when there is no other news', () => {
    const html = render({ sendBlocked: 'Start the simulation to send.' });
    expect(html).toMatch(/<button type="submit" class="pb-uart__send-button" disabled="" title="Start the simulation to send.">/);
    expect(html).toContain('role="status">Start the simulation to send.</div>');
    expect(render({ sendBlocked: 'Wait for the last send to go out.', status: { tone: 'info', text: 'Sending "Hi" … 1 of 2 bytes' } })).toContain('Sending &quot;Hi&quot; … 1 of 2 bytes');
  });

  it('keeps one Tab stop per switch, on the choice made', () => {
    const html = render({ view: 'hex' });
    expect(html).toContain('role="radio" aria-checked="true" tabindex="0">HEX</button>');
    expect(html).toContain('role="radio" aria-checked="false" tabindex="-1">ASCII</button>');
  });

  it('shows the text typed before the card was collapsed', () => {
    expect(render({ draft: { current: 'AT' } })).toContain('value="AT"');
  });

  it('shows the receive limit as a red line in both panes', () => {
    const html = render({ transcript: withReceived(EMPTY_TRANSCRIPT, [{ kind: 'byte', value: 0x41 }, { kind: 'full' }]) });
    expect(html.match(/pb-uart__mark--error">Receive limit reached for this run/g)).toHaveLength(2);
  });

  it('says the line ending in the field\'s placeholder', () => {
    expect(render({ lineEnding: 'crlf' })).toContain('placeholder="Enter data to send… (+ CR+LF)"');
    expect(render({ lineEnding: 'crlf', sendMode: 'hex' })).toContain('placeholder="Enter data to send…"');
  });
});

describe('displaySettings.uart', () => {
  const parse = (uart: unknown) => {
    const warnings: Diagnostic[] = [];
    return { settings: parseDisplaySettings({ uart }, warnings)?.uart, warnings: warnings.map((w) => w.message) };
  };

  it('reads each field on its own, dropping only the malformed ones', () => {
    expect(parse({ rx: 'RsRx', tx: 'RsTx', view: 'both', sendMode: 'hex', lineEnding: 'crlf' })).toEqual({ settings: { rx: 'RsRx', tx: 'RsTx', view: 'both', sendMode: 'hex', lineEnding: 'crlf' }, warnings: [] });
    expect(parse({ rx: 'a b', tx: 'RsTx', view: 'table' })).toEqual({
      settings: { tx: 'RsTx' },
      warnings: ['Invalid displaySettings.uart.rx; the RS232 terminal uses its default.', 'Invalid displaySettings.uart.view; the RS232 terminal uses its default.'],
    });
    expect(parse('on').warnings).toEqual(['Invalid displaySettings.uart; the RS232 terminal uses its defaults.']);
  });

  it('keeps a plain name the board may refuse: the panel says why', () => {
    expect(parse({ rx: 'SW' }).settings).toEqual({ rx: 'SW' });
  });

  it('leaves nothing behind when every field is at its default', () => {
    expect(withUartSettings(undefined, {})).toBeUndefined();
    expect(withUartSettings({ uart: { view: 'hex' } }, {})).toBeUndefined();
    expect(withUartSettings({ panelOrder: ['uart', 'leds', 'sevenSegment', 'switches', 'pushbuttons'] }, { view: 'hex' })).toEqual({
      panelOrder: ['uart', 'leds', 'sevenSegment', 'switches', 'pushbuttons'],
      uart: { view: 'hex' },
    });
  });
});
