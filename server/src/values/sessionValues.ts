// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One session's values at a runtime error (docs/impl_values_at_error.md § 4.5): whether
 * a run that stopped on an error is replayed, the replay under way, and what the
 * student is told. The session tells it when a run stops on an error, and when a new
 * Run, Stop, Reset or the session's end makes the replay pointless; the session's next
 * compile waits for `settled`, so the replay never reads a library being rewritten.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunPlan, SimEngine } from '../engines/types.js';
import type { ServerFrame } from '../protocol.js';
import type { SimulatorReport } from '../runFailure.js';
import { SynthSlots } from '../synthCheck.js';
import { readIntSetting, VALUES_MAX_CONCURRENT } from '../settings.js';
import { startValuesRun, type StoppedRun, type ValuesOutcome, type ValuesRun } from './valuesRun.js';
import { valuesFailureText, VALUES_BUSY_TEXT, VALUES_READY_TEXT, VALUES_UART_TEXT } from './valuesText.js';

/** The replays that may run at once on the whole server (HDL_VALUES_MAX_CONCURRENT): slots like the synthesis checks'. */
export const SERVER_VALUES_SLOTS = new SynthSlots(readIntSetting(VALUES_MAX_CONCURRENT));

/** The first protocol whose client reads `VALUES` (§ 4.6). */
export const VALUES_PROTOCOL = 10;

export interface SessionValuesOptions {
  readonly send: (frame: ServerFrame) => void;
  readonly timeoutMs: number;
  readonly slots: SynthSlots;
}

/** A run that stopped on an error, as the session knows it. */
export interface FailedRun {
  readonly engine: SimEngine;
  readonly plan: RunPlan;
  /** The report that stopped it; null for a crash, which is never replayed. */
  readonly report: SimulatorReport | null;
  /** A board run's input log and heartbeat, relative to `plan.dir`. */
  readonly inputLog?: string;
  readonly heartbeat?: string;
  /** The bytes its SPI memory started with, when it had one: the replay's start with them too. */
  readonly spiSeed?: string;
  /** The run got RS232 bytes, whose timing is not logged (D7). */
  readonly hadUartInput: boolean;
}

/** One logged input, `<ms> <ns> <bits>` (§ 4.1), as a time in fs. */
const LOG_LINE = /^(?<ms>\d+) (?<ns>\d+) /;
const FS_PER_MS = 1_000_000_000_000n;
const FS_PER_NS = 1_000_000n;

/** The text of `name` in `dir`, or undefined when it cannot be read. */
function readText(dir: string, name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  try {
    return readFileSync(join(dir, name), 'utf8');
  } catch {
    return undefined;
  }
}

/** When the run applied its last logged input, in fs: the log's last whole line. */
export function lastInputFs(log: string | undefined): bigint | undefined {
  const lines = (log ?? '').split(/\r?\n/).filter((line) => line !== '');
  const groups = LOG_LINE.exec(lines.at(-1) ?? '')?.groups;
  return groups === undefined ? undefined : BigInt(groups.ms) * FS_PER_MS + BigInt(groups.ns) * FS_PER_NS;
}

/** The run's last heartbeat, in ms of simulated time; 0 before its first. */
function heartbeatMsOf(text: string | undefined): number {
  const ms = parseInt(text ?? '', 10);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * What the replay of `run` needs; undefined for a board run whose input log cannot be
 * read, as its replay would not get the run's inputs. An empty log is replayed as one: no input.
 */
export function stoppedRunOf({ engine, plan, inputLog, heartbeat, spiSeed }: FailedRun, report: SimulatorReport): StoppedRun | undefined {
  if (plan.mode !== 'board') return { engine, plan, report, spiSeed };
  const log = readText(plan.dir, inputLog);
  if (log === undefined) return undefined;
  return { engine, plan, report, inputLog, spiSeed, heartbeatMs: heartbeatMsOf(readText(plan.dir, heartbeat)), lastInputFs: lastInputFs(log) };
}

export class SessionValues {
  /** The client reads `VALUES` (protocol 10): replays are for such a client only. */
  enabled = false;
  private running: ValuesRun | null = null;
  private replays = 0;
  private closed = false;
  private settledPromise: Promise<void> = Promise.resolve();

  constructor(private readonly options: SessionValuesOptions) {}

  /** Resolves once no replay is running: the next compile waits for it. */
  get settled(): Promise<void> {
    return this.settledPromise;
  }

  /**
   * A run stopped on an error, before its `ERROR` is sent. When the run has values to look
   * for, `VALUES-PENDING` goes now, so the page keeps its socket open; the rest comes after
   * the `ERROR`, and ends with `VALUES` or `VALUES-NONE`, the reason in a `LOG` first.
   */
  start(run: FailedRun): void {
    this.cancel();
    const { report } = run;
    if (this.closed || !this.enabled || report === null || !report.stops || run.engine.startValuesRun === undefined) return;
    this.send({ verb: 'VALUES-PENDING' });
    const launch = setImmediate(() => this.launch(run, report));
    this.running = { outcome: Promise.resolve({ ok: false, failure: 'failed' }), cancel: () => clearImmediate(launch) };
  }

  /** A new Run: the replay is killed, and its outcome never sent. */
  cancel(): void {
    this.running?.cancel();
    this.running = null;
  }

  /**
   * Stop or Reset: the replay is killed, and a page still waiting for it hears `VALUES-NONE`,
   * as its `VALUES-PENDING` may have crossed the STOP or RESET on the way.
   */
  withdraw(): void {
    const announced = this.running !== null;
    this.cancel();
    if (announced) this.send({ verb: 'VALUES-NONE' });
  }

  /** The replay itself, when the run qualifies (D7) and a slot is free. */
  private launch(run: FailedRun, report: SimulatorReport): void {
    this.running = null;
    if (run.hadUartInput) return this.giveUp(VALUES_UART_TEXT);
    const stopped = stoppedRunOf(run, report);
    if (stopped === undefined) return this.giveUp(valuesFailureText('failed', this.options.timeoutMs));
    const release = this.options.slots.take();
    if (release === undefined) return this.giveUp(VALUES_BUSY_TEXT);
    const replay = startValuesRun(stopped, { timeoutMs: this.options.timeoutMs, id: ++this.replays });
    this.running = replay;
    this.settledPromise = replay.outcome.then((outcome) => {
      release();
      if (this.running !== replay) return;
      this.running = null;
      this.answer(outcome);
    });
  }

  /** The session has ended: the replay is killed, and nothing more is sent. */
  close(): void {
    this.closed = true;
    this.cancel();
  }

  private answer(outcome: ValuesOutcome): void {
    if (!outcome.ok) return this.giveUp(valuesFailureText(outcome.failure, this.options.timeoutMs));
    this.send({ verb: 'LOG', text: VALUES_READY_TEXT });
    this.send({ verb: 'VALUES', values: outcome.values });
  }

  /** No values: why, then `VALUES-NONE`, which lets the page close its socket. */
  private giveUp(reason: string): void {
    this.send({ verb: 'LOG', text: reason });
    this.send({ verb: 'VALUES-NONE' });
  }

  private send(frame: ServerFrame): void {
    if (!this.closed) this.options.send(frame);
  }
}
