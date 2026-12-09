// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { MIB, nextWaveLimitMib, raiseOffer } from './waveLimit';

describe('the slider value offered after the size guard stopped a run (docs/impl_wave_limit_question.md)', () => {
  test('is the lowest slider value above the run’s limit', () => {
    expect(nextWaveLimitMib(16 * MIB)).toBe(32);
    expect(nextWaveLimitMib(17 * MIB)).toBe(32);
    expect(nextWaveLimitMib(32 * MIB)).toBe(48);
    expect(nextWaveLimitMib(112 * MIB)).toBe(128);
    expect(nextWaveLimitMib(127 * MIB)).toBe(128);
    expect(nextWaveLimitMib(16 * MIB - 1)).toBe(16);
    expect(nextWaveLimitMib(0)).toBe(16);
  });

  test('is none at or above the slider’s top', () => {
    expect(nextWaveLimitMib(128 * MIB)).toBeNull();
    expect(nextWaveLimitMib(200 * MIB)).toBeNull();
  });

  test('is offered while the slider is at or below the run’s limit', () => {
    expect(raiseOffer(16 * MIB, 16)).toBe(32);
    expect(raiseOffer(48 * MIB, 32)).toBe(64);
  });

  test('is not offered once the slider is above the run’s limit: raised since, or capped by the backend', () => {
    expect(raiseOffer(16 * MIB, 32)).toBeNull();
    expect(raiseOffer(64 * MIB, 128)).toBeNull();
  });

  test('is not offered at the slider’s top', () => {
    expect(raiseOffer(128 * MIB, 128)).toBeNull();
  });
});
