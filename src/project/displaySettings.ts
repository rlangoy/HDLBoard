// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { isObject } from './jsonValue';
import { parsePanelOrder } from './panelOrder';
import { isPinName } from './pinName';
import { parseSpiSettings } from './spiMemorySettings';
import {
  BUTTON_BOUNCES, UART_LINE_ENDINGS, UART_SEND_MODES, UART_VIEWS,
  type BoardPanel, type ButtonBounce, type Diagnostic, type DisplaySettings, type IoDisplaySettings, type UartDisplaySettings,
} from './types';

export function defaultIoDisplaySettings(count: number): IoDisplaySettings {
  return { groupSize: null, visible: Array.from({ length: count }, (_, i) => i), visibilityCount: count, readouts: { binary: true, hexadecimal: false, decimal: false } };
}

/** Every part of this board shown, in groups of eight, and their value in hex: two digits for each byte. */
function bytesInHex(settings: IoDisplaySettings | undefined, count: number): IoDisplaySettings {
  const all = defaultIoDisplaySettings(count);
  return { ...withVisibleIndices(settings ?? all, count, all.visible), groupSize: 8, readouts: { binary: false, hexadecimal: true, decimal: false } };
}

/** `settings` with the LEDs and the switches as hex bytes. */
export function withBytesInHex(settings: DisplaySettings | undefined, counts: { leds: number; switches: number }): DisplaySettings {
  return { ...settings, leds: bytesInHex(settings?.leds, counts.leds), switches: bytesInHex(settings?.switches, counts.switches) };
}

/** Indices introduced since the selection was made start visible. */
export function visibleIndices(settings: { visible: number[]; visibilityCount?: number } | undefined, count: number): number[] {
  if (!settings) return Array.from({ length: count }, (_, i) => i);
  const previousCount = settings.visibilityCount ?? count;
  return Array.from({ length: count }, (_, i) => i).filter((i) => i >= previousCount || settings.visible.includes(i));
}

/** Replace choices for the current board while retaining choices for larger boards. */
export function withVisibleIndices<T extends { visible: number[]; visibilityCount?: number }>(settings: T, count: number, visible: number[]): T {
  return { ...settings, visible: [...visible, ...settings.visible.filter((index) => index >= count)], visibilityCount: Math.max(settings.visibilityCount ?? count, count) };
}

/** Add the old board's sizes to legacy selections before changing board shapes. */
export function withVisibilityCounts(settings: DisplaySettings | undefined, counts: { leds: number; switches: number; sevenSegment: number }): DisplaySettings | undefined {
  if (!settings) return undefined;
  const addCount = <T extends { visibilityCount?: number }>(entry: T | undefined, count: number): T | undefined =>
    entry && entry.visibilityCount === undefined ? { ...entry, visibilityCount: count } : entry;
  return { ...settings, leds: addCount(settings.leds, counts.leds), switches: addCount(settings.switches, counts.switches), sevenSegment: addCount(settings.sevenSegment, counts.sevenSegment) };
}

/** Ignore malformed optional settings while leaving the rest of the project usable. */
export function parseDisplaySettings(raw: unknown, warnings: Diagnostic[]): DisplaySettings | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    warnings.push({ severity: 'warning', message: 'Invalid displaySettings; using default display settings.' });
    return undefined;
  }
  const result: DisplaySettings = {};
  for (const kind of ['leds', 'switches'] as const) {
    const value = raw[kind];
    if (value === undefined) continue;
    if (isObject(value) && (value.groupSize === null || value.groupSize === 4 || value.groupSize === 8)
      && Array.isArray(value.visible) && value.visible.every((index: unknown) => Number.isSafeInteger(index) && (index as number) >= 0)
      && isObject(value.readouts) && ['binary', 'hexadecimal', 'decimal'].every((key) => typeof (value.readouts as Record<string, unknown>)[key] === 'boolean')) {
      result[kind] = { groupSize: value.groupSize, visible: [...new Set(value.visible as number[])], ...(validCount(value.visibilityCount) ? { visibilityCount: value.visibilityCount as number } : {}), readouts: {
        binary: value.readouts.binary as boolean, hexadecimal: value.readouts.hexadecimal as boolean, decimal: value.readouts.decimal as boolean,
      } } as IoDisplaySettings;
    } else warnings.push({ severity: 'warning', message: `Invalid displaySettings.${kind}; using default display settings.` });
  }
  if (raw.sevenSegment !== undefined) {
    const value = raw.sevenSegment;
    if (isObject(value) && Array.isArray(value.visible) && value.visible.every((index: unknown) => Number.isSafeInteger(index) && (index as number) >= 0)) {
      result.sevenSegment = { visible: [...new Set(value.visible as number[])], ...(validCount(value.visibilityCount) ? { visibilityCount: value.visibilityCount as number } : {}) };
    } else warnings.push({ severity: 'warning', message: 'Invalid displaySettings.sevenSegment; using default display settings.' });
  }
  if (raw.pushbuttons !== undefined) {
    const value = raw.pushbuttons;
    if (isObject(value) && BUTTON_BOUNCES.includes(value.bounce as ButtonBounce)) result.pushbuttons = { bounce: value.bounce as ButtonBounce };
    else warnings.push({ severity: 'warning', message: 'Invalid displaySettings.pushbuttons; the pushbuttons do not bounce.' });
  }
  if (raw.panelOrder !== undefined) {
    const panelOrder = parsePanelOrder(raw.panelOrder, warnings);
    if (panelOrder) result.panelOrder = panelOrder;
  }
  if (raw.uart !== undefined) {
    const uart = parseUartSettings(raw.uart, warnings);
    if (uart) result.uart = uart;
  }
  if (raw.spiMemory !== undefined) {
    const spiMemory = parseSpiSettings(raw.spiMemory, warnings);
    if (spiMemory) result.spiMemory = spiMemory;
  }
  return Object.keys(result).length ? result : undefined;
}

/**
 * `displaySettings.uart` (docs/impl_rs232_terminal.md § 4.7), field by field: a malformed field
 * is dropped with a warning and takes its default; the others stay. A pin that is a plain
 * identifier is kept even when the board makes it unusable: the panel says why.
 */
function parseUartSettings(raw: unknown, warnings: Diagnostic[]): UartDisplaySettings | undefined {
  if (!isObject(raw)) {
    warnings.push({ severity: 'warning', message: 'Invalid displaySettings.uart; the RS232 terminal uses its defaults.' });
    return undefined;
  }
  const result: UartDisplaySettings = {};
  const field = <K extends keyof UartDisplaySettings>(key: K, valid: (value: unknown) => value is UartDisplaySettings[K]) => {
    const value = raw[key];
    if (value === undefined) return;
    if (valid(value)) result[key] = value;
    else warnings.push({ severity: 'warning', message: `Invalid displaySettings.uart.${key}; the RS232 terminal uses its default.` });
  };
  field('rx', isPinName);
  field('tx', isPinName);
  field('view', (value): value is UartDisplaySettings['view'] => UART_VIEWS.includes(value as never));
  field('sendMode', (value): value is UartDisplaySettings['sendMode'] => UART_SEND_MODES.includes(value as never));
  field('lineEnding', (value): value is UartDisplaySettings['lineEnding'] => UART_LINE_ENDINGS.includes(value as never));
  return Object.keys(result).length ? result : undefined;
}

/** The settings with the terminal's changed; nothing left → undefined, so a default project saves nothing. */
export function withUartSettings(settings: DisplaySettings | undefined, uart: UartDisplaySettings): DisplaySettings | undefined {
  const { uart: _previous, ...others } = settings ?? {};
  const next: DisplaySettings = Object.keys(uart).length ? { ...others, uart } : others;
  return Object.keys(next).length ? next : undefined;
}

/** The settings with the RS232 terminal on its default pins, its other choices kept. */
export function withDefaultUartPins(settings: DisplaySettings | undefined): DisplaySettings | undefined {
  const { rx: _rx, tx: _tx, ...others } = settings?.uart ?? {};
  return withUartSettings(settings, others);
}

/** The settings with the Board panels in a new order, or in their own (undefined); no settings left → undefined. */
export function withPanelOrder(settings: DisplaySettings | undefined, panelOrder: BoardPanel[] | undefined): DisplaySettings | undefined {
  const { panelOrder: _previous, ...others } = settings ?? {};
  const next: DisplaySettings = panelOrder ? { ...others, panelOrder } : others;
  return Object.keys(next).length ? next : undefined;
}

/** How the pushbuttons behave in a project: `none` unless it says otherwise. */
export function buttonBounce(settings: DisplaySettings | undefined): ButtonBounce {
  return settings?.pushbuttons?.bounce ?? 'none';
}

function validCount(value: unknown): boolean { return Number.isSafeInteger(value) && (value as number) >= 0; }
