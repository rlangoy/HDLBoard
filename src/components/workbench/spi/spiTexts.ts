// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the SPI Memory panel says (docs/impl_spi_memory.md § 3): the connection, the last command
 * and one hint. The guide's table (docs/spi_memory.md) has the same words. Pure.
 */

import { SPI_MEMORY_BYTES } from '../../../project/spiMemorySettings';
import type { SimStatus } from '../SimulationCard';
import { hexByte } from '../uart/uartBytes';
import { formatAddress } from '../uart/uartTable';
import type { UartConnection } from '../uart/UartTerminal';
import type { SpiPinsFrame, SpiState } from './spiFrames';
import { SPI_ROLES, type SpiPins } from './spiPinNames';

export const SPI_ADDRESS_DIGITS = 4;
const COMMAND_CLOCKS = 8;
const HEADER_CLOCKS = 24;
const COMMAND_NAMES: Readonly<Record<number, string>> = { 0x02: 'WRITE', 0x03: 'READ' };

const count = (amount: number, unit: string): string => `${amount.toLocaleString('en-US')} ${unit}${amount === 1 ? '' : 's'}`;
const isUnknownCommand = ({ command, clocks }: SpiState): boolean => clocks >= COMMAND_CLOCKS && COMMAND_NAMES[command] === undefined;

/** `2 bytes`, `1 byte and 7 bits`. */
function amountOf({ bytes, bitsLeft }: SpiState): string {
  const whole = `${count(bytes, 'byte')}${bytes === SPI_MEMORY_BYTES ? ' or more' : ''}`;
  return bitsLeft === 0 ? whole : `${whole} and ${count(bitsLeft, 'bit')}`;
}

function shortCommand({ clocks, isSelected }: SpiState): string {
  if (clocks === 0) return isSelected ? 'CS_N is low, but SCK has not moved yet' : 'CS_N went low, but SCK did not move';
  const needs = `A command needs ${HEADER_CLOCKS}`;
  return isSelected ? `${count(clocks, 'clock')} so far. ${needs}` : `CS_N went high after ${count(clocks, 'clock')}. ${needs}`;
}

/** The newest command, or undefined while there is nothing to say of one. The first row that fits applies. */
export function lastCommandText(state: SpiState | undefined): string | undefined {
  if (state === undefined || state.chipSelect === 'never high') return undefined;
  if (state.chipSelect === 'no command') return 'Ready. No command yet';
  if (isUnknownCommand(state)) return `Unknown command ${hexByte(state.command)}`;
  if (state.clocks < HEADER_CLOCKS) return shortCommand(state);
  return `${COMMAND_NAMES[state.command]} at ${formatAddress(state.address, SPI_ADDRESS_DIGITS)}, ${amountOf(state)}${state.isSelected ? ' so far' : ''}`;
}

/** The one hint to show: the first that applies. The first five stay until the next Start. */
export function hintText(state: SpiState | undefined, pins: SpiPins): string | undefined {
  if (state === undefined) return undefined;
  const hints: readonly (readonly [boolean, string])[] = [
    // Before all others, since bytes are lost.
    [state.hasTooManyWrites, 'Too many writes to show. The next Start begins with the bytes shown.'],
    [state.hasUnknownLevel, 'A signal was not 0 or 1. Is every SPI output given a value, also at reset?'],
    [state.isSckHighWhenIdle, 'SCK was high when CS_N went low. In mode 0, SCK is low when idle.'],
    [state.isMosiUnstable, `MOSI changes as SCK goes high. Change ${pins.mosi} when SCK goes low.`],
    [state.isTooFast, 'Too fast for the real chip: SCK needs at least 25 ns high and 25 ns low.'],
    [state.chipSelect === 'never high', `${pins.cs} has not been high yet. Give it the start value '1'.`],
    [isUnknownCommand(state), 'The first byte must be 02 (WRITE) or 03 (READ).'],
  ];
  return hints.find(([applies]) => applies)?.[1];
}

/** What the last Start asked of the memory. */
export type SpiRequest =
  | { readonly kind: 'off' }
  | { readonly kind: 'on'; readonly pins: SpiPins }
  /** A pin name breaks a rule: the run went ahead without the memory. */
  | { readonly kind: 'invalid'; readonly problem: string }
  /** The backend predates protocol 12. */
  | { readonly kind: 'unsupported' };

export interface SpiRunView {
  readonly status: SimStatus;
  readonly request: SpiRequest;
  /** The run's `SPI-PINS`, once it came. */
  readonly pins?: SpiPinsFrame;
  /** Why the names that the next Start uses cannot be used. */
  readonly problem?: string;
  /** The next Start connects other pins than this run has. */
  readonly pinsChanged?: boolean;
}

const REQUEST_TEXTS = { off: 'Stop and Start to connect', unsupported: 'This server has no SPI memory yet' } as const;

const notConnected = (why: string): UartConnection => ({ tone: 'warning', text: `Not connected: ${why}` });

const missingText = (names: readonly string[]): string =>
  names.length === 1 ? `${names[0]} is not in your design` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are not in your design`;

function withPins(pins: SpiPinsFrame, names: SpiPins): UartConnection {
  if (pins.cs === 'unused') return { tone: 'idle', text: 'Not connected: a testbench is running' };
  const missing = SPI_ROLES.filter((role) => pins[role] !== 'on').map((role) => names[role]);
  if (missing.length === 0) return { tone: 'connected', text: 'Connected' };
  return { ...notConnected(missingText(missing)), tooltip: 'All four ports must be in your design. Other names: ••• › SPI signals…' };
}

function runConnectionOf({ request, pins }: SpiRunView): UartConnection {
  if (request.kind === 'invalid') return notConnected(request.problem);
  if (request.kind !== 'on') return { tone: 'idle', text: REQUEST_TEXTS[request.kind] };
  return pins === undefined ? { tone: 'idle', text: 'Connecting…' } : withPins(pins, request.pins);
}

/** The status row (§ 3's table). */
export function spiConnectionOf(view: SpiRunView): UartConnection {
  const { status, problem, pinsChanged } = view;
  if (status === 'compiling') return { tone: 'idle', text: 'Starting…' };
  if (status !== 'running') return problem === undefined ? { tone: 'idle', text: 'Not running' } : notConnected(problem);
  const connection = runConnectionOf(view);
  return pinsChanged ? { ...connection, text: `${connection.text} · Signals change at the next Start` } : connection;
}

/** The console, when opening an example turned the panel on. */
export const MEMORY_TURNED_ON = 'Turned on the SPI memory (Settings › Board & I/O): this example uses it.';

/** The console, when filling the memory turned the panel on. */
export const MEMORY_ON_FOR_FILL = 'Turned on the SPI memory (Settings › Board & I/O).';

/** After a memory file was copied into the memory. */
export function filledText(name: string, { size, replacesBytes }: { size: number; replacesBytes: boolean }): string {
  const rest = size < SPI_MEMORY_BYTES ? ', and the rest is 00' : '';
  const undo = replacesBytes ? ' Until a run changes the memory, Ctrl+Z in the SPI Memory panel brings the old bytes back.' : '';
  return `The SPI memory now has the ${count(size, 'byte')} of ${name} from address 0000${rest}.${undo}`;
}

/** The console, when an opened example finds bytes in the memory. */
export const keptBytesText = (name: string): string => `The SPI memory already has bytes, so it was not filled from ${name}.`;
/** The link after `keptBytesText`. */
export const fillFromLabel = (name: string): string => `Fill it from ${name}`;

export const noBytesText = (name: string): string => `The SPI memory was not filled: ${name} has no bytes to copy.`;

/** The console at Start, when the file was changed after it filled the memory. */
export const unfilledText = (name: string): string =>
  `Your changes in ${name} are not in the SPI memory yet. Press Stop, open ${name} and press Fill SPI memory.`;

/** The console, when an opened example names other pins than the memory is connected to. */
export const exampleSpiPinsHint = (pins: SpiPins): string =>
  `This example uses SPI_CS_N, SPI_SCK, SPI_MOSI and SPI_MISO, but the SPI memory is connected to ${SPI_ROLES.map((role) => pins[role]).join(', ')}.`;

/** The link after `exampleSpiPinsHint`. */
export const USE_EXAMPLE_SPI_PINS = "Use the example's names";
