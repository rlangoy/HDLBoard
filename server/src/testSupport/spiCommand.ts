// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { ServerFrame } from '../protocol.js';
import type { SpiByte } from '../spi/spiState.js';

/** The SPI memory's commands. */
export const SPI_WRITE = 2;
export const SPI_READ = 3;

const COMMAND_BEGUN = 2;
const NOT_SELECTED = 0;
const HEADER_CLOCKS = 24;
const ONE_BYTE = 1;
const NO_BITS_LEFT = 0;
const NO_HINTS = [0, 0, 0, 0, 0];

/** The bytes a design wrote, in the order the frames tell of them. */
export const writtenBytes = (frames: readonly ServerFrame[]): SpiByte[] => frames.flatMap((frame) => (frame.verb === 'SPI-DATA' ? [...frame.items] : []));

/** Whether a frame tells of a signal that a real chip would not accept. */
export const hasHint = (frame: ServerFrame): boolean => frame.verb === 'SPI-STATE' && frame.numbers.slice(-NO_HINTS.length).some((hint) => hint !== 0);

/** Whether a frame tells of a finished `command` of one byte at `address`, without a hint. */
export function isOneByteCommand(command: number, address: number): (frame: ServerFrame) => boolean {
  const expected = [COMMAND_BEGUN, NOT_SELECTED, command, address, HEADER_CLOCKS, ONE_BYTE, NO_BITS_LEFT, ...NO_HINTS].join();
  return (frame) => frame.verb === 'SPI-STATE' && frame.numbers.join() === expected;
}
