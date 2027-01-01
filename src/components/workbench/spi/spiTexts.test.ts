// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** One test for each text in the guide's table (docs/spi_memory.md, "If it does not work"), and the connection's words. */

import { describe, expect, test } from 'vitest';
import { parseSpiState, type SpiPinsFrame } from './spiFrames';
import { DEFAULT_SPI_PINS } from './spiPinNames';
import { hintText, lastCommandText, spiConnectionOf, type SpiRunView } from './spiTexts';

const stateOf = (numbers: string) => parseSpiState(numbers);
const NO_HINT = '0 0 0 0 0';

describe('Last', () => {
  test.each([
    ['CS_N not high yet', `0 0 0 0 0 0 0 ${NO_HINT}`, undefined],
    ['high, no command yet', `1 0 0 0 0 0 0 ${NO_HINT}`, 'Ready. No command yet'],
    ['no clocks', `2 0 0 0 0 0 0 ${NO_HINT}`, 'CS_N went low, but SCK did not move'],
    ['7 clocks', `2 0 0 0 7 0 0 ${NO_HINT}`, 'CS_N went high after 7 clocks. A command needs 24'],
    ['1 clock', `2 0 0 0 1 0 0 ${NO_HINT}`, 'CS_N went high after 1 clock. A command needs 24'],
    ['an unknown command', `2 0 6 0 8 0 0 ${NO_HINT}`, 'Unknown command 06'],
    ['a whole command', `2 0 3 0 24 2 0 ${NO_HINT}`, 'READ at 0000, 2 bytes'],
    ['one byte', `2 0 2 2 24 1 0 ${NO_HINT}`, 'WRITE at 0002, 1 byte'],
    ['bits left over', `2 0 3 0 24 1 7 ${NO_HINT}`, 'READ at 0000, 1 byte and 7 bits'],
    ['the whole memory', `2 0 2 65535 24 65536 0 ${NO_HINT}`, 'WRITE at FFFF, 65,536 bytes or more'],
    ['going on', `2 1 3 0 24 12 1 ${NO_HINT}`, 'READ at 0000, 12 bytes and 1 bit so far'],
    ['going on, before the address', `2 1 3 0 9 0 0 ${NO_HINT}`, '9 clocks so far. A command needs 24'],
    ['going on, no clock yet', `2 1 0 0 0 0 0 ${NO_HINT}`, 'CS_N is low, but SCK has not moved yet'],
  ])('%s', (_name, numbers, text) => expect(lastCommandText(stateOf(numbers))).toBe(text));

  test('before a run', () => expect(lastCommandText(undefined)).toBeUndefined());
});

describe('the hint', () => {
  const READ = '2 0 3 0 24 1 0';
  test.each([
    ['none when all is well', `${READ} ${NO_HINT}`, undefined],
    ['CS_N not high yet', `0 0 0 0 0 0 0 ${NO_HINT}`, "SPI_CS_N has not been high yet. Give it the start value '1'."],
    ['an unknown command', `2 0 6 0 8 0 0 ${NO_HINT}`, 'The first byte must be 02 (WRITE) or 03 (READ).'],
    ['too fast', `${READ} 1 0 0 0 0`, 'Too fast for the real chip: SCK needs at least 25 ns high and 25 ns low.'],
    ['MOSI on the rising edge', `${READ} 0 1 0 0 0`, 'MOSI changes as SCK goes high. Change SPI_MOSI when SCK goes low.'],
    ['SCK high when idle', `${READ} 0 0 1 0 0`, 'SCK was high when CS_N went low. In mode 0, SCK is low when idle.'],
    ['not 0 or 1', `${READ} 0 0 0 1 0`, 'A signal was not 0 or 1. Is every SPI output given a value, also at reset?'],
    ['too many writes', `${READ} 0 0 0 0 1`, 'Too many writes to show. The next Start begins with the bytes shown.'],
  ])('%s', (_name, numbers, text) => expect(hintText(stateOf(numbers), DEFAULT_SPI_PINS)).toBe(text));

  test('only the first that applies', () => expect(hintText(stateOf(`${READ} 1 1 1 1 0`), DEFAULT_SPI_PINS)).toContain('not 0 or 1'));
  test('lost writes before all else', () => expect(hintText(stateOf(`${READ} 1 1 1 1 1`), DEFAULT_SPI_PINS)).toContain('Too many writes'));
  test('uses the design\'s own names', () => expect(hintText(stateOf(`${READ} 0 1 0 0 0`), { ...DEFAULT_SPI_PINS, mosi: 'SDI' })).toContain('Change SDI when'));
});

describe('the connection', () => {
  const ALL_ON: SpiPinsFrame = { cs: 'on', sck: 'on', mosi: 'on', miso: 'on' };
  const UNUSED: SpiPinsFrame = { cs: 'unused', sck: 'unused', mosi: 'unused', miso: 'unused' };
  const running = (view: Partial<SpiRunView>): SpiRunView => ({ status: 'running', request: { kind: 'on', pins: DEFAULT_SPI_PINS }, ...view });

  test.each<[string, SpiRunView, string]>([
    ['stopped', running({ status: 'stopped' }), 'Not running'],
    ['stopped, with a name that cannot be used', running({ status: 'stopped', problem: 'SW is a port of the board itself' }), 'Not connected: SW is a port of the board itself'],
    ['all pins found', running({ pins: ALL_ON }), 'Connected'],
    ['renamed during the run', running({ pins: ALL_ON, pinsChanged: true }), 'Connected · Signals change at the next Start'],
    ['one missing', running({ pins: { ...ALL_ON, miso: 'absent' } }), 'Not connected: SPI_MISO is not in your design'],
    ['three missing', running({ pins: { ...ALL_ON, cs: 'absent', sck: 'absent', miso: 'absent' } }), 'Not connected: SPI_CS_N, SPI_SCK and SPI_MISO are not in your design'],
    ['a testbench', running({ pins: UNUSED }), 'Not connected: a testbench is running'],
    ['started with the panel off', running({ request: { kind: 'off' } }), 'Stop and Start to connect'],
    ['an older server', running({ request: { kind: 'unsupported' } }), 'This server has no SPI memory yet'],
  ])('%s', (_name, view, text) => expect(spiConnectionOf(view).text).toBe(text));
});
