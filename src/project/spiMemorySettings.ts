// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * `displaySettings.spiMemory` (docs/impl_spi_memory.md § 3): the SPI memory's pin names and its
 * bytes. The bytes are rows of 16 by address, `{ "0000": "48 69 21" }`; zeros at the end of a row
 * and rows of only zeros are left out, so an unused memory saves nothing. Plain TypeScript.
 */

import { isObject } from './jsonValue';
import { isPinName } from './pinName';
import type { Diagnostic, DisplaySettings, SpiDisplaySettings } from './types';

/** The 23LC512's size. */
export const SPI_MEMORY_BYTES = 65_536;

const ROW_BYTES = 16;
const HEX_RADIX = 16;
const ROW_ADDRESS = /^[0-9A-F]{3}0$/;
const ROW_VALUES = /^[0-9A-F]{2}(?: [0-9A-F]{2}){0,15}$/i;
const ADDRESS_DIGITS = 4;

/** The memory's four pins. */
export const SPI_ROLES = ['cs', 'sck', 'mosi', 'miso'] as const;

type ByteRows = Readonly<Record<string, string>>;

const hex = (value: number, digits: number): string => value.toString(HEX_RADIX).toUpperCase().padStart(digits, '0');

/** The whole memory from its saved rows. */
export function bytesOfRows(rows: ByteRows | undefined): Uint8Array {
  const bytes = new Uint8Array(SPI_MEMORY_BYTES);
  for (const [address, values] of Object.entries(rows ?? {})) {
    bytes.set(values.split(' ').map((value) => parseInt(value, HEX_RADIX)), parseInt(address, HEX_RADIX));
  }
  return bytes;
}

export const isEmptyMemory = (bytes: Uint8Array): boolean => bytes.every((byte) => byte === 0);

/** `bytes` up to and with the last one that is not 00. */
export function withoutEndZeros(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  return bytes.subarray(0, end);
}

export function rowsOfBytes(bytes: Uint8Array): Record<string, string> {
  const rows: Record<string, string> = {};
  for (let address = 0; address < bytes.length; address += ROW_BYTES) {
    const row = withoutEndZeros(bytes.subarray(address, address + ROW_BYTES));
    if (row.length > 0) rows[hex(address, ADDRESS_DIGITS)] = Array.from(row, (value) => hex(value, 2)).join(' ');
  }
  return rows;
}

const isRow = ([address, values]: [string, unknown]): boolean => ROW_ADDRESS.test(address) && typeof values === 'string' && ROW_VALUES.test(values);

/** The usable rows, and whether some were not. */
function parseRows(raw: unknown = {}): { readonly rows: ByteRows; readonly broken: boolean } {
  if (!isObject(raw)) return { rows: {}, broken: true };
  const entries = Object.entries(raw);
  const usable = entries.filter(isRow) as [string, string][];
  return { rows: rowsOfBytes(bytesOfRows(Object.fromEntries(usable))), broken: usable.length < entries.length };
}

const usablePins = (raw: Readonly<Record<string, unknown>>): SpiDisplaySettings =>
  Object.fromEntries(SPI_ROLES.filter((role) => isPinName(raw[role])).map((role) => [role, raw[role]]));

/** Field by field, like the terminal's settings: what cannot be used is dropped with a warning, the rest stays. */
export function parseSpiSettings(raw: unknown, warnings: Diagnostic[]): SpiDisplaySettings | undefined {
  const warn = (message: string) => warnings.push({ severity: 'warning', message });
  if (!isObject(raw)) {
    warn('Invalid displaySettings.spiMemory; the SPI memory starts empty, with its default pins.');
    return undefined;
  }
  const unusable = SPI_ROLES.filter((role) => raw[role] !== undefined && !isPinName(raw[role]));
  for (const role of unusable) warn(`Invalid displaySettings.spiMemory.${role}; the SPI memory uses its default.`);
  const { rows, broken } = parseRows(raw.bytes);
  if (broken) warn('Some of displaySettings.spiMemory.bytes could not be read; those bytes are 00.');
  const result = { ...usablePins(raw), ...(Object.keys(rows).length > 0 ? { bytes: rows } : {}) };
  return Object.keys(result).length > 0 ? result : undefined;
}

/** The settings with the memory's changed; nothing left → undefined, so a default project saves nothing. */
export function withSpiSettings(settings: DisplaySettings | undefined, spiMemory: SpiDisplaySettings): DisplaySettings | undefined {
  const { spiMemory: _previous, ...others } = settings ?? {};
  const next: DisplaySettings = Object.keys(spiMemory).length > 0 ? { ...others, spiMemory } : others;
  return Object.keys(next).length > 0 ? next : undefined;
}

/** The settings with the memory on its default pins, its bytes kept. */
export function withDefaultSpiPins(settings: DisplaySettings | undefined): DisplaySettings | undefined {
  const bytes = settings?.spiMemory?.bytes;
  return withSpiSettings(settings, bytes === undefined ? {} : { bytes });
}
