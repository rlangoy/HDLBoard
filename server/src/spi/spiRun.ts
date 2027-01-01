// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One run's SPI memory, on the backend side (docs/impl_spi_memory.md § 6): the bytes the
 * testbench starts with, the log of those the design changes, and the state of its last
 * command. Its three files carry the run number, so a just-killed simulator can neither read
 * the next run's bytes nor write into its files.
 *
 * Every file call is caught: a failure here never reaches the socket or a timer. Starting
 * bytes that could not be written stop the run, by the testbench's own message; a file that
 * could not be read is read again at the next poll.
 */

import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DevicePinState, ServerFrame } from '../protocol.js';
import { LogLines, readFrom } from '../runFiles.js';
import { SPI_ROLES, type SpiRole } from './spiFrame.js';
import { MAX_SPI_DATA_ITEMS, SPI_FINAL_READ_BYTES, SPI_LOG_READ_BYTES, SPI_MEMORY_BYTES, SPI_STATE_READ_BYTES } from './spiLimits.js';
import { parseSpiLogLine, parseStateFile, type SpiByte, type SpiState } from './spiState.js';

/** The run's files, relative to the session directory. */
export interface SpiFileNames {
  /** The bytes the memory starts with. */
  readonly seed: string;
  /** The bytes the design changed. */
  readonly log: string;
  /** The last command and the hints. */
  readonly state: string;
}

export const spiFileNames = (run: number): SpiFileNames => ({ seed: `spi-seed-${run}.txt`, log: `spi-log-${run}.txt`, state: `spi-state-${run}.txt` });

export type SpiRunPins = Readonly<Record<SpiRole, DevicePinState>>;

/** What a run's last read found. */
export interface SpiFinalRead {
  readonly frames: ServerFrame[];
  /** Bytes the design wrote were left unshown. */
  readonly incomplete: boolean;
}

/** What a run starts with. */
export interface SpiStart {
  readonly dir: string;
  readonly run: number;
  readonly pins: SpiRunPins;
  readonly bytes: Uint8Array;
}

/** One `<address> <value>` line for each byte that is not 0. */
function seedText(bytes: Uint8Array): string {
  const lines: string[] = [];
  bytes.forEach((value, address) => {
    if (value !== 0) lines.push(`${address} ${value}\n`);
  });
  return lines.join('');
}

function removeFile(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Not a file that can be removed, so not one the testbench can read either.
  }
}

/** Changed bytes as `SPI-DATA` frames of at most MAX_SPI_DATA_ITEMS each. */
function dataFrames(items: readonly SpiByte[]): ServerFrame[] {
  const frames: ServerFrame[] = [];
  for (let at = 0; at < items.length; at += MAX_SPI_DATA_ITEMS) frames.push({ verb: 'SPI-DATA', items: items.slice(at, at + MAX_SPI_DATA_ITEMS) });
  return frames;
}

export class SpiRun {
  readonly files: SpiFileNames;
  readonly run: number;
  readonly pins: SpiRunPins;
  private readonly dir: string;
  private readonly lines = new LogLines(parseSpiLogLine);
  private logOffset = 0;
  /** The changed bytes of a group whose `.` has not come yet: half a group is never shown. */
  private group: SpiByte[] = [];
  private shownState = '';
  private unlogged = 0;
  private malformed = 0;

  /**
   * Writes the starting bytes: before the simulator starts, as it reads them at once. Whatever
   * an earlier testbench left under this run's names goes first.
   */
  constructor({ dir, run, pins, bytes }: SpiStart) {
    this.dir = dir;
    this.run = run;
    this.pins = pins;
    this.files = spiFileNames(run);
    this.paths.forEach(removeFile);
    if (this.hasMemory) this.writeSeed(bytes);
  }

  /** The testbench has the memory: all four pins are in the design (D11). */
  get hasMemory(): boolean {
    return SPI_ROLES.every((role) => this.pins[role] === 'on');
  }

  /**
   * Every file of this run, as absolute paths: what is removed once it is over. A run without
   * the memory has none, so a file of the same name its testbench writes is left alone.
   */
  get paths(): string[] {
    return this.hasMemory ? Object.values(this.files).map((name: string) => join(this.dir, name)) : [];
  }

  /** Log lines that were not log lines, so far: told to the server log once a run. */
  get malformedLines(): number {
    return this.malformed;
  }

  /**
   * One output poll: up to 64 KiB of the log, and the state when it changed. The state waits
   * for the bytes of the command it tells about, or a WRITE would be told of before they show.
   */
  poll(): ServerFrame[] {
    if (!this.hasMemory) return [];
    const { state, log } = this.read(SPI_LOG_READ_BYTES);
    if (log === undefined) return [];
    const bytesShow = log.length < SPI_LOG_READ_BYTES && this.unlogged === 0;
    return [...this.takeLog(log), ...(bytesShow ? this.stateFrames(state) : [])];
  }

  /**
   * The run's last read, before it is retired. A group cut short by Stop is dropped without a
   * word: the bytes shown are then the memory as it was a moment before.
   */
  finalRead(): SpiFinalRead {
    if (!this.hasMemory) return { frames: [], incomplete: false };
    const { state, log } = this.read(SPI_FINAL_READ_BYTES);
    const frames = [...(log === undefined ? [] : this.takeLog(log)), ...this.stateFrames(state)];
    const more = this.readLog(1);
    return { frames, incomplete: log === undefined || more === undefined || more.length > 0 || this.unlogged > 0 };
  }

  /** The state first: the testbench writes the log before it, so what it tells about is then in the log. */
  private read(limit: number): { readonly state: SpiState | undefined; readonly log: Buffer | undefined } {
    const state = this.readState();
    return { state, log: this.readLog(limit) };
  }

  private writeSeed(bytes: Uint8Array): void {
    const path = join(this.dir, this.files.seed);
    try {
      writeFileSync(path, seedText(bytes));
    } catch {
      // Without the file the testbench stops the run and says so; half of it would start with other bytes.
      removeFile(path);
    }
  }

  private readLog(limit: number): Buffer | undefined {
    return readFrom(join(this.dir, this.files.log), { offset: this.logOffset, limit });
  }

  /** The bytes of every group `chunk` completes. */
  private takeLog(chunk: Buffer): ServerFrame[] {
    this.logOffset += chunk.length;
    const { items, malformed } = this.lines.feed(chunk.toString('latin1'));
    this.malformed += malformed;
    const whole: SpiByte[] = [];
    for (const item of items) this.takeItem(item, whole);
    return dataFrames(whole);
  }

  private takeItem(item: SpiByte | 'end', whole: SpiByte[]): void {
    if (item === 'end') {
      for (const byte of this.group) whole.push(byte);
      this.group = [];
    } else if (this.group.length < SPI_MEMORY_BYTES) this.group.push(item);
    // A group holds each address once: a longer one is not the testbench's.
    else this.malformed += 1;
  }

  private readState(): SpiState | undefined {
    const text = readFrom(join(this.dir, this.files.state), { offset: 0, limit: SPI_STATE_READ_BYTES });
    const state = text === undefined ? undefined : parseStateFile(text.toString('latin1'));
    this.unlogged = state?.unlogged ?? this.unlogged;
    return state;
  }

  /** `SPI-STATE` when it differs from the last one sent. */
  private stateFrames(state: SpiState | undefined): ServerFrame[] {
    if (state === undefined) return [];
    const shown = state.numbers.join(' ');
    if (shown === this.shownState) return [];
    this.shownState = shown;
    return [{ verb: 'SPI-STATE', numbers: state.numbers }];
  }
}
