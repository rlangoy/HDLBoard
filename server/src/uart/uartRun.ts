// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One run's RS232 terminal, on the backend side (docs/impl_rs232_terminal.md § 7.2): the queue
 * of bytes the testbench sends to the design's rx pin, the acknowledgement of how far it got,
 * and the log of what it received on the tx pin. Its three files carry the run number, so a
 * just-killed simulator can neither read the next run's queue nor write into its files.
 *
 * Every file call is caught: a failure here never reaches the socket or a timer. A queue that
 * could not be written is written again at the next poll; a log that could not be read is
 * read again from where it stopped.
 */

import { closeSync, constants, fstatSync, openSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerFrame, UartPinState } from '../protocol.js';
import type { UartItem } from './uartItems.js';
import { MAX_UART_RECV_ITEMS, MAX_UART_SEQ, UART_ACK_READ_BYTES, UART_FINAL_READ_BYTES, UART_LOG_READ_BYTES } from './uartLimits.js';
import { LogLines, parseAck } from './uartLog.js';

/** The run's files, relative to the session directory. */
export interface UartFileNames {
  /** The queue the testbench sends from. */
  readonly queue: string;
  /** Where the queue is written before it is renamed into place. */
  readonly queueTemp: string;
  readonly ack: string;
  readonly log: string;
}

export function uartFileNames(run: number): UartFileNames {
  return {
    queue: `uart-in-${run}.txt`,
    queueTemp: `uart-in-${run}.txt.tmp`,
    ack: `uart-ack-${run}.txt`,
    log: `uart-rx-${run}.txt`,
  };
}

/** Which pins of the design have a model this run. */
export interface UartRunPins {
  readonly rx: UartPinState;
  readonly tx: UartPinState;
}

/** Why a send was not taken (`UART-REFUSED`), or `ok`. */
export type UartSendResult = 'ok' | 'idle' | 'busy';

/** What a run's last read found (§ 6.3). */
export interface UartFinalRead {
  readonly frames: ServerFrame[];
  /** Something was left unshown: more than the read may take, a record cut short, a read that failed. */
  readonly incomplete: boolean;
}

interface Sending {
  readonly id: number;
  readonly firstSeq: number;
  readonly length: number;
  count: number;
}

interface QueuedByte {
  readonly seq: number;
  readonly value: number;
}

const ACK_BUFFER_BYTES = UART_ACK_READ_BYTES + 1;

/**
 * How the terminal's files are opened: never waiting (a FIFO where a file should be cannot
 * stall the event loop) and never through a link, where the system has the flags (not Windows).
 */
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);

/** Up to `limit` bytes of `path` from `offset`; `undefined` when it cannot be read now, empty when it does not exist yet. */
function readFrom(path: string, offset: number, limit: number): Buffer | undefined {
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

/** Received items as `UART-RECV` frames of at most MAX_UART_RECV_ITEMS each. */
function receiveFrames(items: readonly UartItem[]): ServerFrame[] {
  const frames: ServerFrame[] = [];
  for (let at = 0; at < items.length; at += MAX_UART_RECV_ITEMS) frames.push({ verb: 'UART-RECV', items: items.slice(at, at + MAX_UART_RECV_ITEMS) });
  return frames;
}

export class UartRun {
  readonly files: UartFileNames;
  private nextSeq = 1;
  private lastAck = 0;
  private sending: Sending | null = null;
  private queue: QueuedByte[] = [];
  private queueDirty = false;
  private logOffset = 0;
  private readonly lines = new LogLines();
  private malformed = 0;

  constructor(
    private readonly dir: string,
    readonly run: number,
    readonly pins: UartRunPins,
  ) {
    this.files = uartFileNames(run);
  }

  /**
   * Every file this run's models may create, as absolute paths: what is removed once it is over.
   * Only the pins with a model have files: a testbench run (`unused`) has none, so a file of
   * the same name the testbench writes itself is neither read nor removed.
   */
  get paths(): string[] {
    const { queue, queueTemp, ack, log } = this.files;
    const sending = this.pins.rx === 'on' ? [queue, queueTemp, ack] : [];
    const receiving = this.pins.tx === 'on' ? [log] : [];
    return [...sending, ...receiving].map((name) => join(this.dir, name));
  }

  /** The log, or nothing to read when the tx pin has no model. */
  private readLog(limit: number): Buffer | undefined {
    return this.pins.tx === 'on' ? readFrom(join(this.dir, this.files.log), this.logOffset, limit) : Buffer.alloc(0);
  }

  /** Log lines that were not log lines, so far: told to the server log once a run. */
  get malformedLines(): number {
    return this.malformed;
  }

  /** Takes a send for the rx pin, or says why not; the queue is written at once. */
  send(id: number, bytes: readonly number[]): UartSendResult {
    if (this.pins.rx !== 'on') return 'idle';
    if (this.sending !== null || this.nextSeq + bytes.length - 1 > MAX_UART_SEQ) return 'busy';
    this.sending = { id, firstSeq: this.nextSeq, length: bytes.length, count: 0 };
    this.queue = bytes.map((value, index) => ({ seq: this.nextSeq + index, value }));
    this.nextSeq += bytes.length;
    this.writeQueue();
    return 'ok';
  }

  /** One output poll (§ 7.2): the acknowledgement, the queue if it still needs writing, and up to 64 KiB of log. */
  poll(): ServerFrame[] {
    const sent = this.readAck();
    if (this.queueDirty) this.writeQueue();
    const log = this.readLog(UART_LOG_READ_BYTES);
    return [...sent, ...(log === undefined ? [] : this.takeLog(log))];
  }

  /**
   * The run's last read, before it is retired (§ 6.3): the acknowledgement, then at most 256 KiB
   * of the log not yet read.
   */
  finalRead(): UartFinalRead {
    const sent = this.readAck();
    const log = this.readLog(UART_FINAL_READ_BYTES);
    if (log === undefined) return { frames: sent, incomplete: true };
    const frames = [...sent, ...this.takeLog(log)];
    const more = this.readLog(1);
    return { frames, incomplete: more === undefined || more.length > 0 || this.lines.unfinished };
  }

  private takeLog(chunk: Buffer): ServerFrame[] {
    this.logOffset += chunk.length;
    const { items, malformed } = this.lines.feed(chunk.toString('latin1'));
    this.malformed += malformed;
    return receiveFrames(items);
  }

  /** A new acknowledgement: the queue shrinks, and `UART-SENT` says how far the send has got. */
  private readAck(): ServerFrame[] {
    const sending = this.sending;
    if (sending === null) return [];
    const text = readFrom(join(this.dir, this.files.ack), 0, ACK_BUFFER_BYTES);
    if (text === undefined || text.length > UART_ACK_READ_BYTES) return [];
    const ack = parseAck(text.toString('latin1'), this.lastAck, this.nextSeq - 1);
    if (ack === undefined) return [];
    this.lastAck = ack;
    this.queue = this.queue.filter((byte) => byte.seq > ack);
    this.queueDirty = true;
    const count = Math.min(sending.length, ack - sending.firstSeq + 1);
    if (count <= sending.count) return [];
    sending.count = count;
    if (count === sending.length) this.sending = null;
    return [{ verb: 'UART-SENT', id: sending.id, count }];
  }

  /**
   * Writes the queue, then renames it into place: once, never waiting. A failure is tried again
   * at the next poll. The temporary file is created new (`wx`), so nothing left at its path — a
   * FIFO, a link — is ever opened for writing.
   */
  private writeQueue(): void {
    const temp = join(this.dir, this.files.queueTemp);
    try {
      rmSync(temp, { force: true });
      writeFileSync(temp, this.queue.map(({ seq, value }) => `${seq} ${value}\n`).join(''), { flag: 'wx' });
      renameSync(temp, join(this.dir, this.files.queue));
      this.queueDirty = false;
    } catch {
      this.queueDirty = true;
    }
  }
}
