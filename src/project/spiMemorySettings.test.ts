// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The SPI memory in the project file (docs/impl_spi_memory.md § 3). */

import { describe, expect, test } from 'vitest';
import { bytesOfRows, parseSpiSettings, rowsOfBytes, SPI_MEMORY_BYTES, withDefaultSpiPins, withSpiSettings } from './spiMemorySettings';
import { parseProject, serializeProject } from './parseProject';
import { projectJson } from './testHelpers';
import type { Diagnostic, DisplaySettings } from './types';

function parsed(raw: unknown) {
  const warnings: Diagnostic[] = [];
  return { settings: parseSpiSettings(raw, warnings), warnings: warnings.map((warning) => warning.message) };
}

describe('the bytes as rows', () => {
  const memory = new Uint8Array(SPI_MEMORY_BYTES);
  memory.set([0x48, 0x69, 0x21]);
  memory[0xffff] = 0xa5;

  test('leave out zeros at the end of a row and rows of zeros', () => {
    expect(rowsOfBytes(memory)).toEqual({ '0000': '48 69 21', FFF0: `${'00 '.repeat(15)}A5` });
  });
  test('give the same memory back', () => expect(bytesOfRows(rowsOfBytes(memory))).toEqual(memory));
  test('are none for an unused memory', () => expect(rowsOfBytes(new Uint8Array(SPI_MEMORY_BYTES))).toEqual({}));
  test('are 65,536 zeros when there are none', () => expect(bytesOfRows(undefined)).toEqual(new Uint8Array(SPI_MEMORY_BYTES)));
});

describe('reading displaySettings.spiMemory', () => {
  const GOOD = { cs: 'CS', sck: 'SCLK', mosi: 'SDI', miso: 'SDO', bytes: { '0000': '48 69' } };

  test('keeps what is good', () => expect(parsed(GOOD)).toEqual({ settings: GOOD, warnings: [] }));
  test('is nothing for no settings', () => expect(parsed({})).toEqual({ settings: undefined, warnings: [] }));
  test('warns about something else than settings', () => expect(parsed('on').warnings).toHaveLength(1));

  test('drops one bad name and keeps the rest', () => expect(parsed({ ...GOOD, sck: 'a b' }).settings).toEqual({ cs: 'CS', mosi: 'SDI', miso: 'SDO', bytes: { '0000': '48 69' } }));
  test('names the field it dropped', () => expect(parsed({ ...GOOD, sck: 'a b' }).warnings).toEqual([expect.stringContaining('spiMemory.sck')]));

  test.each([
    ['an address inside a row', { '0001': '48' }],
    ['an address past the end', { '10000': '48' }],
    ['17 bytes', { '0000': '00 '.repeat(16) + '48' }],
    ['something else than hex', { '0000': '4G' }],
    ['a number', { '0000': 48 }],
    ['a list', ['48']],
    ['null', null],
    ['an address in small letters, which could name a row twice', { '00a0': '48' }],
  ])('warns about %s', (_name, bytes) => expect(parsed({ bytes })).toEqual({ settings: undefined, warnings: [expect.stringContaining('spiMemory.bytes')] }));

  test('keeps the good rows beside a bad one', () => expect(parsed({ bytes: { '0010': '21', x: '48' } }).settings).toEqual({ bytes: { '0010': '21' } }));
});

test('the project file is the same wherever among the settings the memory is', () => {
  const textWith = (displaySettings: DisplaySettings) => serializeProject({ ...parseProject(projectJson([], { version: 2 })).project, displaySettings });
  const uart = { rx: 'RX' };
  const spiMemory = { bytes: { '0000': '48' } };
  expect(textWith({ spiMemory, uart })).toBe(textWith({ uart, spiMemory }));
});

describe('changing the settings', () => {
  const bytes = { '0000': '48' };
  test('leaves the other panels alone', () => expect(withSpiSettings({ uart: { rx: 'RX' } }, { bytes })).toEqual({ uart: { rx: 'RX' }, spiMemory: { bytes } }));
  test('saves nothing for a memory at its defaults', () => expect(withSpiSettings({ spiMemory: { bytes } }, {})).toBeUndefined());
  test('the default pins keep the bytes', () => expect(withDefaultSpiPins({ spiMemory: { cs: 'CS', bytes } })).toEqual({ spiMemory: { bytes } }));
});
