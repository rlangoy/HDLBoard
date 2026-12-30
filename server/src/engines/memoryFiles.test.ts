// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { makeTempDir } from '../testSupport/sessionDir.js';
import { splitRunFiles, stageMemoryFiles } from './memoryFiles.js';

const file = (name: string, content = '') => ({ name, content });

function newDir(t: TestContext): string {
  const dir = makeTempDir('hdlboard-memory-');
  t.after(() => dir.cleanup());
  return dir.path;
}

describe('splitRunFiles', () => {
  test('keeps .hex files, in any case, out of the sources', () => {
    const { sources, memory } = splitRunFiles([file('cpu.vhd'), file('program.hex'), file('DATA.HEX')]);
    assert.deepEqual([sources.map((f) => f.name), memory.map((f) => f.name)], [['cpu.vhd'], ['program.hex', 'DATA.HEX']]);
  });
});

describe('stageMemoryFiles', () => {
  test('writes the files of the run', (t) => {
    const dir = newDir(t);
    stageMemoryFiles(dir, [file('program.hex', '41\n')]);
    assert.equal(readFileSync(join(dir, 'program.hex'), 'utf8'), '41\n');
  });

  test('removes the last run’s memory files and nothing else', (t) => {
    const dir = newDir(t);
    writeFileSync(join(dir, 'old.hex'), '00\n');
    writeFileSync(join(dir, 'cpu.vhd'), '');
    stageMemoryFiles(dir, []);
    assert.deepEqual(readdirSync(dir), ['cpu.vhd']);
  });
});
