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
 *   has exited lets the reader drain what is left and end.
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants as fsConstants, openSync, rmSync } from 'node:fs';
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

function openFifo(dir: string, onText: (text: string) => void): VcdPipe {
  const name = join(dir, `values-${process.pid}-${++fifoCount}.vcd`);
  const ends = openFifoEnds(name);
  const readFd = ends.readFd;
  let keeperFd: number | undefined = ends.keeperFd;
  const socket = new Socket({ fd: readFd, readable: true, writable: false });
  socket.setEncoding(ENCODING);
  socket.on('data', onText);
  const closeKeeper = () => {
    if (keeperFd === undefined) return;
    closeSync(keeperFd);
    keeperFd = undefined;
  };
  const ended = new Promise<boolean>((resolve) => {
    const finish = once((clean) => {
      closeKeeper();
      rmSync(name, { force: true });
      resolve(clean);
    });
    socket.on('close', (hadError) => finish(!hadError));
    socket.on('error', () => finish(false));
  });
  return { name, ended, writerExited: closeKeeper, close: () => socket.destroy() };
}
