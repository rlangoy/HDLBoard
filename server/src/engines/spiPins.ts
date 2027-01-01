// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which of the design's ports the SPI memory connects to (docs/impl_spi_memory.md § 6): chip
 * select, clock and MOSI are 1-bit outputs of the design, MISO a 1-bit input. Finding and
 * checking them is `devicePins.ts`'s. All four, or no memory (D11). Pure.
 */

import { SPI_ROLES, type SpiPinNames, type SpiRole } from '../spi/spiFrame.js';
import { hasPort, resolvePin, type DevicePin, type PinTop } from './devicePins.js';

/** The ports found, as the design spells them; a pin the design lacks is undefined. */
export type SpiPinsFound = { readonly [R in SpiRole]?: string };

export type SpiResolution = { readonly ok: true; readonly found?: SpiPinsFound } | { readonly ok: false; readonly text: string };

const pin = (direction: DevicePin['direction'], text: string): Omit<DevicePin, 'name'> => ({ direction, text, menuItem: 'SPI signals' });

const ROLES: Readonly<Record<SpiRole, Omit<DevicePin, 'name'>>> = {
  cs: pin('out', "the SPI memory's chip select, which your design drives"),
  sck: pin('out', "the SPI memory's clock, which your design drives"),
  mosi: pin('out', "the SPI memory's MOSI pin, which your design sends on"),
  miso: pin('in', "the SPI memory's MISO pin, which your design receives on"),
};

/** The pins of `names` among the ports of `top`, or the refusal of the first one declared the wrong way. */
export function resolveSpiPins(names: SpiPinNames, top: PinTop): SpiResolution {
  const found: { [R in SpiRole]?: string } = {};
  for (const role of SPI_ROLES) {
    const result = resolvePin({ ...ROLES[role], name: names[role] }, top);
    if (!result.ok) return result;
    if (result.port !== undefined) found[role] = result.port;
  }
  return { ok: true, found };
}

/** The unit HDLBoard writes around a testbench for the memory (§ 5). The page takes a top of this name out of the waveform, so it is no name for a student's. */
export const SPI_BENCH_UNIT = 'hdl_spi_tb';

export type SpiBenchResolution = { readonly ok: true; readonly pins?: SpiPinNames } | { readonly ok: false; readonly text: string };

/**
 * The pins of a testbench for the memory: one whose only ports are the four wires (D12). It makes
 * its own clock and presses its own buttons, so it runs to its end as a testbench without ports does.
 */
export function resolveSpiBench(names: SpiPinNames | undefined, top: PinTop): SpiBenchResolution {
  if (top.name.toLowerCase() === SPI_BENCH_UNIT) return { ok: false, text: `${top.name} is a name the simulator uses for the SPI memory; rename the testbench.` };
  const isBench = names !== undefined && top.ports.length === SPI_ROLES.length && SPI_ROLES.every((role) => hasPort(names[role], top));
  if (!isBench) return { ok: true };
  const pins = resolveSpiPins(names, top);
  return pins.ok ? { ok: true, pins: spiConnection(pins.found) } : pins;
}

/** The four ports the memory connects to, or undefined when one is missing: then there is no memory. */
export function spiConnection(found: SpiPinsFound | undefined): SpiPinNames | undefined {
  const { cs, sck, mosi, miso } = found ?? {};
  if (cs === undefined || sck === undefined || mosi === undefined || miso === undefined) return undefined;
  return { cs, sck, mosi, miso };
}
