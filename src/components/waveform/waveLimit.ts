// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The desktop app's waveform limit (docs/impl_wave_limit_slider.md): the slider's range,
 * and how a limit is written for the student. `limitText` is the page's copy of the
 * backend's (server/src/wave/waveConsole.ts); the two must agree.
 */

export const MIB = 1_048_576;
/** The slider's range and step, in MiB. The lowest is the backend's own default limit. */
export const WAVE_LIMIT_MIN_MIB = 16;
export const WAVE_LIMIT_MAX_MIB = 128;
export const WAVE_LIMIT_STEP_MIB = 16;
export const DEFAULT_WAVE_LIMIT_MIB = WAVE_LIMIT_MIN_MIB;

/** Whether `mib` is one of the slider's own values: whole, in range, on a step. */
export function isWaveLimitMib(mib: number): boolean {
  return (
    Number.isInteger(mib) &&
    mib >= WAVE_LIMIT_MIN_MIB &&
    mib <= WAVE_LIMIT_MAX_MIB &&
    (mib - WAVE_LIMIT_MIN_MIB) % WAVE_LIMIT_STEP_MIB === 0
  );
}

/** A limit as the student reads it: whole MiB as `16 MiB`, any other size exactly, in bytes. */
export function limitText(bytes: number): string {
  if (bytes > 0 && bytes % MIB === 0) return `${bytes / MIB} MiB`;
  return `${String(bytes).replace(/\B(?=(\d{3})+$)/g, ',')} bytes`;
}
