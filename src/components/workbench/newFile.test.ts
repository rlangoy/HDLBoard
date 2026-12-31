// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { freeUntitledName, memoryFileName, memoryFileNameError, newFileContent, newFileName, newFileNameError, suggestedMemoryName } from './newFile';
import { DEFAULT_BOARD } from '../../boards/boardCatalog';

describe('newFileName', () => {
  test('adds the extension of the chosen language', () => {
    expect(newFileName('counter', 'vhdl')).toBe('counter.vhd');
    expect(newFileName('counter', 'verilog')).toBe('counter.v');
  });

  test('replaces a typed extension with the chosen language', () => {
    expect(newFileName(' counter.v ', 'vhdl')).toBe('counter.vhd');
    expect(newFileName('counter.vhdl', 'verilog')).toBe('counter.v');
    expect(newFileName('counter.v', 'verilog')).toBe('counter.v');
  });
});

describe('a new memory file', () => {
  test.each(['program', ' program.hex ', 'program.vhd'])('%j becomes program.hex', (typed) => expect(memoryFileName(typed)).toBe('program.hex'));

  test('may have a free name', () => expect(memoryFileNameError('program', ['cpu.vhd'])).toBeUndefined());
  test('may not have a name in use, in any case', () => expect(memoryFileNameError('program', ['Program.hex'])).toBeDefined());
  test.each(['', '.hex', '7seg', 'my program', 'a__b'])('may not be called %j, which cannot name a signal', (name) =>
    expect(memoryFileNameError(name, [])).toBeDefined());

  test('is called program while that is free', () => expect(suggestedMemoryName('untitled1', [])).toBe('program'));
  test('keeps the suggested name when program is taken', () => expect(suggestedMemoryName('untitled1', ['program.hex'])).toBe('untitled1'));
});

describe('newFileNameError', () => {
  test('accepts a legal, unused name', () => {
    expect(newFileNameError('my_counter', 'verilog', [])).toBeUndefined();
    expect(newFileNameError('my_counter', 'vhdl', [])).toBeUndefined();
  });

  test('rejects an empty name', () => {
    expect(newFileNameError('  ', 'vhdl', [])).toBeDefined();
    expect(newFileNameError('.v', 'verilog', [])).toBeDefined();
  });

  test('rejects a name that is not an identifier of the language', () => {
    expect(newFileNameError('2count', 'verilog', [])).toBeDefined();
    expect(newFileNameError('my counter', 'verilog', [])).toBeDefined();
    expect(newFileNameError('_top', 'verilog', [])).toBeUndefined();
    expect(newFileNameError('_top', 'vhdl', [])).toBeDefined();
    expect(newFileNameError('a__b', 'vhdl', [])).toBeDefined();
  });

  test('rejects a name already in the project, ignoring case', () => {
    expect(newFileNameError('Blinktest', 'verilog', ['blinkTest.v'])).toBeDefined();
    expect(newFileNameError('blinkTest', 'vhdl', ['blinkTest.v'])).toBeUndefined();
  });

  test('rejects a name that starts with tb_, which is reserved for internal use', () => {
    expect(newFileNameError('tb_counter', 'vhdl', [])).toBe('File names that start with tb_ are reserved for internal use.');
  });
});

describe('newFileContent', () => {
  const BOARD_PORTS = ['CLOCK_50', 'SW', 'KEY_N', 'LEDR', 'HEX0_N', 'HEX1_N', 'HEX2_N', 'HEX3_N', 'HEX4_N', 'HEX5_N'];

  test('a VHDL file starts as an entity named after the file with every board port', () => {
    const content = newFileContent('counter.vhd', 'vhdl', DEFAULT_BOARD).text;
    expect(content).toMatch(/^entity counter is$/m);
    expect(content).toMatch(/^architecture rtl of counter is$/m);
    for (const port of BOARD_PORTS) expect(content).toMatch(new RegExp(`^\\s+${port}\\s+:`, 'm'));
    expect(content).toMatch(/^begin\n\nend architecture;\n$/m);
  });

  test('a Verilog file starts as a module named after the file with every board port', () => {
    const content = newFileContent('counter.v', 'verilog', DEFAULT_BOARD).text;
    expect(content).toMatch(/^module counter \(/);
    expect(content).toMatch(/\);\n\nendmodule\n$/);
    for (const port of BOARD_PORTS) expect(content).toMatch(new RegExp(`wire(\\s+\\[\\d+:0\\])?\\s+${port}\\b`));
  });
});

describe('freeUntitledName', () => {
  test('starts at untitled1', () => {
    expect(freeUntitledName([])).toBe('untitled1');
  });

  test('skips a name taken after an earlier one was deleted', () => {
    expect(freeUntitledName(['untitled2.vhd'])).toBe('untitled1');
  });

  test('skips names taken in either language', () => {
    expect(freeUntitledName(['untitled1.vhd', 'untitled2.v'])).toBe('untitled3');
  });

  test('skips a name taken in other letter case', () => {
    expect(freeUntitledName(['Untitled1.vhd'])).toBe('untitled2');
  });
});
