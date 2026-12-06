// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The pipe a replay writes its VCD into (vcdPipe.ts), written by another process as GHDL
 * writes it: everything arrives, in order, and the pipe ends once the writer has exited.
 * On macOS a FIFO's reader is never woken when its last writer closes it; these tests
 * run on the macOS workflow too.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { openVcdPipe, type VcdPipe } from './vcdPipe.js';

/** Far longer than any write here takes: a writer still blocked then is a pipe nobody reads. */
const WRITER_TIMEOUT_MS = 10_000;
/** Far less than the 5 s a replay waits for its pipe to drain. */
const END_WITHIN_MS = 3000;

/** Runs `script` as another process, with `args`, and resolves to its exit code; null when it was killed or did not start. */
function runWriter(script: string, args: readonly string[]): Promise<number | null> {
  const child = spawn(process.execPath, ['-e', script, ...args], { stdio: 'ignore' });
  return new Promise((resolve) => {
    const killer = setTimeout(() => child.kill('SIGKILL'), WRITER_TIMEOUT_MS);
    const done = (code: number | null) => {
      clearTimeout(killer);
      resolve(code);
    };
    child.on('exit', (code) => done(code));
    child.on('error', () => done(null));
  });
}

/** Writes `text` (Latin-1) into the pipe at `name`, as another process, and exits. */
const writeFrom = (name: string, text: string): Promise<number | null> =>
  runWriter('require("node:fs").writeFileSync(process.argv[1], Buffer.from(process.argv[2], "base64"))', [name, Buffer.from(text, 'latin1').toString('base64')]);

/** A VCD of `count` value changes. */
const longVcd = (count: number): string => Array.from({ length: count }, (_, index) => `#${index}\nb${(index % 1024).toString(2)} !\n`).join('');

/** Writes `longVcd(count)` into the pipe at `name`: the writer makes it from this source, as no command line holds megabytes. */
const writeLong = (name: string, count: number): Promise<number | null> =>
  runWriter(`require("node:fs").writeFileSync(process.argv[1], (${longVcd.toString()})(Number(process.argv[2])), "latin1")`, [name, String(count)]);

/** Resolves to 'timeout' when `promise` takes longer than `ms`. */
const within = <T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  Promise.race([promise, new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), ms).unref())]);

/** Runs `body` with a pipe and the text it got so far; the pipe is closed however `body` ends. */
async function withPipe(dir: string, body: (pipe: VcdPipe, text: () => string) => Promise<void>): Promise<void> {
  const chunks: string[] = [];
  const pipe = await openVcdPipe(dir, (chunk) => chunks.push(chunk));
  try {
    await body(pipe, () => chunks.join(''));
  } finally {
    pipe.close();
  }
}

describe('the pipe a replay writes its VCD into', () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'hdlboard-vcdpipe-'));
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('gets what the writer wrote, and ends once it has exited', () =>
    withPipe(dir, async (pipe, text) => {
      const vcd = "$timescale 1 fs $end\n#0\nb1010 !\ns'é' #\n#30000000\n";
      assert.equal(await writeFrom(pipe.name, vcd), 0);
      pipe.writerExited();
      assert.equal(await within(pipe.ended, END_WITHIN_MS), true);
      assert.equal(text(), vcd);
    }));

  test('gets several megabytes whole and in order, more than the pipe holds at once', () =>
    withPipe(dir, async (pipe, text) => {
      const count = 200_000;
      const vcd = longVcd(count);
      assert.ok(vcd.length > 2_000_000);
      assert.equal(await writeLong(pipe.name, count), 0);
      pipe.writerExited();
      assert.equal(await within(pipe.ended, END_WITHIN_MS), true);
      assert.equal(text().length, vcd.length);
      assert.equal(text(), vcd);
    }));

  test('a second pipe in the same process is read too', () =>
    withPipe(dir, async (pipe, text) => {
      assert.equal(await writeFrom(pipe.name, '#0\n'), 0);
      pipe.writerExited();
      assert.equal(await within(pipe.ended, END_WITHIN_MS), true);
      assert.equal(text(), '#0\n');
    }));

  test('a FIFO ends when the replay exited without opening it, and is removed', { skip: process.platform === 'win32' && 'a named pipe ends with its connection' }, () =>
    withPipe(dir, async (pipe, text) => {
      pipe.writerExited();
      assert.equal(await within(pipe.ended, END_WITHIN_MS), true);
      assert.equal(text(), '');
      assert.equal(existsSync(pipe.name), false);
    }));

  test('closed before it ends, it ends unclean', () =>
    withPipe(dir, async (pipe) => {
      pipe.close();
      assert.equal(await within(pipe.ended, END_WITHIN_MS), false);
      if (process.platform !== 'win32') assert.equal(existsSync(pipe.name), false);
    }));
});
