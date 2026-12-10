// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Whether the run that just ended was stopped by the backend's size guard
 * (docs/impl_wave_limit_question.md). `DONE` names no run, so the run's own `WAVE-READY`
 * is kept until it ends: one socket carries every run, but a run starts only after the
 * last one's end has been handled. The guard's stop is `WAVE-READY … size-limit` with a
 * limit, then `DONE stopped`; a student's Stop says `stopped`, and a run that ended by
 * itself over its limit ends with its own `DONE completed` or an `ERROR`.
 */

import type { WaveReady } from '../workbench/hdlClient';

export class RunEndWatch {
  private ready: WaveReady | null = null;

  /** A run starts: an earlier run's `WAVE-READY` says nothing about it. */
  started(): void {
    this.ready = null;
  }

  /** The running run offered its waveform. */
  offered(ready: WaveReady): void {
    this.ready = ready;
  }

  /**
   * The run ended, with `DONE <reason>`, or with no reason (an `ERROR`, a closed socket):
   * its limit in bytes when the guard stopped it, else undefined. The run is forgotten.
   */
  ended(reason?: string): number | undefined {
    const ready = this.ready;
    this.ready = null;
    if (reason !== 'stopped' || ready?.status !== 'size-limit') return undefined;
    return ready.limit;
  }
}
