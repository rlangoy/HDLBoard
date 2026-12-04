// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which signals the replay records (docs/impl_values_at_error.md § 4.7). A survey
 * replays the run's first moment with every signal recorded, and lists them all
 * (`--write-wave-opt`). Each signal's changes there give its rate; the fastest — a
 * 50 MHz clock writes 100 000 changes per simulated ms — are left out until the whole
 * replay fits a budget of changes, so a long run is replayed in seconds. Pure.
 */

/** About a second of GHDL's time per million changes written: the replay's budget is a few seconds. */
export const MAX_REPLAY_CHANGES = 5_000_000;

export interface SurveyResult {
  /** The lines of GHDL's `--write-wave-opt` file: one signal path each, `/tb/gen/u/x`. */
  readonly waveLines: readonly string[];
  /** Each signal's changes in the survey, by VCD path below the testbench (`gen(0).u.x`). */
  readonly changes: ReadonlyMap<string, number>;
  /** How much simulated time the survey covered, in ms. */
  readonly surveyedMs: number;
}

export interface RecordingPlan {
  /** The `--read-wave-opt` file for the replay. */
  readonly waveOptions: string;
  /** The VCD paths left out for changing too often. */
  readonly fast: readonly string[];
}

export interface RecordingScope {
  /** The scope recorded below the testbench: `uut` for a board run, `` for a testbench run. */
  readonly root: string;
  /** How long the replay runs, in simulated ms. */
  readonly durationMs: number;
  readonly budget?: number;
}

const WAVE_OPTIONS_HEADER = '$ version 1.1\n';

/** A wave option line as a path below the testbench: `/hdl_board_tb/uut/x` → `uut.x`; undefined for a comment. */
export function waveLineKey(line: string): string | undefined {
  const [beforeSlash, testbench, ...below] = line.trim().split('/');
  if (beforeSlash !== '' || testbench === undefined || below.length === 0) return undefined;
  return below.join('.').toLowerCase();
}

/** A VCD path without its generate indices, as the wave option file names it: `gen(0).u.x` → `gen.u.x`. */
export const pathKey = (path: string): string => path.replace(/\([^)]*\)/g, '');

const isUnder = (key: string, root: string): boolean => root === '' || key === root || key.startsWith(`${root}.`);

/** Each key's changes per simulated ms in the survey. */
function ratesByKey({ changes, surveyedMs }: SurveyResult): Map<string, number> {
  const rates = new Map<string, number>();
  const ms = Math.max(surveyedMs, Number.EPSILON);
  for (const [path, count] of changes) rates.set(pathKey(path), (rates.get(pathKey(path)) ?? 0) + count / ms);
  return rates;
}

/** The keys to leave out: the fastest first, until the rest fits the budget over the replay. */
function fastKeys(rates: ReadonlyMap<string, number>, { durationMs, budget = MAX_REPLAY_CHANGES }: RecordingScope): Set<string> {
  const byRate = [...rates].sort(([, a], [, b]) => b - a);
  let expected = byRate.reduce((sum, [, rate]) => sum + rate * durationMs, 0);
  const fast = new Set<string>();
  for (const [key, rate] of byRate) {
    if (expected <= budget || rate === 0) break;
    fast.add(key);
    expected -= rate * durationMs;
  }
  return fast;
}

/** The wave option file for the replay, and the signals it leaves out. */
export function recordingPlan(survey: SurveyResult, scope: RecordingScope): RecordingPlan {
  const rates = new Map([...ratesByKey(survey)].filter(([key]) => isUnder(key, scope.root)));
  const fast = fastKeys(rates, scope);
  const kept = new Set(
    survey.waveLines.filter((line) => {
      const key = waveLineKey(line);
      return key !== undefined && isUnder(key, scope.root) && !fast.has(key);
    }),
  );
  return {
    waveOptions: WAVE_OPTIONS_HEADER + [...kept].map((line) => `${line.trim()}\n`).join(''),
    fast: [...survey.changes.keys()].filter((path) => fast.has(pathKey(path))),
  };
}
