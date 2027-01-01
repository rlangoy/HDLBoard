// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which of the design's ports the RS232 terminal connects to (docs/impl_rs232_terminal.md
 * § 7.1): the Rx pin (what the design receives) must be a 1-bit input, the Tx pin (what it
 * transmits) a 1-bit output. Finding and checking them is `devicePins.ts`'s. Pure.
 */

import type { UartPinNames } from '../uart/uartFrame.js';
import { resolvePin, type DevicePin, type PinTop } from './devicePins.js';

/** The ports to connect, as the design spells them; a pin the design lacks is undefined. */
export interface UartConnection {
  readonly rx?: string;
  readonly tx?: string;
}

export type UartResolution = { readonly ok: true; readonly connection?: UartConnection } | { readonly ok: false; readonly text: string };

const ROLES: Readonly<Record<'rx' | 'tx', Omit<DevicePin, 'name'>>> = {
  rx: { direction: 'in', text: "the RS232 terminal's Rx pin, which your design receives on", menuItem: 'Rx/Tx signals' },
  tx: { direction: 'out', text: "the RS232 terminal's Tx pin, which your design transmits on", menuItem: 'Rx/Tx signals' },
};

/** The pins of `names` among the ports of `top`, or the refusal of the first one declared the wrong way. */
export function resolveUartPins(names: UartPinNames, top: PinTop): UartResolution {
  const connection: { rx?: string; tx?: string } = {};
  for (const role of ['rx', 'tx'] as const) {
    const found = resolvePin({ ...ROLES[role], name: names[role] }, top);
    if (!found.ok) return found;
    if (found.port !== undefined) connection[role] = found.port;
  }
  return { ok: true, connection };
}
