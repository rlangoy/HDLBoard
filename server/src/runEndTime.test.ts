// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { laterTime, lineTimeFs } from './runEndTime.js';

describe('lineTimeFs', () => {
  test("GHDL's end lines", () => {
    assert.equal(lineTimeFs('simulation finished @300ms'), 300e12);
    assert.equal(lineTimeFs('simulation stopped @200ns'), 200e6);
    assert.equal(lineTimeFs('simulation stopped @5ns with status 1'), 5e6);
    assert.equal(lineTimeFs('ghdl:info: simulation stopped by --stop-time @1us'), 1e9);
    assert.equal(lineTimeFs('simulation finished @2sec'), 2e15);
    assert.equal(lineTimeFs('simulation finished @3min'), 180e15);
    assert.equal(lineTimeFs('simulation finished @1hr'), 3600e15);
    assert.equal(lineTimeFs('simulation finished @3days'), undefined);
  });

  test('a GHDL report or assertion names its time', () => {
    assert.equal(lineTimeFs('tb.vhd:39:9:@200ns:(assertion failure): boom'), 200e6);
    assert.equal(lineTimeFs('and_gate_tb.vhdl:31:9:@1.5us:(report note): AND Truth Table'), 1.5e9);
    assert.equal(lineTimeFs('C:\\work\\tb.vhd:4:58:@150ns:(report note): late note'), 150e6);
  });

  test("a report's own text is not read as an end", () => {
    assert.equal(lineTimeFs('tb.vhd:12:5:@10ns:(report note): simulation finished @900ms'), 10e6);
  });

  test("Icarus's $finish and $stop, in the unit printed", () => {
    assert.equal(lineTimeFs('tb.v:8: $finish called at 300000 (1ps)'), 300e6);
    assert.equal(lineTimeFs('tb.v:8: $stop called at 25 (10ns)'), 250e6);
  });

  test('anything else names no time', () => {
    assert.equal(lineTimeFs('ghdl:error: simulation failed'), undefined);
    assert.equal(lineTimeFs('the simulation finished nicely'), undefined);
    assert.equal(lineTimeFs('Time: 45000  Scope: tb'), undefined);
    assert.equal(lineTimeFs(''), undefined);
    assert.equal(lineTimeFs('simulation finished @0.5fs'), undefined);
    assert.equal(lineTimeFs('simulation finished @-5ns'), undefined);
    assert.equal(lineTimeFs('simulation finished @1.1ns'), 1_100_000);
    assert.equal(lineTimeFs('simulation finished @1.0000001ns'), undefined);
    assert.equal(lineTimeFs('simulation finished @0.0001fs'), undefined);
    assert.equal(lineTimeFs('simulation finished @1000.5fs'), undefined);
    assert.equal(lineTimeFs('simulation finished @1.000001ns'), 1_000_001);
    assert.equal(lineTimeFs('simulation finished @2.5hr'), 9_000e15);
  });
});

describe('laterTime', () => {
  test('keeps the latest time of the run', () => {
    const lines = ['tb.vhd:1:1:@50ns:(report note): a', 'plain output', 'simulation finished @40ns'];
    assert.equal(lines.reduce<number | undefined>(laterTime, undefined), 50e6);
    assert.equal(laterTime(undefined, 'plain'), undefined);
  });
});
