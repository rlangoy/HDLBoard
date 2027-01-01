// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Reading the files a board device's model writes while it runs – the RS232 terminal's
 * (docs/impl_rs232_terminal.md § 3) and the SPI memory's (docs/impl_spi_memory.md § 2).
 * No call here throws: a file that cannot be read now is read again at the next poll.
 */

import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

/** No valid log line is this long; an unfinished one that is gets dropped. */
const MAX_LOG_LINE = 64;

/**
 * How the files are opened: never waiting (a FIFO where a file should be cannot stall the
 * event loop) and never through a link, where the system has the flags (not Windows).
 */
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);

/** Where to read, and at most how much. */
export interface ReadRange {
  readonly offset: number;
  readonly limit: number;
}

/** The bytes of `path` in `range`; `undefined` when it cannot be read now, empty when it does not exist yet. */
export function readFrom(path: string, { offset, limit }: ReadRange): Buffer | undefined {
  let fd: number;
  try {
    fd = openSync(path, READ_FLAGS);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? Buffer.alloc(0) : undefined;
  }
  try {
    // Only what a simulator's file I/O makes: a regular file.
    if (!fstatSync(fd).isFile()) return undefined;
    const buffer = Buffer.alloc(limit);
    const read = readSync(fd, buffer, 0, limit, offset);
    return buffer.subarray(0, read);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

export interface LogItems<T> {
  readonly items: readonly T[];
  /** Lines that were not log lines, dropped. */
  readonly malformed: number;
}

/**
 * A log, read piece by piece: what was read last time may end in the middle of a line, which
 * waits for its rest. An unfinished line longer than any log line is dropped up to and
 * including its next line end, so its tail can never pass for an event.
 */
export class LogLines<T> {
  private partial = '';
  /** Dropping an overlong line: everything up to its next `\n` goes too. */
  private skipping = false;

  /** `parse` reads one line, without its line end; `undefined` when it is not a log line. */
  constructor(private readonly parse: (line: string) => T | undefined) {}

  /** The items of every line `text` completes. `text` is the log's next bytes, as Latin-1. */
  feed(text: string): LogItems<T> {
    const items: T[] = [];
    let malformed = 0;
    let rest = text;
    if (this.skipping) {
      const end = rest.indexOf('\n');
      if (end < 0) return { items, malformed };
      rest = rest.slice(end + 1);
      this.skipping = false;
    }
    const lines = (this.partial + rest).split('\n');
    this.partial = lines.pop() ?? '';
    for (const raw of lines) {
      const item = this.parse(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
      if (item === undefined) malformed += 1;
      else items.push(item);
    }
    if (this.partial.length > MAX_LOG_LINE) {
      this.partial = '';
      this.skipping = true;
      malformed += 1;
    }
    return { items, malformed };
  }

  /** Whether an unfinished line is waiting: at a run's end, a record cut short. */
  get unfinished(): boolean {
    return this.partial !== '' || this.skipping;
  }
}
