// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The pipe a replay writes its VCD into (docs/impl_values_at_error.md § 4.3): read as
 * it is written, so nothing of any size reaches the disk.
 *
 * - Windows: a named pipe, `\\.\pipe\hdlboard-values-<random>`, served by a `net`
 *   server that takes one connection. GHDL opens it like a file.
 * - POSIX: a FIFO in the session folder, as pacing uses. Opened by this side first, for
 *   reading and, as a keeper, for writing, both without blocking: no open ever waits for
 *   the other end, so a replay that never opens the FIFO cannot hold a thread of Node's
 *   pool. While the keeper is open the reader sees no end; closing it once the replay
 *   has exited lets the reader drain what is left and end. The reader polls, as macOS
 *   never wakes a waiting reader when the FIFO's last writer closes it.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants as fsConstants, openSync, readSync, rmSync } from 'node:fs';
import { createServer, Socket, type Server } from 'node:net';
import { join } from 'node:path';

export interface VcdPipe {
  /** What GHDL's `--vcd=` gets. */
  readonly name: string;
  /** Resolves true when everything written was read to its end; false on an error, or when closed first. */
  readonly ended: Promise<boolean>;
  /** The replay has exited: what it wrote is read to the end, then the pipe ends (on Windows it ends with its connection). */
  writerExited(): void;
  /** Ends the pipe now and removes it. */
  close(): void;
}

/** VCD is ASCII; a `character` value may be any Latin-1 one. */
const ENCODING = 'latin1';

/** A pipe for one replay; `onText` gets what arrives, in order. */
export function openVcdPipe(dir: string, onText: (text: string) => void): Promise<VcdPipe> {
  return process.platform === 'win32' ? openNamedPipe(onText) : Promise.resolve(openFifo(dir, onText));
}

/** Calls `done` once, whichever way the pipe ends first. */
function once(done: (clean: boolean) => void): (clean: boolean) => void {
  let called = false;
  return (clean) => {
    if (called) return;
    called = true;
    done(clean);
  };
}

function openNamedPipe(onText: (text: string) => void): Promise<VcdPipe> {
  const name = `\\\\.\\pipe\\hdlboard-values-${randomUUID()}`;
  let socket: Socket | undefined;
  let finish: (clean: boolean) => void = () => undefined;
  const ended = new Promise<boolean>((resolve) => {
    finish = once(resolve);
  });
  const server: Server = createServer((connection) => {
    if (socket !== undefined) {
      connection.destroy();
      return;
    }
    socket = connection;
    server.close(); // one replay, one connection
    connection.setEncoding(ENCODING);
    connection.on('data', onText);
    connection.on('close', (hadError) => finish(!hadError));
    connection.on('error', () => finish(false));
  });
  const close = () => {
    server.close();
    socket?.destroy();
    finish(false);
  };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(name, () => {
      server.off('error', reject);
      // The replay's exit says nothing here: one that connected just before it exited may not be
      // accepted yet, and its VCD is still to come. The pipe ends with its connection, or is closed
      // when the caller stops waiting for it to drain.
      resolve({ name, ended, writerExited: () => undefined, close });
    });
  });
}

let fifoCount = 0;

/** The FIFO's two ends, opened without blocking; on any failure, what was made is undone. */
function openFifoEnds(name: string): { readFd: number; keeperFd: number } {
  let readFd: number | undefined;
  try {
    execFileSync('mkfifo', [name]);
    readFd = openSync(name, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK);
    return { readFd, keeperFd: openSync(name, fsConstants.O_WRONLY | fsConstants.O_NONBLOCK) };
  } catch (error) {
    if (readFd !== undefined) closeSync(readFd);
    rmSync(name, { force: true });
    throw error;
  }
}

/** What one read of the FIFO takes at most: 16 of them before the event loop gets a turn. */
const FIFO_CHUNK_BYTES = 65_536;
const FIFO_READS_PER_TURN = 16;
/**
 * After data, an empty FIFO is read again on the next turns of the event loop, this many times,
 * before it waits: a writer blocked on a full FIFO refills it within microseconds, and a wait
 * of a millisecond per FIFO's worth (16 KiB on macOS) would slow a replay to that pace.
 */
const FIFO_SPINS = 64;
/** How long an empty FIFO then waits before it is read again, in ms: doubled while it stays empty, up to the most. */
const FIFO_IDLE_MS = 1;
const FIFO_IDLE_MAX_MS = 16;

/** A read that finds the FIFO empty while a writer still holds it. */
const isEmpty = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EAGAIN' || code === 'EWOULDBLOCK';
};

/**
 * Reads a FIFO's non-blocking end until a read returns nothing, which is the end on every
 * POSIX system: no writer is left, the keeper included. Polled, not read through a socket:
 * macOS's kqueue never tells a reader that the last writer of a FIFO closed it, so a socket
 * there never ends. `onEnd` gets true at the end, false on an error. Returns what stops it.
 */
function pollFifo(fd: number, onText: (text: string) => void, onEnd: (clean: boolean) => void): () => void {
  const chunk = Buffer.allocUnsafe(FIFO_CHUNK_BYTES);
  // Kept apart: clearImmediate given a timer unlinks it from the queue of immediates, which breaks that queue.
  let immediate: NodeJS.Immediate | undefined;
  let timeout: NodeJS.Timeout | undefined;
  let idleMs = FIFO_IDLE_MS;
  let spins = 0;
  let stopped = false;
  const poll = (): void => {
    immediate = undefined;
    timeout = undefined;
    for (let reads = 0; reads < FIFO_READS_PER_TURN; reads++) {
      let length: number;
      try {
        length = readSync(fd, chunk, 0, FIFO_CHUNK_BYTES, null);
      } catch (error) {
        if (!isEmpty(error)) return onEnd(false);
        return waitForMore();
      }
      if (length === 0) return onEnd(true);
      idleMs = FIFO_IDLE_MS;
      spins = FIFO_SPINS;
      onText(chunk.toString(ENCODING, 0, length));
      if (stopped) return;
    }
    immediate = setImmediate(poll);
  };
  const waitForMore = (): void => {
    spins--;
    if (spins >= 0) return void (immediate = setImmediate(poll));
    timeout = setTimeout(poll, idleMs);
    idleMs = Math.min(idleMs * 2, FIFO_IDLE_MAX_MS);
  };
  // The first read on the next turn: `onEnd` never comes before the caller has what stops it.
  immediate = setImmediate(poll);
  return () => {
    stopped = true;
    if (immediate !== undefined) clearImmediate(immediate);
    if (timeout !== undefined) clearTimeout(timeout);
  };
}

/** Runs `step`, a cleanup that may fail: a FIFO not removed goes with the session folder. */
function quietly(step: () => void): void {
  try {
    step();
  } catch {
    // Left for the session's teardown.
  }
}

function openFifo(dir: string, onText: (text: string) => void): VcdPipe {
  const name = join(dir, `values-${process.pid}-${++fifoCount}.vcd`);
  const { readFd, keeperFd: keeper } = openFifoEnds(name);
  let keeperFd: number | undefined = keeper;
  const closeKeeper = () => {
    if (keeperFd === undefined) return;
    quietly(() => closeSync(keeperFd as number));
    keeperFd = undefined;
  };
  let finish: (clean: boolean) => void = () => undefined;
  // Each step on its own: a timer runs this, where a throw would end the server, and `ended` must resolve.
  const ended = new Promise<boolean>((resolve) => {
    finish = once((clean) => {
      stopPolling();
      closeKeeper();
      quietly(() => closeSync(readFd));
      quietly(() => rmSync(name, { force: true }));
      resolve(clean);
    });
  });
  const stopPolling = pollFifo(readFd, onText, (clean) => finish(clean));
  return { name, ended, writerExited: closeKeeper, close: () => finish(false) };
}
