// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Which ports the SPI memory connects to (docs/impl_spi_memory.md § 6). */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SPI_ROLES, type SpiRole } from '../spi/spiFrame.js';
import { devicePorts, resolveDevices, withDevices } from './boardDevices.js';
import type { PortCandidate } from './devicePins.js';
import { rejectSpiFileNames } from './sourceNames.js';
import { resolveSpiBench, resolveSpiPins, spiConnection } from './spiPins.js';
import type { RunPlan } from './types.js';

const NAMES = { cs: 'SPI_CS_N', sck: 'SPI_SCK', mosi: 'SPI_MOSI', miso: 'SPI_MISO' };
const DIRECTIONS = { cs: 'out', sck: 'out', mosi: 'out', miso: 'in' } as const;
const PLAN: RunPlan = { mode: 'board', dir: '', runTarget: 'tb', timing: { pollIntervalNs: 1, minDwellNs: 0 }, pacing: 'stdin', messages: [] };

const port = (role: SpiRole, overrides: Partial<PortCandidate> = {}): PortCandidate => ({
  name: NAMES[role], direction: DIRECTIONS[role], width: 1, logicType: true, type: 'std_logic', location: 'top.vhd:7:5:', ...overrides,
});
const topWith = (ports: readonly PortCandidate[]) => ({ name: 'top', language: 'vhdl', ports }) as const;
const ALL = SPI_ROLES.map((role) => port(role));

describe('the memory pins', () => {
  test('all four, as the design spells them, make a connection', () => {
    const result = resolveSpiPins(NAMES, topWith(ALL.map((candidate) => ({ ...candidate, name: candidate.name.toLowerCase() }))));
    assert.ok(result.ok);
    assert.deepEqual(spiConnection(result.found), { cs: 'spi_cs_n', sck: 'spi_sck', mosi: 'spi_mosi', miso: 'spi_miso' });
  });

  for (const role of SPI_ROLES) {
    test(`without ${role} there is no memory, no connected port, and no refusal`, () => {
      const result = resolveDevices({ spi: NAMES }, topWith(SPI_ROLES.filter((other) => other !== role).map((other) => port(other))));
      assert.ok(result.ok);
      assert.deepEqual(devicePorts(result.devices), []);
      assert.equal(withDevices(PLAN, result.devices).spi?.[role], false);
    });

    test(`${role} declared the wrong way is refused at its declaration, with the line to write`, () => {
      const wrong = DIRECTIONS[role] === 'in' ? 'out' : 'in';
      const result = resolveSpiPins(NAMES, topWith(SPI_ROLES.map((other) => port(other, other === role ? { direction: wrong } : {}))));
      assert.ok(!result.ok);
      assert.match(result.text, new RegExp(`^top\\.vhd:7:5:error: \`${NAMES[role]}\` is an (input|output), but .*declare it \`${NAMES[role]} : ${DIRECTIONS[role]} std_logic\`, or change the mapping under ••• › SPI signals\\.$`));
    });
  }

  test('a vector is refused', () => {
    const wide = resolveSpiPins(NAMES, topWith([port('mosi', { width: 8 })]));
    assert.ok(!wide.ok);
    assert.match(wide.text, /is 8 bits wide/);
  });

  test('another type is refused', () => {
    const bit = resolveSpiPins(NAMES, topWith([port('miso', { type: 'bit', logicType: false })]));
    assert.ok(!bit.ok);
    assert.match(bit.text, /is of type bit/);
  });

  test('the terminal and the memory are found together', () => {
    const uart: PortCandidate[] = [{ name: 'UART_TXD', direction: 'out', width: 1, logicType: true }];
    const result = resolveDevices({ uart: { rx: 'UART_RXD', tx: 'UART_TXD' }, spi: NAMES }, topWith([...ALL, ...uart]));
    assert.ok(result.ok);
    assert.deepEqual(devicePorts(result.devices), ['UART_TXD', 'SPI_CS_N', 'SPI_SCK', 'SPI_MOSI', 'SPI_MISO']);
    assert.deepEqual(withDevices(PLAN, result.devices).spi, { cs: true, sck: true, mosi: true, miso: true });
  });
});

describe('a testbench for the memory', () => {
  const CLOCK: PortCandidate = { name: 'CLOCK_50', direction: 'in', width: 1, logicType: true };

  test('has the four wires as its only ports', () => assert.deepEqual(resolveSpiBench(NAMES, topWith(ALL)), { ok: true, pins: NAMES }));
  test('is none with another port: a design', () => assert.deepEqual(resolveSpiBench(NAMES, topWith([...ALL, CLOCK])), { ok: true }));
  test('is none with another port for a wire', () => assert.deepEqual(resolveSpiBench(NAMES, topWith([...ALL.slice(1), CLOCK])), { ok: true }));
  test('is none with another port for a wire, and a wire the wrong way', () => {
    assert.deepEqual(resolveSpiBench(NAMES, topWith([CLOCK, port('sck', { direction: 'in' }), port('mosi'), port('miso')])), { ok: true });
  });
  test('is none with the memory off', () => assert.deepEqual(resolveSpiBench(undefined, topWith(ALL)), { ok: true }));
  test('may not have the name of the unit around it, with the memory on or off', () => {
    assert.equal(resolveSpiBench(undefined, { ...topWith([]), name: 'HDL_SPI_TB' }).ok, false);
  });
  test('with a wire the wrong way is refused', () => assert.equal(resolveSpiBench(NAMES, topWith([...ALL.slice(0, -1), port('miso', { direction: 'out' })])).ok, false));
});

test('the memory file names are refused as source names; names merely like them are not', () => {
  for (const name of ['spi-seed-1.txt', 'spi-log-12.txt', 'SPI-STATE-3.TXT', 'values-1-spi-log.txt', 'values-2-spi-state.txt', 'hdl_spi_tb.vhdl']) assert.ok(rejectSpiFileNames(name), name);
  for (const name of ['spi.v', 'spi-log.vhd', 'my-spi-log-1.txt']) assert.equal(rejectSpiFileNames(name), undefined, name);
});
