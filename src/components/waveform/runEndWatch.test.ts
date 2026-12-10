// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { WaveReady } from '../workbench/hdlClient';
import { RunEndWatch } from './runEndWatch';

const LIMIT = 16_777_216;
/** A WAVE-READY with `status`; `limit` null: from an older backend, which names none. */
const ready = (status: WaveReady['status'], limit: number | null = LIMIT): WaveReady => ({
  run: 1,
  format: 'ghw',
  bytes: LIMIT + 1,
  status,
  ...(limit !== null && { limit }),
});

/** One run as the hook drives the watch: started, its WAVE-READY if any, then its end. */
function runOf(watch: RunEndWatch, offered: WaveReady | null, reason?: string): number | undefined {
  watch.started();
  if (offered) watch.offered(offered);
  return watch.ended(reason);
}

describe('whether the size guard stopped the run that ended (docs/impl_wave_limit_question.md)', () => {
  test('size-limit, then DONE stopped: the guard stopped it, at its limit', () => {
    expect(runOf(new RunEndWatch(), ready('size-limit'), 'stopped')).toBe(LIMIT);
  });

  test('a student’s Stop is not the guard’s', () => {
    expect(runOf(new RunEndWatch(), ready('stopped'), 'stopped')).toBeUndefined();
  });

  test('a run that ended by itself over its limit was not stopped', () => {
    expect(runOf(new RunEndWatch(), ready('size-limit'), 'completed')).toBeUndefined();
  });

  test('an ERROR or a closed socket after size-limit does not count', () => {
    expect(runOf(new RunEndWatch(), ready('size-limit'))).toBeUndefined();
  });

  test('an older backend names no limit', () => {
    expect(runOf(new RunEndWatch(), ready('size-limit', null), 'stopped')).toBeUndefined();
  });

  test('a run that offered no waveform, or timed out, does not count', () => {
    expect(runOf(new RunEndWatch(), null, 'stopped')).toBeUndefined();
    expect(runOf(new RunEndWatch(), ready('timeout'), 'stopped')).toBeUndefined();
  });

  test('the next run starts with nothing of the last one', () => {
    const watch = new RunEndWatch();
    expect(runOf(watch, ready('size-limit'), 'stopped')).toBe(LIMIT);
    expect(runOf(watch, null, 'stopped')).toBeUndefined();
  });

  test('a WAVE-READY before a new run started says nothing about it', () => {
    const watch = new RunEndWatch();
    watch.offered(ready('size-limit'));
    watch.started();
    expect(watch.ended('stopped')).toBeUndefined();
  });

  test('a run is reported once: a second end says nothing', () => {
    const watch = new RunEndWatch();
    watch.started();
    watch.offered(ready('size-limit'));
    expect(watch.ended('stopped')).toBe(LIMIT);
    expect(watch.ended('stopped')).toBeUndefined();
  });
});
