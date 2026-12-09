// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * How large a run's waveform may grow (docs/impl_wave_limit_slider.md). Pure.
 *
 * - The **server limit**: what a run gets when its client asks for nothing –
 *   `HDL_MAX_WAVE_BYTES`, else 16 MiB, as before the slider.
 * - The **allowed ceiling**: how far a client's `WAVE-LIMIT` request is honoured. Only the
 *   desktop app sets one (128 MiB); without it, the ceiling is the server limit, so no
 *   client can raise a hosted or self-hosted backend's limit.
 */

import { MAX_WAVE_BYTES, readIntSettingIfSet } from '../settings.js';

/** The first protocol whose client may send `WAVE-LIMIT` and reads the limit in `WAVE-READY`. */
export const WAVE_LIMIT_PROTOCOL = 11;

export interface WaveLimits {
  readonly serverLimit: number;
  readonly ceiling: number;
}

/** Not a positive safe integer of bytes. */
function invalidBytes(value: number): boolean {
  return !Number.isSafeInteger(value) || value <= 0;
}

/**
 * The backend's limits, once at startup. `ceilingOption` is the desktop app's; an
 * administrator's own `HDL_MAX_WAVE_BYTES` caps it, so no request passes a value they set.
 * Throws on an invalid option: a wrong build must not start with a limit nobody chose.
 */
export function resolveWaveLimits(ceilingOption: number | undefined, env: NodeJS.ProcessEnv = process.env): WaveLimits {
  if (ceilingOption !== undefined && invalidBytes(ceilingOption)) {
    throw new Error(`maxWaveRequestBytes must be a positive whole number of bytes, got ${String(ceilingOption)}`);
  }
  // An invalid value is warned about once, and counts as not set.
  const administrators = readIntSettingIfSet(MAX_WAVE_BYTES, env);
  const serverLimit = administrators ?? MAX_WAVE_BYTES.fallback;
  if (ceilingOption === undefined) return { serverLimit, ceiling: serverLimit };
  return { serverLimit, ceiling: administrators === undefined ? ceilingOption : Math.min(ceilingOption, administrators) };
}

/**
 * The limit of one run: the client's request clamped to the ceiling, else the server limit –
 * and never above the ceiling, so a client on the desktop that asks for nothing cannot pass
 * it either when an administrator set the server limit higher.
 */
export function runWaveLimit(limits: WaveLimits, requested: number | undefined): number {
  return Math.min(requested ?? limits.serverLimit, limits.ceiling);
}
