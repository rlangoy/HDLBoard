// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The SPI memory's frames in the page's client (docs/impl_spi_memory.md § 4). */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_BOARD } from '../../../boards/boardCatalog';
import { SPI_MEMORY_BYTES } from '../../../project/spiMemorySettings';
import { FakeSocket } from '../fakeSocket.testSupport';
import type { VhdlFile } from '../files';
import { HdlClient } from '../hdlClient';
import type { SpiRunSettings } from './spiFrames';
import { DEFAULT_SPI_PINS } from './spiPinNames';

const FILES: VhdlFile[] = [{ id: 'top', name: 'top.vhd', folder: 'vhdl', content: '' }];
const BYTES = new Uint8Array(SPI_MEMORY_BYTES);
BYTES.set([0x48, 0x00, 0x21]);
const ON: SpiRunSettings = { enabled: true, pins: DEFAULT_SPI_PINS, bytes: BYTES };

/** A run started with `spi` on a server of protocol `version`. */
function started(spi: SpiRunSettings, version: number) {
  const handlers = { onPins: vi.fn(), onBytes: vi.fn(), onState: vi.fn(), onUnsupported: vi.fn() };
  const client = new HdlClient('ws://test', {
    onReady: vi.fn(), onState: vi.fn(), onLog: vi.fn(), onError: vi.fn(), onRefused: vi.fn(), onDone: vi.fn(), onClosed: vi.fn(), spi: handlers,
  });
  client.run(FILES, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, uart: { enabled: false }, spi });
  const receive = (frame: string) => FakeSocket.last?.receive(frame);
  receive(`WELCOME ${version}`);
  return { ...handlers, receive };
}

const sent = () => FakeSocket.last?.sent ?? [];
const sentSpi = () => sent().find((frame) => frame.startsWith('SPI'));

beforeEach(() => vi.stubGlobal('WebSocket', FakeSocket));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('before a run', () => {
  test('SPI goes between UART and RUN', () => {
    started(ON, 12);
    expect(sent().map((frame) => frame.split(/[ \n]/)[0]).slice(-3)).toEqual(['UART', 'SPI', 'RUN']);
  });
  test('it has the names, and the bytes without the zeros at the end', () => {
    started(ON, 12);
    expect(sentSpi()).toBe('SPI\n{"enabled":true,"cs":"SPI_CS_N","sck":"SPI_SCK","mosi":"SPI_MOSI","miso":"SPI_MISO","bytes":"480021"}');
  });
  test('off, it has no bytes', () => {
    started({ enabled: false, bytes: BYTES }, 12);
    expect(sentSpi()).toBe('SPI\n{"enabled":false}');
  });
  test('an older server gets none', () => {
    started(ON, 11);
    expect(sentSpi()).toBeUndefined();
  });
  test('and the panel is told', () => expect(started(ON, 11).onUnsupported).toHaveBeenCalledOnce());
  test('the panel is not told when it is off', () => expect(started({ ...ON, enabled: false }, 11).onUnsupported).not.toHaveBeenCalled());
});

describe('from the server', () => {
  test('the pins', () => {
    const { receive, onPins } = started(ON, 12);
    receive('SPI-PINS 3 on on on absent');
    expect(onPins).toHaveBeenCalledWith({ cs: 'on', sck: 'on', mosi: 'on', miso: 'absent' });
  });
  test('changed bytes', () => {
    const { receive, onBytes } = started(ON, 12);
    receive('SPI-DATA 0002=21 FFFF=A5');
    expect(onBytes).toHaveBeenCalledWith([{ address: 2, value: 0x21 }, { address: 0xffff, value: 0xa5 }]);
  });
  test('the state', () => {
    const { receive, onState } = started(ON, 12);
    receive('SPI-STATE 2 0 3 16 24 2 0 1 0 0 0 0');
    expect(onState).toHaveBeenCalledWith(expect.objectContaining({ chipSelect: 'command', command: 3, address: 16, bytes: 2, isTooFast: true, isMosiUnstable: false }));
  });

  test.each([
    'SPI-PINS x on on on on', 'SPI-PINS 1 on on on', 'SPI-PINS 1 on on on yes', 'SPI-DATA 2=21', 'SPI-DATA 0002=21 zz', 'SPI-DATA ', 'SPI-STATE 1 0 2', 'SPI-STATE 3 0 0 0 0 0 0 0 0 0 0 0',
  ])('%s is dropped', (frame) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { receive, onPins, onBytes, onState } = started(ON, 12);
    receive(frame);
    expect([onPins, onBytes, onState].flatMap((handler) => handler.mock.calls)).toEqual([]);
  });
});
