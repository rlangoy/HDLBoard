// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The one-line notes above the waveform (FR-12, § 8.7) – how the run ended when it did
 * not complete, a waveform from the previous run – and the help text of the ⋯ menu.
 */

import type { RunWaveStatus, WaveformData, WaveSource } from './model';
import { NO_CHANGE_NOTE, nothingChanged } from './quietRun';
import { limitText, MIB, WAVE_LIMIT_MAX_MIB } from './waveLimit';
import type { WaveState } from './waveState';

const STATUS_NOTE: Readonly<Record<Exclude<RunWaveStatus, 'complete'>, string>> = {
  stopped: 'You stopped this run: the waveform shows it up to that point.',
  timeout: 'This run took too long and was stopped: the waveform shows it up to there.',
  // From a backend that does not name the run's limit: one that only ever marked a waveform it stopped.
  'size-limit': 'The waveform got too large, so the simulation was stopped: it shows the run up to there. End the testbench when the test is done.',
};

/** Where the desktop app's waveform limit is raised (docs/impl_wave_limit_slider.md). */
export const RAISE_LIMIT_ADVICE = 'Raise the limit in Settings → Simulation → Waveforms.';

/** The desktop app's slider, when there is one: the note then says where to raise the limit. */
export interface LimitAdvice {
  readonly sliderMib: number;
}

/**
 * A waveform over its run's limit. Neutral: the run may have completed – it passed the
 * limit between two checks – so how it ended is the console's and the run's to say. The
 * advice only where it can help: the run's limit is below the slider's top, and the slider
 * is not already above it (raised since, or capped by the backend).
 */
function overLimitNote(limitBytes: number, advice: LimitAdvice | undefined): string {
  const note = `This waveform passed the ${limitText(limitBytes)} size limit.`;
  const canRaise = advice !== undefined && limitBytes < WAVE_LIMIT_MAX_MIB * MIB && advice.sliderMib * MIB <= limitBytes;
  return canRaise ? `${note} ${RAISE_LIMIT_ADVICE}` : note;
}

function statusNote(source: WaveSource, advice: LimitAdvice | undefined): string | undefined {
  if (source.status === 'complete') return undefined;
  if (source.status === 'size-limit' && source.limitBytes !== undefined) return overLimitNote(source.limitBytes, advice);
  return STATUS_NOTE[source.status];
}

const STALE_NOTE = 'From the previous run – the new run’s waveform appears when it is ready.';
const TRUNCATED_NOTE = 'The waveform file ended early: it is shown up to there.';

const flatNote = (data: WaveformData | null): string | undefined => (data !== null && nothingChanged(data) ? NO_CHANGE_NOTE : undefined);

export function notesFor(state: WaveState, data: WaveformData | null, advice?: LimitAdvice): string[] {
  const source = data?.source;
  const notes: Array<string | null | undefined> = [
    state.stale ? STALE_NOTE : undefined,
    state.noWaveNote,
    source === undefined ? undefined : statusNote(source, advice),
    flatNote(data),
    source?.truncated && source.status === 'complete' ? TRUNCATED_NOTE : undefined,
  ];
  return notes.filter((note): note is string => typeof note === 'string');
}

export function WaveNotes({ notes }: { readonly notes: readonly string[] }) {
  return (
    <>
      {notes.map((note) => (
        <p key={note} className="wv-note">
          {note}
        </p>
      ))}
    </>
  );
}

export function WaveHelp({ onClose }: { readonly onClose: () => void }) {
  return (
    <div className="wv-help">
      <p>
        Click in the waveform to place the cursor, or drag on the time ruler; the values at the cursor are listed beside the names. Drag
        across the waveform to zoom into that part. The mouse wheel scrolls in time, Ctrl + wheel zooms, a double-click on a bus zooms to
        that value. ← and → jump to the previous and next change of the selected signal; Shift + ← and → move the cursor a little.
      </p>
      <p>
        Tick a signal in the folders below to show its trace; untick it to hide it again. ▸ beside a vector shows its bits. Right-click a
        signal for “Show as” and Go to declaration.
      </p>
      <p>
        Drag a signal by its name to change the order, or select it and press Alt + ↑ or ↓. Signals move within their own section, TB or
        RTL. The order and the signals shown are saved with the project.
      </p>
      <p>The waveform shows each signal’s value at the end of every time step; delta cycles are not shown.</p>
      <button type="button" className="wv-button wv-button--text" onClick={onClose}>
        Close help
      </button>
    </div>
  );
}
