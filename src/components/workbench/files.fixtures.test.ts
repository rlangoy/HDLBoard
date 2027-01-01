// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import spiDataFixture from '../../../tests/fixtures/memory/spi_data.hex?raw';
import spiHelloFixture from '../../../tests/fixtures/memory/spi_hello.hex?raw';
import { EXAMPLE_FILES } from './files';

/**
 * `tests/fixtures/vhdl/` and `tests/fixtures/verilog/` hold copies of the starter
 * designs, so the same scenario can run against GHDL and Icarus
 * (docs/Verilog_implementation_plan.md § 7.3). Two copies of one design will drift
 * unless something stops them; this is that guard (case K-10).
 */

const fixtureTexts = import.meta.glob<string>('../../../tests/fixtures/{vhdl,verilog}/*.{vhdl,vhd,v}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Fixtures the tests use that are deliberately not part of the starter project. */
const TEST_ONLY_FIXTURES: ReadonlySet<string> = new Set(['tb_counter8.v', 'tb_libraries.vhd', 'SpiMaster.v', 'SpiMaster.vhdl', 'spiMemoryLeds.v', 'spiMemoryLeds.vhdl']);

const withLfLineEndings = (text: string) => text.replace(/\r\n/g, '\n');

/** The fixtures of one language folder, by file name. */
function fixturesIn(folder: 'vhdl' | 'verilog'): Map<string, string> {
  const marker = `/tests/fixtures/${folder}/`;
  const found = Object.entries(fixtureTexts).filter(([path]) => path.includes(marker));
  return new Map(found.map(([path, text]) => [path.slice(path.lastIndexOf('/') + 1), text]));
}

describe.each(['vhdl', 'verilog'] as const)('the %s test fixtures', (folder) => {
  const fixtures = fixturesIn(folder);
  const starters = EXAMPLE_FILES.filter((file) => file.folder === folder);

  test.each(starters.map((starter) => [starter.name, starter.content] as const))(
    '%s equals the starter design it was copied from',
    (name, starterContent) => {
      expect(fixtures.has(name), `tests/fixtures/${folder}/${name} is missing`).toBe(true);
      expect(withLfLineEndings(fixtures.get(name) ?? '')).toBe(withLfLineEndings(starterContent));
    },
  );

  test('include no design that is not a starter (bar the test-only ones)', () => {
    const starterNames = starters.map((starter) => starter.name).sort();
    const fixtureNames = [...fixtures.keys()].filter((name) => !TEST_ONLY_FIXTURES.has(name)).sort();
    expect(fixtureNames).toEqual(starterNames);
  });
});

test.each([['spi_data_hex', spiDataFixture], ['spi_hello_hex', spiHelloFixture]])('the memory file %s equals its fixture', (id, fixture) => {
  expect(withLfLineEndings(fixture)).toBe(EXAMPLE_FILES.find((file) => file.id === id)?.content);
});
