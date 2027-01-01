// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The `SPI` frame's body (docs/impl_spi_memory.md § 4): whether the next runs have the SPI
 * memory, the design's four pins it connects to, and the bytes it starts with.
 *
 *   {"enabled":true,"cs":"SPI_CS_N","sck":"SPI_SCK","mosi":"SPI_MOSI","miso":"SPI_MISO","bytes":"4869"}
 *   {"enabled":false}        {"enabled":false,"cs":"SPI_CS_N", … }
 *
 * `bytes` is hex from address 0, the zeros at the end left out. With the memory off the names
 * are optional; they only add a hint to GHDL's extra-port warning. Like `UART`, this is a
 * security boundary: the names may reach generated HDL, so each must be a plain identifier
 * (`nameProblem`), and nothing unknown is accepted. Pure.
 */

import { nameProblem } from '../boardNames.js';
import { readFrameObject } from '../frameObject.js';
import { MAX_SPI_BODY_CHARS, SPI_MEMORY_BYTES } from './spiLimits.js';

export const SPI_ROLES = ['cs', 'sck', 'mosi', 'miso'] as const;
/** Chip select, clock, the design's output to the memory, and its input from it. */
export type SpiRole = (typeof SPI_ROLES)[number];

/** The design's port for each role. */
export type SpiPinNames = Readonly<Record<SpiRole, string>>;

export type SpiSettings =
  | { readonly enabled: true; readonly pins: SpiPinNames; readonly bytes: Uint8Array }
  | { readonly enabled: false; readonly hint?: SpiPinNames };

export type DecodedSpi = { readonly ok: true; readonly settings: SpiSettings } | { readonly ok: false; readonly reason: string };

/** A session that never got an `SPI` frame: an older page, or none sent yet. */
export const SPI_OFF: SpiSettings = { enabled: false };

const KNOWN_KEYS: ReadonlySet<string> = new Set(['enabled', ...SPI_ROLES, 'bytes']);
const HEX_BYTES = /^(?:[0-9A-Fa-f]{2})*$/;
const HEX_DIGITS_PER_BYTE = 2;

const rejected = (reason: string): DecodedSpi => ({ ok: false, reason: `SPI: ${reason}` });

const isPinNames = (names: Readonly<Record<SpiRole, unknown>>): names is SpiPinNames => SPI_ROLES.every((role) => typeof names[role] === 'string');

/** The first two pins with the same name, ignoring case. */
function repeatedName(names: readonly string[]): string | undefined {
  const lower = names.map((name) => name.toLowerCase());
  return names.find((_name, index) => lower.indexOf(lower[index] ?? '') !== index);
}

/** The four names, or why they cannot be the memory's pins; `undefined` when none is given. */
function readPins(fields: Readonly<Record<string, unknown>>): SpiPinNames | string | undefined {
  const { cs, sck, mosi, miso } = fields;
  const pins = { cs, sck, mosi, miso };
  if (Object.values(pins).every((name) => name === undefined)) return undefined;
  if (!isPinNames(pins)) return 'cs, sck, mosi and miso must all be names';
  const names = Object.values(pins);
  const problem = names.map(nameProblem).find((text) => text !== undefined);
  if (problem !== undefined) return problem;
  const repeated = repeatedName(names);
  return repeated === undefined ? pins : `two pins are the same, ${JSON.stringify(repeated)}`;
}

/** The starting bytes, or why they are not ones. */
function readBytes(bytes: unknown): Uint8Array | string {
  if (typeof bytes !== 'string' || !HEX_BYTES.test(bytes)) return 'bytes must be hex digits, two for each byte';
  if (bytes.length > SPI_MEMORY_BYTES * HEX_DIGITS_PER_BYTE) return `bytes must be at most ${SPI_MEMORY_BYTES} bytes`;
  return new Uint8Array(Buffer.from(bytes, 'hex'));
}

/** The settings with the memory on: every field is needed. */
function enabledSettings(pins: SpiPinNames | undefined, rawBytes: unknown): DecodedSpi {
  if (pins === undefined) return rejected('cs, sck, mosi and miso are required when enabled');
  const bytes = readBytes(rawBytes);
  return typeof bytes === 'string' ? rejected(bytes) : { ok: true, settings: { enabled: true, pins, bytes } };
}

export function decodeSpiBody(body: string): DecodedSpi {
  if (body.length > MAX_SPI_BODY_CHARS) return rejected(`the body is longer than ${MAX_SPI_BODY_CHARS} characters`);
  const fields = readFrameObject(body, KNOWN_KEYS);
  if (typeof fields === 'string') return rejected(fields);
  if (typeof fields.enabled !== 'boolean') return rejected('enabled must be true or false');
  const pins = readPins(fields);
  if (typeof pins === 'string') return rejected(pins);
  if (fields.enabled) return enabledSettings(pins, fields.bytes);
  return { ok: true, settings: pins === undefined ? SPI_OFF : { enabled: false, hint: pins } };
}

export function encodeSpiBody(settings: SpiSettings): string {
  if (!settings.enabled) return JSON.stringify({ enabled: false, ...settings.hint });
  return JSON.stringify({ enabled: true, ...settings.pins, bytes: Buffer.from(settings.bytes).toString('hex').toUpperCase() });
}
