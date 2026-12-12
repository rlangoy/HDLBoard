// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Runs with nothing to look at (docs/waveform_viewer_spec.md § 8.7): a testbench that ends
 * before any time has passed, and one in which no signal ever changes. Both are what a
 * beginner gets from a testbench without a test in it yet, so the view says what is
 * missing instead of showing an empty drawing. Pure.
 */

import { languageOfName } from '../workbench/fileKinds';
import type { RunMoments } from './initialView';
import type { Trace, WaveformData } from './model';

export type TestLanguage = 'vhdl' | 'verilog';

export const NO_CHANGE_NOTE =
  'No signal changed during this run, so every trace is a flat line. Give the inputs new values in the testbench, and let some time pass after each one.';

/**
 * Whether the run ended at 0 ns by itself: there is no time axis to draw. A run that a
 * failing check stopped there is drawn, with its error marked.
 */
export function endedAtOnce(data: WaveformData, moments: RunMoments): boolean {
  const { firstError, lastReportFs = 0 } = moments;
  return data.source.status === 'complete' && data.endTime === 0 && firstError === undefined && lastReportFs === 0;
}

/** A trace's first value is at time 0; a later time is a change. */
const changesLater = ({ times }: Trace): boolean => times.length > 0 && times[times.length - 1] > 0;

/** Whether time passed and every signal kept its value. */
export function nothingChanged(data: WaveformData): boolean {
  return data.endTime > 0 && ![...data.traces.values()].some(changesLater);
}

/** The testbench's language, from its file's name; without one, from who writes the format by default. */
export function testLanguage(data: WaveformData, fileName: string | undefined): TestLanguage {
  const named = fileName === undefined ? undefined : languageOfName(fileName);
  return named ?? (data.source.format === 'vcd' ? 'verilog' : 'vhdl');
}

const EXAMPLES: Readonly<Record<TestLanguage, string>> = {
  vhdl: [
    "a <= '1';         -- give the input a value",
    'wait for 10 ns;   -- let time pass, so the design can react',
    "a <= '0';",
    'wait for 10 ns;',
    'std.env.finish;   -- end the simulation: keep it last',
  ].join('\n'),
  verilog: [
    'a = 1;     // give the input a value',
    '#10;       // let time pass, so the design can react',
    'a = 0;',
    '#10;',
    '$finish;   // end the simulation: keep it last',
  ].join('\n'),
};

/** A first test for an input named `a`. */
export function exampleTest(language: TestLanguage): string {
  return EXAMPLES[language];
}
