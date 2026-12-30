// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { missingMemoryWarnings } from './missingMemory';

const file = (name: string, content = '') => ({ name, content });
const vhdl = file('cpu.vhd', 'signal m : t := load_hex("program.hex"); -- not "old.hex"');

describe('missingMemoryWarnings', () => {
  test('nothing to say when the file is there', () => expect(missingMemoryWarnings([vhdl, file('program.hex')])).toEqual([]));

  test('names the file, once, and where to get one', () => {
    const twice = file('cpu.v', '$readmemh("program.hex", a); // "old.hex"\n$readmemh("program.hex", b);');
    expect(missingMemoryWarnings([twice])).toEqual(['cpu.v reads "program.hex", which is not in the project. Add it with New File › Memory, or upload it.']);
  });
  test('lists what the project has', () => expect(missingMemoryWarnings([vhdl, file('data.hex')])[0]).toContain('The project has data.hex.'));
  test.each(['Program.hex', 'C:/hdl/program.hex'])('a wrong case or a path: %s', (written) => {
    expect(missingMemoryWarnings([file('a.v', `$readmemh("${written}", m);`), file('program.hex')])[0]).toContain('Write "program.hex"');
  });
  test('a read beside a message still counts', () => {
    expect(missingMemoryWarnings([file('a.v', '$readmemh("in.hex", m); $display("loaded");')])).toHaveLength(1);
  });
  test.each(['/* $readmemh("old.hex", m); */', '$writememh("out.hex", m);', '$display("see out.hex");', 'report "out.hex";'])('a file the design writes or only mentions: %s', (code) => {
    expect(missingMemoryWarnings([file('a.v', code)])).toEqual([]);
  });
});
