// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal and the SPI memory of one board run, as both engines need them: the
 * design's ports they connect to, and what the run plan records. Pure.
 */

import type { SpiPinNames } from '../spi/spiFrame.js';
import type { UartPinNames } from '../uart/uartFrame.js';
import type { PinTop } from './devicePins.js';
import { resolveSpiPins, spiConnection, type SpiPinsFound, type SpiResolution } from './spiPins.js';
import type { RunPlan } from './types.js';
import { resolveUartPins, type UartConnection, type UartResolution } from './uartPins.js';

/** The pins' names, for the devices the run has on. */
export interface DeviceRequest {
  readonly uart?: UartPinNames;
  readonly spi?: SpiPinNames;
}

/** The design's ports found for them; absent for a device that is off. */
export interface BoardDevices {
  readonly uart?: UartConnection;
  readonly spi?: SpiPinsFound;
}

export type DeviceResolution = { readonly ok: true; readonly devices: BoardDevices } | { readonly ok: false; readonly text: string };

/** The devices' ports in `top`, or the refusal of the first pin declared the wrong way. */
export function resolveDevices({ uart, spi }: DeviceRequest, top: PinTop): DeviceResolution {
  const uartPins: UartResolution = uart === undefined ? { ok: true } : resolveUartPins(uart, top);
  if (!uartPins.ok) return uartPins;
  const spiPins: SpiResolution = spi === undefined ? { ok: true } : resolveSpiPins(spi, top);
  if (!spiPins.ok) return spiPins;
  return { ok: true, devices: { uart: uartPins.connection, spi: spiPins.found } };
}

/** The ports the testbench connects to a device, as the design spells them: no longer extra ports. */
export function devicePorts({ uart, spi }: BoardDevices): string[] {
  const names = [uart?.rx, uart?.tx, ...Object.values(spiConnection(spi) ?? {})];
  return names.filter((name) => name !== undefined);
}

/** `plan` with which pins the design has, for each device that is on. */
export function withDevices(plan: RunPlan, { uart, spi }: BoardDevices): RunPlan {
  const has = (name: string | undefined): boolean => name !== undefined;
  return {
    ...plan,
    ...(uart === undefined ? {} : { uart: { rx: has(uart.rx), tx: has(uart.tx) } }),
    ...(spi === undefined ? {} : { spi: { cs: has(spi.cs), sck: has(spi.sck), mosi: has(spi.mosi), miso: has(spi.miso) } }),
  };
}
