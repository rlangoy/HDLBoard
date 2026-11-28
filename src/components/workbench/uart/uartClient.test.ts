// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The RS232 terminal's frames in the page's client (docs/impl_rs232_terminal.md § 6). */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_BOARD } from '../../../boards/boardCatalog';
import type { VhdlFile } from '../files';
import { HdlClient, parseUartPins, type UartClientHandlers, type UartRunSettings } from '../hdlClient';

/** Just enough of a WebSocket to see what the client sends and hand it what the server says. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static last: FakeSocket | undefined;
  readyState = FakeSocket.OPEN;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.last = this;
  }

  send(text: string): void {
    this.sent.push(text);
  }

  addEventListener(): void {}

  close(): void {}

  receive(text: string): void {
    this.onmessage?.({ data: text });
  }
}

const FILES: VhdlFile[] = [{ id: 'top', name: 'top.vhd', folder: 'vhdl', content: '' }];
const ON: UartRunSettings = { enabled: true, pins: { rx: 'UART_RXD', tx: 'UART_TXD' } };

function uartHandlers(): UartClientHandlers & { [K in keyof UartClientHandlers]: ReturnType<typeof vi.fn> } {
  return { onPins: vi.fn(), onSent: vi.fn(), onRefused: vi.fn(), onReceived: vi.fn(), onUnsupported: vi.fn() };
}

function clientWith(uart = uartHandlers()) {
  const client = new HdlClient('ws://test', {
    onReady: vi.fn(), onState: vi.fn(), onLog: vi.fn(), onError: vi.fn(), onRefused: vi.fn(), onDone: vi.fn(), onClosed: vi.fn(), uart,
  });
  return { client, uart };
}

const verbs = () => (FakeSocket.last?.sent ?? []).map((frame) => frame.split(/[ \n]/)[0]);

describe('the UART frame before a run', () => {
  beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket));
  afterEach(() => vi.unstubAllGlobals());

  test('goes after OPTIONS and before SYNTH-CHECK, to a backend of protocol 9', () => {
    const { client } = clientWith();
    client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: ON, synthCheck: { id: 1, top: 'top', files: ['top.vhd'] } });
    FakeSocket.last?.receive('WELCOME 9');
    expect(verbs()).toEqual(['WAVE', 'BOARD', 'OPTIONS', 'UART', 'SYNTH-CHECK', 'RUN']);
    expect(FakeSocket.last?.sent.find((frame) => frame.startsWith('UART'))).toBe('UART\n{"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}');
  });

  test('says off as plainly, with or without the names', () => {
    const { client } = clientWith();
    client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: { enabled: false } });
    FakeSocket.last?.receive('WELCOME 9');
    expect(FakeSocket.last?.sent.find((frame) => frame.startsWith('UART'))).toBe('UART\n{"enabled":false}');
  });

  test('is not sent to an older backend, which the terminal is told', () => {
    const { client, uart } = clientWith();
    client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: ON });
    FakeSocket.last?.receive('WELCOME 8');
    expect(verbs()).not.toContain('UART');
    expect(uart.onUnsupported).toHaveBeenCalledOnce();
    expect(client.uartSend(1, 1, [0x41])).toBe(false);
  });
});

describe('the terminal frames from the server', () => {
  beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket));
  afterEach(() => vi.unstubAllGlobals());

  test('reach the terminal; malformed ones do not', () => {
    const { client, uart } = clientWith();
    client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: ON });
    const socket = FakeSocket.last;
    socket?.receive('WELCOME 9');
    socket?.receive('UART-PINS 3 on absent');
    socket?.receive('UART-SENT 7 2');
    socket?.receive('UART-REFUSED 8 busy');
    socket?.receive('UART-RECV 48 F00 IDLE');
    socket?.receive('UART-PINS 3 on');
    socket?.receive('UART-REFUSED 8 full');
    socket?.receive('UART-RECV 48 zz');
    expect(uart.onPins.mock.calls).toEqual([[{ run: 3, rx: 'on', tx: 'absent' }]]);
    expect(uart.onSent.mock.calls).toEqual([[7, 2]]);
    expect(uart.onRefused.mock.calls).toEqual([[8, 'busy']]);
    expect(uart.onReceived.mock.calls).toEqual([[[{ kind: 'byte', value: 0x48 }, { kind: 'framing', value: 0 }, { kind: 'idle' }]]]);
  });

  test('a send goes out as UART-SEND with upper-case hex', () => {
    const { client } = clientWith();
    client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: ON });
    FakeSocket.last?.receive('WELCOME 9');
    expect(client.uartSend(3, 1, [0x48, 0x0d, 0xff])).toBe(true);
    expect(FakeSocket.last?.sent.at(-1)).toBe('UART-SEND 3 1 480DFF');
  });

  test('UART-PINS is read strictly', () => {
    expect(parseUartPins('12 unused unused')).toEqual({ run: 12, rx: 'unused', tx: 'unused' });
    for (const inline of ['x on on', '1 on', '1 on on on', '1 yes on']) expect(parseUartPins(inline)).toBeUndefined();
  });
});
