// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, test } from 'node:test';
import { countProcesses, waitForProcessCount } from './processCount.js';

/**
 * Runs `body` while a `node` child of this process is running. Not this process itself: macOS's
 * pgrep, like FreeBSD's, never counts itself or its ancestors, and this process is its parent.
 */
async function withNodeChild(body: () => Promise<void> | void): Promise<void> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    await body();
  } finally {
    child.kill();
  }
}

describe('countProcesses', () => {
  test('sees a running node process', () =>
    withNodeChild(() => {
      assert.ok(countProcesses('node') >= 1);
    }));

  test('counts zero for a program that is not running', () => {
    assert.equal(countProcesses('no-such-program-hdlboard'), 0);
  });
});

describe('waitForProcessCount', () => {
  test('resolves at once when the count already satisfies the limit', async () => {
    await waitForProcessCount('no-such-program-hdlboard', 0, 1_000);
  });

  test('rejects, naming the program, when the count stays too high', () =>
    withNodeChild(async () => {
      await assert.rejects(waitForProcessCount('node', 0, 200), /node/);
    }));
});
