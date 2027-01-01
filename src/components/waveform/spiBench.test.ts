// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { signalsByPath, testbenchScope } from './signalRows';
import { withoutSpiBench } from './spiBench';
import { parseVcd } from './vcdParser';

const vcd = (...declarations: readonly string[]): string => [
  '$timescale 1ps $end', ...declarations, '$enddefinitions $end', '#0', '0!', '0"', '',
].join('\n');
const scope = (name: string, ...inside: readonly string[]): string[] => [`$scope module ${name} $end`, ...inside, '$upscope $end'];
const SCK = '$var wire 1 ! SPI_SCK $end';
const MODEL_SIGNAL = '$var wire 1 " spi_sck_sig $end';
const TESTBENCH = scope('spiMemory_tb', SCK, ...scope('uut', SCK));

describe('the waveform of a testbench for the SPI memory', () => {
  const wrapped = withoutSpiBench(parseVcd(vcd(...scope('hdl_spi_tb', MODEL_SIGNAL, ...TESTBENCH))));

  test('has the testbench as its top', () => expect(testbenchScope(wrapped)?.name).toBe('spiMemory_tb'));
  test('has the signals of the testbench and its design, and none of the memory', () => {
    expect([...signalsByPath(wrapped).keys()]).toEqual(['spiMemory_tb/SPI_SCK', 'spiMemory_tb/uut/SPI_SCK']);
  });
  test('marks the testbench as the design itself, as when it runs without a unit around it', () => expect(testbenchScope(wrapped)?.kind).toBe(testbenchScope(parseVcd(vcd(...TESTBENCH)))?.kind));
});

test('the waveform of another testbench stays as it is', () => {
  const data = parseVcd(vcd(...TESTBENCH));
  expect(withoutSpiBench(data)).toEqual(data);
});
