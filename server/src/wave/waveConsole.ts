// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The console lines that recording a waveform adds or changes
 * (docs/waveform_viewer_spec.md § 7.5, § 7.6). Pure.
 */

const MIB = 1_048_576;

/**
 * Icarus's notice that the dump file was opened. Shown only when the student's own
 * `$dumpfile` opened it; HDLBoard's own recording is not the student's business (§ 7.6).
 */
export function isOwnDumpNotice(line: string, waveFile: string): boolean {
  return line.trim() === `VCD info: dumpfile ${waveFile} opened for output.`;
}

/**
 * A waveform limit as the student reads it (docs/impl_wave_limit_slider.md): whole MiB as
 * `16 MiB`, any other size exactly, in bytes – never a rounded `0.0 MiB`. The page's copy is
 * `src/components/waveform/waveLimit.ts`; the two must agree.
 */
export function limitText(bytes: number): string {
  if (bytes > 0 && bytes % MIB === 0) return `${bytes / MIB} MiB`;
  return `${String(bytes).replace(/\B(?=(\d{3})+$)/g, ',')} bytes`;
}

/** Why the size guard stopped a run, and what to do about it (§ 7.5). */
export function sizeLimitMessage(maxBytes: number): string {
  return (
    `The waveform passed the ${limitText(maxBytes)} limit, so the simulation was stopped there. ` +
    'A testbench that never ends can cause this: end it with std.env.stop; (VHDL-2008) or $finish; (Verilog) when the test is done.'
  );
}

/**
 * A run that the guard did not stop, but whose waveform ended up over the limit: it passed
 * the limit between two checks. Says nothing of how the run ended – its own report does.
 */
export function overLimitMessage(maxBytes: number): string {
  return `The waveform passed the ${limitText(maxBytes)} limit and is marked as too large.`;
}

/** A run with the student's own `$dumpfile` that left no file HDLBoard can show (§ 7.3). */
export const OWN_DUMP_MISSING_MESSAGE =
  'Your testbench writes its own waveform settings, so HDLBoard could not record this run. Remove $dumpfile/$dumpvars to use the viewer.';
