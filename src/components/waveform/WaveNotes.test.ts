// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { RunWaveStatus, WaveformData } from './model';
import { notesFor, RAISE_LIMIT_ADVICE } from './WaveNotes';
import { limitText } from './waveLimit';
import { INITIAL_WAVE_STATE } from './waveState';

const MIB = 1_048_576;
const data = (status: RunWaveStatus, limitBytes?: number) =>
  ({ source: { format: 'ghw', status, truncated: false, ...(limitBytes !== undefined && { limitBytes }) } }) as unknown as WaveformData;
const notes = (status: RunWaveStatus, limitBytes?: number, sliderMib?: number) =>
  notesFor(INITIAL_WAVE_STATE, data(status, limitBytes), sliderMib === undefined ? undefined : { sliderMib });

describe('the size-limit note (docs/impl_wave_limit_slider.md)', () => {
  test('is neutral and names the run’s limit: the run may have completed', () => {
    expect(notes('size-limit', 16 * MIB)).toEqual(['This waveform passed the 16 MiB size limit.']);
  });

  test('in the browser it never gives the Settings advice', () => {
    expect(notes('size-limit', 16 * MIB).join(' ')).not.toContain(RAISE_LIMIT_ADVICE);
  });

  test('on the desktop it says where to raise the limit, while the slider is not above the run’s limit', () => {
    expect(notes('size-limit', 16 * MIB, 16)).toEqual([`This waveform passed the 16 MiB size limit. ${RAISE_LIMIT_ADVICE}`]);
    expect(notes('size-limit', 32 * MIB, 32)[0]).toContain(RAISE_LIMIT_ADVICE);
  });

  test('no advice at the top of the slider, nor once the slider is above the run’s limit', () => {
    expect(notes('size-limit', 128 * MIB, 128)[0]).not.toContain(RAISE_LIMIT_ADVICE);
    // Raised since, or the backend capped the request: the advice would not help.
    expect(notes('size-limit', 16 * MIB, 32)[0]).not.toContain(RAISE_LIMIT_ADVICE);
  });

  test('without a limit from the backend, the older note', () => {
    expect(notes('size-limit')[0]).toMatch(/got too large, so the simulation was stopped/);
  });

  test('the other statuses keep their notes', () => {
    expect(notes('complete', 16 * MIB)).toEqual([]);
    expect(notes('stopped', 16 * MIB)[0]).toMatch(/You stopped this run/);
  });
});

describe('limitText, the page’s copy of the backend’s', () => {
  test('whole MiB, or else exact bytes – never a rounded 0.0 MiB', () => {
    expect(limitText(16 * MIB)).toBe('16 MiB');
    expect(limitText(128 * MIB)).toBe('128 MiB');
    expect(limitText(1_000_000)).toBe('1,000,000 bytes');
    expect(limitText(1)).toBe('1 bytes');
    expect(limitText(0)).toBe('0 bytes');
  });
});
