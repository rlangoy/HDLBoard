// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The SPI memory's frames, as the page writes and reads them (docs/impl_spi_memory.md § 4). Pure. */

import { withoutEndZeros } from '../../../project/spiMemorySettings';
import { hexByte } from '../uart/uartBytes';
import { SPI_ROLES, type SpiPins } from './spiPinNames';

/** The memory of the next run (`SPI`). */
export interface SpiRunSettings {
  readonly enabled: boolean;
  /** With the memory off only sent for the extra-port hint. */
  readonly pins?: SpiPins;
  /** What the memory holds at the start. */
  readonly bytes: Uint8Array;
}

/** `on` has the memory's wire, `absent` is not a port of the design, `unused` is a testbench run's. */
export type SpiPinState = 'on' | 'absent' | 'unused';
export type SpiPinsFrame = Readonly<Record<keyof SpiPins, SpiPinState>>;

/** One byte of the memory. */
export interface SpiByte {
  readonly address: number;
  readonly value: number;
}

/** The last command and the hints (`SPI-STATE`, § 5.2). */
export interface SpiState {
  /** CS_N: not high yet, high with no command so far, or a command has begun. */
  readonly chipSelect: 'never high' | 'no command' | 'command';
  /** The command is still going on. */
  readonly isSelected: boolean;
  readonly command: number;
  readonly address: number;
  /** Clocks of the command and the address: 24 is all of them. */
  readonly clocks: number;
  /** Whole data bytes; stops at 65,536. */
  readonly bytes: number;
  readonly bitsLeft: number;
  readonly isTooFast: boolean;
  readonly isMosiUnstable: boolean;
  readonly isSckHighWhenIdle: boolean;
  readonly hasUnknownLevel: boolean;
  readonly hasTooManyWrites: boolean;
}

/** The memory's frames (protocol 12). */
export interface SpiClientHandlers {
  onPins(pins: SpiPinsFrame): void;
  onBytes(bytes: readonly SpiByte[]): void;
  onState(state: SpiState): void;
  /** The run was started with the memory on, but the backend predates protocol 12. */
  onUnsupported(): void;
}

const HEX_RADIX = 16;
const RUN_NUMBER = /^\d+$/;
const PIN_STATES: readonly string[] = ['on', 'absent', 'unused'];
const isPinState = (word: string): word is SpiPinState => PIN_STATES.includes(word);
const BYTE = /^([0-9A-F]{4})=([0-9A-F]{2})$/;
const STATE = /^\d{1,5}(?: \d{1,5}){11}$/;
const CHIP_SELECT = ['never high', 'no command', 'command'] as const;

/** The `SPI` frame. The zeros at the end are left out: an unused memory sends no bytes. */
export function spiFrame({ enabled, pins, bytes }: SpiRunSettings): string {
  if (!enabled) return `SPI\n${JSON.stringify({ enabled, ...pins })}`;
  return `SPI\n${JSON.stringify({ enabled, ...pins, bytes: Array.from(withoutEndZeros(bytes), hexByte).join('') })}`;
}

/** `SPI-PINS <run> <cs> <sck> <mosi> <miso>`, or undefined when it is malformed. */
export function parseSpiPins(inline: string): SpiPinsFrame | undefined {
  const [run = '', ...states] = inline.split(' ');
  if (!RUN_NUMBER.test(run) || states.length !== SPI_ROLES.length || !states.every(isPinState)) return undefined;
  const [cs, sck, mosi, miso] = states;
  return { cs, sck, mosi, miso };
}

/** `SPI-DATA 0002=21 …`, or undefined when one of its bytes is malformed. */
export function parseSpiBytes(inline: string): readonly SpiByte[] | undefined {
  const matches = inline.split(' ').map((word) => BYTE.exec(word));
  if (!matches.every((match): match is RegExpExecArray => match !== null)) return undefined;
  return matches.map(([, address, value]) => ({ address: parseInt(address, HEX_RADIX), value: parseInt(value, HEX_RADIX) }));
}

/** `SPI-STATE` and its 12 numbers, or undefined when they are malformed. */
export function parseSpiState(inline: string): SpiState | undefined {
  if (!STATE.test(inline)) return undefined;
  const [seen, selected, command, address, clocks, bytes, bitsLeft, ...hints] = inline.split(' ').map(Number);
  const chipSelect = CHIP_SELECT[seen];
  if (chipSelect === undefined) return undefined;
  const [isTooFast, isMosiUnstable, isSckHighWhenIdle, hasUnknownLevel, hasTooManyWrites] = hints.map(Boolean);
  return {
    chipSelect, isSelected: selected === 1, command, address, clocks, bytes, bitsLeft,
    isTooFast, isMosiUnstable, isSckHighWhenIdle, hasUnknownLevel, hasTooManyWrites,
  };
}
