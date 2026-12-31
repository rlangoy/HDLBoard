// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { EXAMPLE_FILES } from '../files';
import { entryFileRefusal } from '../projectFile';
import { packageSignalCode, packageUseCode, verilogLoadCode } from './hdlSnippets';
import { readHex } from './hexText';
import { isPackageOf, memoryPackage, packageFileName } from './memoryPackage';
import { memoryNames } from './memoryNames';

/** Compiled and run by server/src/integration/memoryFiles.test.ts, so what is written here is what works. */
const FIXTURES = '../../../../tests/fixtures/memory';
const contentOf = (id: string) => EXAMPLE_FILES.find((file) => file.id === id)?.content ?? '';
const patternReading = readHex(contentOf('pattern_hex'));
const pattern = patternReading.kind === 'bytes' ? patternReading.bytes : new Uint8Array();

describe('the generated code is what the integration tests run', () => {
  test('Verilog $readmemh', () => expect(verilogLoadCode('pattern.hex', pattern.length)).toMatchFileSnapshot(`${FIXTURES}/readmemh.v`));
  test('VHDL package', () => expect(memoryPackage('pattern.hex', pattern)).toMatchFileSnapshot('../../../../tests/fixtures/vhdl/pattern_pkg.vhd'));
  test('a VHDL package of a single byte', () => expect(memoryPackage('one.hex', Uint8Array.of(0x5a))).toMatchFileSnapshot(`${FIXTURES}/one_pkg.vhd`));
  test('a VHDL package that ends in 00', () => expect(memoryPackage('short.hex', Uint8Array.of(1, 2, 0, 0))).toMatchFileSnapshot(`${FIXTURES}/short_pkg.vhd`));
});

describe('the VHDL ROM to LEDs example', () => {
  test.each([packageUseCode('pattern.hex'), `    ${packageSignalCode('pattern.hex')}`])('has the line Generate HDL shows: %s', (line) =>
    expect(contentOf('rom_to_leds')).toContain(`\n${line}\n`));
  test('has the package Generate HDL makes', () => expect(contentOf('pattern_pkg')).toBe(memoryPackage('pattern.hex', pattern)));
});

test('the Verilog ROM to LEDs example has the code Generate HDL copies', () => {
  const codeLines = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !/^(--|\/\/)/.test(line));
  expect(codeLines(contentOf('rom_to_leds_v')).join('\n')).toContain(codeLines(verilogLoadCode('pattern.hex', pattern.length)).join('\n'));
});

describe('names', () => {
  test.each([
    ['program.hex', 'program_mem'],
    ['my program-2.hex', 'my_program_2_mem'],
    ['7seg.hex', 'data_7seg_mem'],
    ['__.hex', 'data_mem'],
    ['tb.hex', 'data_tb_mem'],
  ])('%s gives the signal %s', (fileName, signal) => expect(memoryNames(fileName).signal).toBe(signal));

  test('no two are the same word to VHDL, which ignores case', () => {
    const { signal, type, package: pkg, constant } = memoryNames('program.hex');
    expect(new Set([signal, type, pkg, constant].map((name) => name.toLowerCase())).size).toBe(4);
  });
});

test.each(['tb.hex', 'tb_rom.hex', '7seg.hex'])('a project can hold the package of %s', (name) => expect(entryFileRefusal(packageFileName(name))).toBeUndefined());

test('a package of all 00 needs no list', () => {
  expect(memoryPackage('z.hex', new Uint8Array(65_536))).toContain(':= (\n        others => x"00"\n    );');
});

test('the package file is named after the memory file', () => expect(packageFileName('program.hex')).toBe('program_pkg.vhd'));

test.each([
  { of: 'its own package', fileName: 'program.hex', content: memoryPackage('program.hex', pattern), expected: true },
  { of: 'its own, after a rename in case only', fileName: 'Program.hex', content: memoryPackage('program.hex', pattern), expected: true },
  { of: "another file's package", fileName: 'program.hex', content: memoryPackage('other.hex', pattern), expected: false },
  { of: "the student's own package", fileName: 'program.hex', content: 'package program_pkg is', expected: false },
])('isPackageOf for $of', ({ fileName, content, expected }) => expect(isPackageOf(fileName, content)).toBe(expected));
