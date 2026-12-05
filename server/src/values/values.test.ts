// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { instanceScopes } from './instanceTree.js';
import { VcdLastValues } from './vcdLastValues.js';

/** GHDL 6.0.0's VCD of a run that stopped at 30 ns (docs/impl_values_at_error.md § 2), with Windows line ends. */
const MEASURED_VCD = [
  '$version', '  GHDL v0', '$end', '$timescale', '  1 fs', '$end',
  '$scope module tb $end',
  '$scope module uut $end',
  '$var reg 4 ! key_n[3:0] $end',
  '$var string 8 # state $end',
  '$comment r is not handled $end',
  '$var integer 32 $ antall $end',
  "$var string 8 % ch $end",
  '$var reg 1 & b $end',
  '$scope module u1 $end', '$var reg 3 ) inner[2:0] $end', '$upscope $end',
  '$upscope $end', '$upscope $end',
  '$enddefinitions $end',
  '#0', 'b1111 !', 'sidle #', 'b0 $', "s'a' %", '0&', 'b000 )',
  '#20000000', 'b1101 !', 'b001 )',
  '#30000000',
].join('\r\n') + '\r\n';

function lastValuesOf(text: string, chunkSize = text.length) {
  const reader = new VcdLastValues();
  for (let start = 0; start < text.length; start += chunkSize) reader.push(text.slice(start, start + chunkSize));
  return reader.result();
}

const valueAt = (values: ReturnType<typeof lastValuesOf>, path: string) => values.signals.find((signal) => signal.path === path)?.value;

describe('the last values of a VCD', () => {
  test('each signal by its path below the testbench, with its last value', () => {
    const values = lastValuesOf(MEASURED_VCD);
    assert.deepEqual(
      values.signals.map(({ path, type, width, value }) => [path, type, width, value]),
      [
        ['uut.key_n', 'reg', 4, '1101'],
        ['uut.state', 'string', 8, 'idle'],
        ['uut.antall', 'integer', 32, '0'],
        ['uut.ch', 'string', 8, "'a'"],
        ['uut.b', 'reg', 1, '0'],
        ['uut.u1.inner', 'reg', 3, '001'],
      ],
    );
  });

  test('the time of the step the run stopped in, whose values were never written', () => {
    assert.equal(lastValuesOf(MEASURED_VCD).timeFs, '30000000');
  });

  test('a record GHDL did not handle is unrecorded', () => {
    assert.deepEqual(lastValuesOf(MEASURED_VCD).unrecorded, ['uut.r']);
  });

  test('chunks cut anywhere, even inside \\r\\n, read the same', () => {
    assert.deepEqual(lastValuesOf(MEASURED_VCD, 7), lastValuesOf(MEASURED_VCD));
  });

  test('a last line with no newline, from a run cut short, is dropped', () => {
    assert.equal(valueAt(lastValuesOf(`${MEASURED_VCD}b0110 !`), 'uut.key_n'), '1101');
  });

  test('a character that is a space keeps it', () => {
    assert.equal(valueAt(lastValuesOf(`${MEASURED_VCD}s' ' %\n`), 'uut.ch'), "' '");
  });

  test('the values past the total budget are unrecorded', () => {
    const reader = new VcdLastValues({ maxSignals: 10, maxValueChars: 100, maxTotalChars: 12 });
    reader.push(MEASURED_VCD);
    assert.deepEqual(reader.result().signals.map(({ path }) => path), ['uut.key_n', 'uut.state']);
  });

  test('signals wider than a value may be are unrecorded, and at most as many names as signals are kept', () => {
    const reader = new VcdLastValues({ maxSignals: 2, maxValueChars: 3, maxTotalChars: 100 });
    reader.push(MEASURED_VCD);
    const { signals, unrecorded } = reader.result();
    assert.deepEqual({ signals: signals.map(({ path }) => path), unrecorded }, {
      signals: ['uut.b', 'uut.u1.inner'],
      unrecorded: ['uut.key_n', 'uut.state'],
    });
  });
});

describe('signals that share a VCD identifier, and the counts of a survey', () => {
  const SHARED = ['$scope module tb $end', '$var reg 1 ! clk $end', '$scope module u $end', '$var reg 1 ! clk $end', '$var reg 1 " slow $end', '$upscope $end', '$upscope $end', '$enddefinitions $end', '#0', '0!', '0"', '#10', '1!', '#20', '0!', '1"'].join('\n') + '\n';

  test('each path of a shared identifier gets its value', () => {
    const values = lastValuesOf(SHARED);
    assert.deepEqual([valueAt(values, 'clk'), valueAt(values, 'u.clk'), valueAt(values, 'u.slow')], ['0', '0', '1']);
  });

  test('every path counts the changes of its identifier', () => {
    const reader = new VcdLastValues();
    reader.push(SHARED);
    assert.deepEqual(Object.fromEntries(reader.changeCounts()), { clk: 3, 'u.clk': 3, 'u.slow': 2 });
  });
});

describe('a value wider than one chunk of the pipe', () => {
  test('is read and counted when the limits allow it', () => {
    const wide = '1'.repeat(100_000);
    const text = ['$scope module tb $end', '$var reg 100000 ! bus $end', '$upscope $end', '$enddefinitions $end', '#0', `b${wide} !`, '#10', `b0${wide.slice(1)} !`, '#20', ''].join('\n');
    const reader = new VcdLastValues({ maxSignals: 10, maxValueChars: 200_000, maxTotalChars: 1_000_000 });
    for (let start = 0; start < text.length; start += 4096) reader.push(text.slice(start, start + 4096));
    assert.deepEqual(Object.fromEntries(reader.changeCounts()), { bus: 2 });
  });

  test('is dropped up to its newline when too wide to keep: its end is no change of its own', () => {
    const head = ['$scope module tb $end', '$var string 80 ! text $end', '$var reg 1 " slow $end', '$upscope $end', '$enddefinitions $end', '#0', '0"', ''].join('\n');
    // Cut so that the next chunk starts `1"`, which on its own would set `slow`.
    const tooWide = `s${'x'.repeat(400)}1"`;
    const reader = new VcdLastValues({ maxSignals: 10, maxValueChars: 20, maxTotalChars: 1000 });
    reader.push(head + tooWide.slice(0, -2));
    reader.push(`${tooWide.slice(-2)}\n#10\n`);
    assert.deepEqual([valueAt(reader.result(), 'slow'), reader.result().timeFs], ['0', '10']);
  });
});

describe("GHDL's instance tree", () => {
  const MEASURED_TREE = [
    'tb [entity]',
    '`-sim [arch]',
    '  `-uut [instance]',
    '    `-top [entity]',
    '      `-rtl [arch]',
    '        +-u1 [instance]',
    '        | `-sub [entity]',
    '        |   `-rtl [arch]',
    '        +-gen(0) [for-generate]',
    '        | `-u3 [instance]',
    '        |   `-sub [entity]',
    '        `-u2 [instance]',
    '          `-sub [entity]',
    '            `-rtl [arch]',
    'std.standard [package]',
    'ieee.numeric_std [package]',
    'ghdl:error: bound check failure at design.vhdl:25',
  ];

  test('every instance by its VCD scope path, with its entity', () => {
    assert.deepEqual(instanceScopes(MEASURED_TREE), [
      { path: '', entity: 'tb' },
      { path: 'uut', entity: 'top' },
      { path: 'uut.u1', entity: 'sub' },
      { path: 'uut.gen(0).u3', entity: 'sub' },
      { path: 'uut.u2', entity: 'sub' },
    ]);
  });

  test('the design’s own output before the tree is skipped', () => {
    assert.deepEqual(instanceScopes(['a report [note]: no', ...MEASURED_TREE]).length, 5);
  });

  test('no tree, no instances', () => {
    assert.deepEqual(instanceScopes(['ghdl:error: simulation failed']), []);
  });
});
