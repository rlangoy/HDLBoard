// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One replay of a run that stopped on a runtime error, and the values it found
 * (docs/impl_values_at_error.md § 4.5): the run's own design, once more, with its
 * inputs at their times, recording a VCD of the design into a pipe. The values are
 * kept only when the replay stops as the run did (D3).
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunPlan, SimEngine, ValuesReplay } from '../engines/types.js';
import { crashOf, explainingReport, reportOf, type SimulatorExit, type SimulatorReport } from '../runFailure.js';
import type { BatchHandle } from '../runtime.js';
import { instanceScopes, type InstanceScope } from './instanceTree.js';
import { VcdLastValues, type LastValues, type VcdLimits } from './vcdLastValues.js';
import { openVcdPipe } from './vcdPipe.js';
import { recordingPlan, waveLineKey, type RecordingPlan } from './recordingPlan.js';

/** The values of a run at its error, as `VALUES` sends them (§ 4.6). */
export interface StoppedValues extends LastValues {
  readonly scopes: readonly InstanceScope[];
  /** Signals left out of the replay for changing too often, a clock above all (§ 4.7). */
  readonly fast: readonly string[];
}

/** Why a replay found no values. */
export type ValuesFailure = 'different' | 'too-long' | 'failed';

export type ValuesOutcome = { readonly ok: true; readonly values: StoppedValues } | { readonly ok: false; readonly failure: ValuesFailure };

/** What the run that stopped left for its replay. */
export interface StoppedRun {
  readonly engine: SimEngine;
  readonly plan: RunPlan;
  /** The report that stopped it. */
  readonly report: SimulatorReport;
  /** A board run's input log, relative to `plan.dir`. */
  readonly inputLog?: string;
  /** The bytes the run's SPI memory started with, relative to `plan.dir`. */
  readonly spiSeed?: string;
  /** How far a board run got, in ms: its last heartbeat, or 0 before the first. */
  readonly heartbeatMs?: number;
  /** When a board run applied its last logged input, in fs; undefined when it logged none. */
  readonly lastInputFs?: bigint;
}

export interface ValuesRunOptions {
  readonly timeoutMs: number;
  /** Numbers the replay's files, so two in one folder never share one. */
  readonly id: number;
}

/** A board run's heartbeat comes every 20 ms: the error came before the next one, and a margin is kept. */
const STOP_MARGIN_MS = 40;
/** The most lines of the replay's own output read for the instance tree. */
const MAX_OUTPUT_LINES = 20_000;
const MS_IN_FS = 1_000_000_000_000n;
/** How long what the replay wrote may take to drain from the pipe once it has exited. */
const PIPE_DRAIN_MS = 5000;
/** The survey replays this much of the run, in simulated ms: a 50 MHz clock changes 100 000 times. */
const SURVEY_MS = 1;
const SURVEY_TIMEOUT_MS = 15_000;
/** The survey counts the changes of every signal, however many: one value of each is all it keeps. */
/** What the survey may hold of values at once: past it a signal goes uncounted, and the replay time limit still holds. */
const SURVEY_MAX_CHARS = 16_777_216;
/** Wider than any signal of a design: the survey counts every one. */
const SURVEY_MAX_VALUE_CHARS = 1_048_576;
const SURVEY_LIMITS: VcdLimits = { maxSignals: 1_000_000, maxValueChars: SURVEY_MAX_VALUE_CHARS, maxTotalChars: SURVEY_MAX_CHARS };
/** A testbench that outlives its survey is taken to run this long, in simulated ms. */
const TESTBENCH_ASSUMED_MS = 1000;
/** What a board replay records: the student's top, below the board testbench. */
const BOARD_ROOT = 'uut';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref());

/** The board testbench's design, or a testbench with everything it holds (§ 4.2). */
function waveOptionsText(plan: RunPlan): string {
  const root = plan.mode === 'board' ? 'hdl_board_tb/uut' : plan.runTarget.toLowerCase();
  return `$ version 1.1\n/${root}/**\n`;
}

/** A report without the program's name, which differs between `ghdl` and `C:\…\ghdl.exe`. */
const withoutProgram = (line: string): string => line.replace(/^.*?:error:/, ':error:');

/**
 * Whether the replay stopped as the run did: with the same report, and, for a board run,
 * after its last input and inside the heartbeat window the run stopped in (§ 3, D3).
 */
export function stoppedTheSame(run: StoppedRun, replayReport: SimulatorReport | null, stopFs: bigint | undefined): boolean {
  if (replayReport === null || withoutProgram(replayReport.line) !== withoutProgram(run.report.line)) return false;
  if (run.plan.mode !== 'board') return true;
  if (stopFs === undefined) return false;
  const afterInputs = run.lastInputFs === undefined || stopFs >= run.lastInputFs;
  return afterInputs && stopFs >= BigInt(run.heartbeatMs ?? 0) * MS_IN_FS;
}

/** The replay's own output: GHDL's instance tree, and the report that stopped it. */
class ReplayOutput {
  readonly lines: string[] = [];
  report: SimulatorReport | null = null;

  readonly accept = (line: string): void => {
    if (this.lines.length < MAX_OUTPUT_LINES) this.lines.push(line);
    const report = reportOf(line, false);
    if (report !== undefined) this.report = explainingReport(this.report, report);
  };
}

/**
 * Whether a pass ended as a run does: at its stop time (exit 0), or stopped by a report of
 * its own with no sign of a crash (no signal, no exit code of 128 or more such as Windows'
 * 0xC0000005, no crash text). A nonzero exit with no report is not.
 */
export function exitedAsARun(exit: SimulatorExit, report: SimulatorReport | null): boolean {
  if (exit.code === 0 && exit.signal === null) return true;
  return report?.stops === true && exit.code !== null && crashOf(exit) === undefined;
}

/** A replay under way: its outcome, and how to end it early. */
export interface ValuesRun {
  readonly outcome: Promise<ValuesOutcome>;
  /** Kills the replay; the outcome then resolves once its process and pipe are closed. */
  cancel(): void;
}

/** What a replay's passes share: whether it was cancelled, and who learns of each process started. */
interface PassControl {
  cancelled: boolean;
  handle?: BatchHandle;
  /** Ends the wait for a pass's pipe to drain: a cancelled replay waits for nothing. */
  stopWaiting?: () => void;
}

/** The replay's files, named by `id`, relative to the run's folder. */
function replayFiles(run: StoppedRun, id: number) {
  return {
    waveOptions: `values-${id}.opt`,
    signalList: `values-${id}-signals.opt`,
    uartLog: run.plan.uart?.tx === true ? `values-${id}-uart.txt` : undefined,
    spi: run.spiSeed === undefined ? undefined : { seed: run.spiSeed, log: `values-${id}-spi-log.txt`, state: `values-${id}-spi-state.txt` },
  };
}

type ReplayFiles = ReturnType<typeof replayFiles>;

/** What every pass of the replay gets: the inputs and how far to go. */
function basePass(run: StoppedRun, files: ReplayFiles): Omit<ValuesReplay, 'vcd'> {
  const board = run.plan.mode === 'board';
  return {
    inputLog: board ? run.inputLog : undefined,
    stopTimeMs: board ? (run.heartbeatMs ?? 0) + STOP_MARGIN_MS : undefined,
    uartLog: files.uartLog,
    spi: files.spi,
  };
}

/** One pass's process, its output and its VCD. */
export interface PassResult {
  readonly timedOut: boolean;
  /** It exited as a run does: at its stop time, or on a report of its own; not killed, not crashed. */
  readonly exitedCleanly: boolean;
  readonly output: ReplayOutput;
  readonly vcd: VcdLastValues;
  /** Everything the pass wrote into the pipe was read. */
  readonly drained: boolean;
}

/** Runs the design once with `replay`, its VCD read from a pipe until the pass has exited and the pipe is drained. */
interface PassOptions {
  readonly control: PassControl;
  readonly timeoutMs: number;
  /** The survey counts every signal; the replay keeps what one VALUES frame may carry. */
  readonly limits?: VcdLimits;
}

async function runPass(run: StoppedRun, replay: Omit<ValuesReplay, 'vcd'>, { control, timeoutMs, limits }: PassOptions): Promise<PassResult> {
  const startValues = run.engine.startValuesRun;
  if (startValues === undefined || control.cancelled) throw new Error('no replay');
  const vcd = new VcdLastValues(limits);
  const output = new ReplayOutput();
  const pipe = await openVcdPipe(run.plan.dir, (text) => vcd.push(text));
  try {
    const handle = startValues(run.plan, { ...replay, vcd: pipe.name }, { onOutput: output.accept, timeoutMs });
    control.handle = handle;
    if (control.cancelled) handle.kill();
    const result = await handle.done;
    pipe.writerExited();
    const cancelled = new Promise<boolean>((resolve) => {
      control.stopWaiting = () => resolve(false);
      if (control.cancelled) resolve(false);
    });
    const drained = await Promise.race([pipe.ended, delay(PIPE_DRAIN_MS).then(() => false), cancelled]);
    const exitedCleanly = exitedAsARun({ code: result.code, stderr: result.stderr, signal: result.signal ?? null }, output.report);
    return { timedOut: result.timedOut, exitedCleanly, output, vcd, drained };
  } finally {
    pipe.close();
  }
}

/** The signals of a file GHDL listed them in; undefined when there is none. */
function signalLines(path: string): string[] | undefined {
  try {
    return readFileSync(path, 'latin1').split(/\r?\n/);
  } catch {
    return undefined;
  }
}

const msOf = (timeFs: string | undefined): number => Number(BigInt(timeFs ?? '0')) / Number(MS_IN_FS);

/** How long the replay runs: a board run to its stop time; a testbench as far as its survey got, if it ended there. */
function durationOf(base: Omit<ValuesReplay, 'vcd'>, survey: PassResult): number {
  if (base.stopTimeMs !== undefined) return base.stopTimeMs;
  return survey.output.report === null ? TESTBENCH_ASSUMED_MS : msOf(survey.vcd.result().timeFs);
}

/** The survey ran to its end, every change read: its counts can be trusted. */
const surveyComplete = (pass: PassResult): boolean =>
  pass.drained && pass.exitedCleanly && !pass.timedOut && pass.vcd.result().timeFs !== undefined;

/**
 * The survey (§ 4.7): the run's first moment, every signal recorded and listed, to see
 * which change too often for the replay to record them. Without it, the whole design is recorded.
 */
async function survey(run: StoppedRun, files: ReplayFiles, control: PassControl): Promise<RecordingPlan> {
  const { dir } = run.plan;
  const base = basePass(run, files);
  const replay = { ...base, stopTimeMs: Math.min(SURVEY_MS, base.stopTimeMs ?? SURVEY_MS), listSignals: files.signalList };
  const pass = await runPass(run, replay, { control, timeoutMs: SURVEY_TIMEOUT_MS, limits: SURVEY_LIMITS });
  const waveLines = surveyComplete(pass) ? signalLines(join(dir, files.signalList)) : undefined;
  // A survey that did not finish, or listed no signal, says nothing: the whole design is recorded.
  if (waveLines === undefined || !waveLines.some((line) => waveLineKey(line) !== undefined)) return { waveOptions: waveOptionsText(run.plan), fast: [] };
  // A survey that stopped on a report went as far as the replay will: the replay costs what it did,
  // so the whole design is recorded. Its rates would not do: a few first values in a moment are no rate.
  if (pass.output.report !== null) return { waveOptions: waveOptionsText(run.plan), fast: [] };
  const surveyResult = { waveLines, changes: pass.vcd.changeCounts(), surveyedMs: msOf(pass.vcd.result().timeFs) };
  return recordingPlan(surveyResult, { root: run.plan.mode === 'board' ? BOARD_ROOT : '', durationMs: durationOf(base, pass) });
}

/** The replay's values, when it stopped as the run did. */
export function judge(run: StoppedRun, pass: PassResult, fast: readonly string[]): ValuesOutcome {
  if (pass.timedOut) return { ok: false, failure: 'too-long' };
  const values = pass.vcd.result();
  // A replay that crashed after its report may not have written its last values.
  if (!pass.drained || !pass.exitedCleanly || values.timeFs === undefined) return { ok: false, failure: 'failed' };
  if (!stoppedTheSame(run, pass.output.report, BigInt(values.timeFs))) return { ok: false, failure: 'different' };
  return { ok: true, values: { ...values, fast, scopes: instanceScopes(pass.output.lines) } };
}

/** Starts the replay of `run`; never throws: a failure to start is an outcome. */
export function startValuesRun(run: StoppedRun, options: ValuesRunOptions): ValuesRun {
  const control: PassControl = { cancelled: false };
  const outcome = replay(run, options, control).catch((): ValuesOutcome => ({ ok: false, failure: 'failed' }));
  return {
    outcome,
    cancel: () => {
      control.cancelled = true;
      control.handle?.kill();
      control.stopWaiting?.();
    },
  };
}

async function replay(run: StoppedRun, { timeoutMs, id }: ValuesRunOptions, control: PassControl): Promise<ValuesOutcome> {
  const { dir } = run.plan;
  const files = replayFiles(run, id);
  try {
    const plan = await survey(run, files, control);
    writeFileSync(join(dir, files.waveOptions), plan.waveOptions);
    const pass = await runPass(run, { ...basePass(run, files), waveOptions: files.waveOptions }, { control, timeoutMs });
    return judge(run, pass, plan.fast);
  } finally {
    removeQuietly(dir, files.waveOptions, files.signalList, files.uartLog, files.spi?.log, files.spi?.state);
  }
}

/** Removes the replay's files; one Windows still holds is left for the session's teardown. */
function removeQuietly(dir: string, ...names: readonly (string | undefined)[]): void {
  for (const name of names) {
    if (name === undefined) continue;
    try {
      rmSync(join(dir, name), { force: true });
    } catch {
      // Still held: the session folder goes at teardown.
    }
  }
}
