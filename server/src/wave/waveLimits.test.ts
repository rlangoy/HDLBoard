// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { resolveWaveLimits, runWaveLimit } from './waveLimits.js';

const MIB = 1024 * 1024;
const DESKTOP_CEILING = 128 * MIB;

describe('resolveWaveLimits (docs/impl_wave_limit_slider.md)', () => {
  test('a hosted or self-hosted backend: the ceiling is its own limit, 16 MiB or the administrator’s', () => {
    assert.deepEqual(resolveWaveLimits(undefined, {}), { serverLimit: 16 * MIB, ceiling: 16 * MIB });
    assert.deepEqual(resolveWaveLimits(undefined, { HDL_MAX_WAVE_BYTES: String(64 * MIB) }), { serverLimit: 64 * MIB, ceiling: 64 * MIB });
    assert.deepEqual(resolveWaveLimits(undefined, { HDL_MAX_WAVE_BYTES: String(8 * MIB) }), { serverLimit: 8 * MIB, ceiling: 8 * MIB });
  });

  test('the desktop: 128 MiB, capped by an administrator’s value, never raised by it', () => {
    assert.deepEqual(resolveWaveLimits(DESKTOP_CEILING, {}), { serverLimit: 16 * MIB, ceiling: DESKTOP_CEILING });
    assert.deepEqual(resolveWaveLimits(DESKTOP_CEILING, { HDL_MAX_WAVE_BYTES: String(32 * MIB) }), { serverLimit: 32 * MIB, ceiling: 32 * MIB });
    assert.deepEqual(resolveWaveLimits(DESKTOP_CEILING, { HDL_MAX_WAVE_BYTES: String(512 * MIB) }), { serverLimit: 512 * MIB, ceiling: DESKTOP_CEILING });
  });

  test('an invalid environment value counts as not set', () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.deepEqual(resolveWaveLimits(DESKTOP_CEILING, { HDL_MAX_WAVE_BYTES: 'lots' }), { serverLimit: 16 * MIB, ceiling: DESKTOP_CEILING });
      assert.deepEqual(resolveWaveLimits(undefined, { HDL_MAX_WAVE_BYTES: '-1' }), { serverLimit: 16 * MIB, ceiling: 16 * MIB });
    } finally {
      console.warn = warn;
    }
  });

  test('0 is a valid administrator value', () => {
    assert.deepEqual(resolveWaveLimits(undefined, { HDL_MAX_WAVE_BYTES: '0' }), { serverLimit: 0, ceiling: 0 });
  });

  test('an invalid ceiling option stops the backend from starting', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => resolveWaveLimits(bad, {}), /maxWaveRequestBytes/, String(bad));
    }
  });
});

describe('runWaveLimit', () => {
  const desktop = { serverLimit: 16 * MIB, ceiling: DESKTOP_CEILING };

  test('a request up to the ceiling is honoured, above it clamped', () => {
    assert.equal(runWaveLimit(desktop, 32 * MIB), 32 * MIB);
    assert.equal(runWaveLimit(desktop, 1024 * MIB), DESKTOP_CEILING);
  });

  test('a request below the server limit is honoured: lowering is harmless', () => {
    assert.equal(runWaveLimit(desktop, MIB), MIB);
  });

  test('without a request, the server limit – never above the ceiling', () => {
    assert.equal(runWaveLimit(desktop, undefined), 16 * MIB);
    assert.equal(runWaveLimit({ serverLimit: 512 * MIB, ceiling: DESKTOP_CEILING }, undefined), DESKTOP_CEILING);
  });
});
