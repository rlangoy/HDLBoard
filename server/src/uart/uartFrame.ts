// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The `UART` frame's body (docs/impl_rs232_terminal.md § 6.1): whether the next runs have the
 * RS232 terminal, and the design's two pins it connects to.
 *
 *   {"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}
 *   {"enabled":false}                 {"enabled":false,"rx":"UART_RXD","tx":"UART_TXD"}
 *
 * With the terminal off the names are optional; they only add a hint to GHDL's extra-port
 * warning (§ 4.8). Like `BOARD`, this is a security boundary: the names may reach generated
 * HDL, so each must be a plain identifier (`nameProblem`), and nothing unknown is accepted.
 * Pure.
 */

import { nameProblem } from '../boardNames.js';
import { MAX_UART_BODY_CHARS } from './uartLimits.js';

/** The design's receive input (what the terminal sends arrives on it) and transmit output. */
export interface UartPinNames {
  readonly rx: string;
  readonly tx: string;
}

export type UartSettings =
  | { readonly enabled: true; readonly pins: UartPinNames }
  | { readonly enabled: false; readonly hint?: UartPinNames };

export type DecodedUart = { readonly ok: true; readonly settings: UartSettings } | { readonly ok: false; readonly reason: string };

/** A session that never got a `UART` frame: an older page, or none sent yet. */
export const UART_OFF: UartSettings = { enabled: false };

const KNOWN_KEYS: ReadonlySet<string> = new Set(['enabled', 'rx', 'tx']);

const rejected = (reason: string): DecodedUart => ({ ok: false, reason: `UART: ${reason}` });

/** The two names, or why they cannot be the terminal's pins; `undefined` when neither is given. */
function readPins(rx: unknown, tx: unknown): UartPinNames | string | undefined {
  if (rx === undefined && tx === undefined) return undefined;
  if (typeof rx !== 'string' || typeof tx !== 'string') return 'rx and tx must both be names';
  const problem = nameProblem(rx) ?? nameProblem(tx);
  if (problem !== undefined) return problem;
  if (rx.toLowerCase() === tx.toLowerCase()) return `rx and tx are the same pin, ${JSON.stringify(rx)}`;
  return { rx, tx };
}

/** The body's object, or why it is not one with only the known fields. */
function readObject(body: string): Record<string, unknown> | string {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return 'the body is not valid JSON';
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'the body must be an object';
  const unknown = Object.keys(value).find((key) => !KNOWN_KEYS.has(key));
  return unknown === undefined ? (value as Record<string, unknown>) : `unknown field ${JSON.stringify(unknown)}`;
}

export function decodeUartBody(body: string): DecodedUart {
  if (body.length > MAX_UART_BODY_CHARS) return rejected(`the body is longer than ${MAX_UART_BODY_CHARS} characters`);
  const fields = readObject(body);
  if (typeof fields === 'string') return rejected(fields);
  if (typeof fields.enabled !== 'boolean') return rejected('enabled must be true or false');
  const pins = readPins(fields.rx, fields.tx);
  if (typeof pins === 'string') return rejected(pins);
  if (!fields.enabled) return { ok: true, settings: pins === undefined ? UART_OFF : { enabled: false, hint: pins } };
  return pins === undefined ? rejected('rx and tx are required when enabled') : { ok: true, settings: { enabled: true, pins } };
}

export function encodeUartBody(settings: UartSettings): string {
  const pins = settings.enabled ? settings.pins : settings.hint;
  return JSON.stringify(pins === undefined ? { enabled: settings.enabled } : { enabled: settings.enabled, rx: pins.rx, tx: pins.tx });
}
