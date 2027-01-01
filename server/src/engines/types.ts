// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The vocabulary the simulator engines share (docs/Verilog_implementation_plan.md
 * § 5.7). `Session` orchestrates a run — the stimulus queue, output polling, pacing,
 * teardown — and is engine-independent; everything specific to one simulator sits
 * behind `SimEngine`.
 */

import type { CompilerOptions } from '../compilerOptions.js';
import type { ErrorStage, VhdlFileInput, WaveFormat } from '../protocol.js';
import type { BatchHandle, RunHandle } from '../runtime.js';
import type { BoardIo } from './boardPorts.js';
import type { SpiPinNames, SpiRole } from '../spi/spiFrame.js';
import type { SpiFileNames } from '../spi/spiRun.js';
import type { UartPinNames } from '../uart/uartFrame.js';
import type { UartFileNames } from '../uart/uartRun.js';

export type Language = 'vhdl' | 'verilog';

/**
 * Where a board run exchanges data with the session, as file names relative to the
 * session directory (never absolute: M11).
 */
export interface BoardFiles {
  /** The queue of pending switch and key changes, one `<seq> <SW10><KEY4>` line each. */
  readonly input: string;
  /** The board state the testbench publishes: `<52 bits> <last applied seq>`. */
  readonly output: string;
  /** How far the simulation has got, in milliseconds of simulated time — read to pace it. */
  readonly heartbeat: string;
  /** A FIFO the testbench blocks on for pacing grants; absent when pacing comes through stdin. */
  readonly pacing?: string;
  /** The RS232 terminal's files (docs/impl_rs232_terminal.md § 3); absent when the run has no model. */
  readonly uart?: UartFileNames;
  /** The SPI memory's files (docs/impl_spi_memory.md § 2); absent when the run has no memory. */
  readonly spi?: SpiFileNames;
  /** Where the testbench logs each input it applies, with its time, for a replay (docs/impl_values_at_error.md § 4.1). */
  readonly stimLog?: string;
}

/**
 * How often the testbench looks at its input, and how long an applied change is held,
 * both in *simulated* nanoseconds (see `boardTiming`).
 */
export interface BoardTiming {
  readonly pollIntervalNs: number;
  readonly minDwellNs: number;
}

/** What the session needs to know to run a prepared design. */
export interface RunPlan {
  /** `board`: the persistent, polled simulation. `batch`: a standalone testbench that ends by itself. */
  readonly mode: 'board' | 'batch';
  /** The session directory the run happens in. */
  readonly dir: string;
  /** What the simulator is told to run: the generated testbench, or the student's own top. */
  readonly runTarget: string;
  /** The engine's own policy for polling this design; meaningful for `board` runs. */
  readonly timing: BoardTiming;
  /** Where the testbench gets its real-time pacing grants from on this platform. */
  readonly pacing: 'fifo' | 'stdin';
  /** Simulator messages to show before the run starts: a version banner, compile warnings. */
  readonly messages: readonly string[];
  /**
   * The waveform this run records (docs/waveform_viewer_spec.md § 7.2); absent when none
   * was asked for or the mode does not record (board runs, W1).
   */
  readonly wave?: PlannedWave;
  /**
   * Compile options the run step must repeat: GHDL's `-r` refuses units analysed with
   * other options than its own. Absent: none (Icarus's `vvp` takes none).
   */
  readonly runFlags?: readonly string[];
  /** What the run's synthesis check repeats of this compile (synthCheck.ts); absent, the engine has none (Verilog). */
  readonly synth?: SynthInputs;
  /**
   * The RS232 terminal's models (docs/impl_rs232_terminal.md § 7.1): which of the two pins the
   * design declares and the testbench drives or reads. Absent for a batch run and with the
   * terminal off.
   */
  readonly uart?: { readonly rx: boolean; readonly tx: boolean };
  /**
   * Which of the SPI memory's four pins the design declares; the testbench has the memory when
   * it has them all. Absent with the memory off, and for a batch run that has no ports for it.
   */
  readonly spi?: Readonly<Record<SpiRole, boolean>>;
}

/** The run's compile as its synthesis check must repeat it (docs/impl_sim_only_warnings.md § 7). */
export interface SynthInputs {
  /** GHDL's flags of the run (ghdlFlags.ts). */
  readonly flags: readonly string[];
  /** The student's files in the order they analysed. */
  readonly order: readonly string[];
}

/** What the synthesis check asks for: the hardware top and the files it may read (the client's choice). */
export interface SynthTarget {
  readonly top: string;
  /** File names, a subset of the run's. */
  readonly files: readonly string[];
}

/** One synthesis check as a command, run in a folder of its own that holds the files it names. */
export interface SynthCommand {
  readonly cmd: string;
  readonly args: readonly string[];
}

/**
 * How a batch run records its waveform. The session names the file for each start of the
 * run (a Reset starts it again, while the killed process may still hold the old file), so
 * the plan carries only the format – unless the student's own Verilog `$dumpfile` decides.
 */
export interface PlannedWave {
  readonly format: WaveFormat;
  /** The file the student's own `$dumpfile`/`$dumpvars` writes, relative to `dir`; the session's name is then unused. */
  readonly ownFile?: string;
  /** The student's code asks for a dump, but not into a file HDLBoard can offer (a path, not `.vcd`). */
  readonly unusableOwnDump?: boolean;
}

/** What a run asks of the waveform recorder; omitted, nothing is recorded. */
export interface WaveRequest {
  /** The format of VHDL runs (`HDL_WAVE_VHDL_FORMAT`); Verilog always writes VCD. */
  readonly vhdlFormat: WaveFormat;
}

export interface PrepareRequest {
  /** The session's temp directory, which the engine writes into and compiles in. */
  readonly dir: string;
  readonly files: readonly VhdlFileInput[];
  readonly topFile?: string;
  /** The unit of the top file to elaborate (`RUN <file> @<unit>`); omitted, the engine chooses. */
  readonly runTarget?: string;
  /** Record a waveform when the design runs as a batch run (§ 7.1); omitted, none is recorded. */
  readonly wave?: WaveRequest;
  /**
   * The port names the design is matched against and the testbench connects by
   * (docs/board_io_config_spec.md § 9). Required, so a caller that forgets it is a
   * compile error, not a silent fallback to the Default names.
   */
  readonly board: BoardIo;
  /** The project's compiler options (`OPTIONS`); omitted, every option at its default. */
  readonly compilerOptions?: CompilerOptions;
  /** The RS232 terminal's pins, when the run has the terminal on (docs/impl_rs232_terminal.md § 7.1). */
  readonly uart?: UartPinNames;
  /** With the terminal off, the pins' names, only for a hint in GHDL's extra-port warning (§ 4.8). */
  readonly uartHint?: UartPinNames;
  /** The SPI memory's pins, when the run has it on (docs/impl_spi_memory.md § 6). */
  readonly spi?: SpiPinNames;
  /** With the memory off, its pins' names, for the same hint. */
  readonly spiHint?: SpiPinNames;
  /** Aborted when the session ends: every compiler step still running is killed. */
  readonly signal?: AbortSignal;
}

/** A failure is a value: a design that does not compile is an expected outcome, not a bug. */
export type PrepareResult =
  | { readonly ok: true; readonly plan: RunPlan }
  | { readonly ok: false; readonly stage: ErrorStage; readonly text: string };

export interface SimEngine {
  readonly language: Language;
  /** Writes the files, compiles, and decides how the design will run. */
  prepare(request: PrepareRequest): Promise<PrepareResult>;
  startBoardRun(plan: RunPlan, files: BoardFiles): RunHandle;
  startBatchRun(plan: RunPlan, run: BatchRunOptions): BatchHandle;
  /** The synthesis check of `target` after `plan`'s compile; absent, the engine has no such check. */
  synthCommand?(inputs: SynthInputs, target: SynthTarget): SynthCommand;
  /** Runs `plan` once more after a runtime error, recording its values (docs/impl_values_at_error.md § 4.2); absent, the engine has no replay. */
  startValuesRun?(plan: RunPlan, replay: ValuesReplay, run: BatchRunOptions): BatchHandle;
}

/** How a replay records the values of a run that stopped on an error; files relative to `plan.dir`. */
export interface ValuesReplay {
  /** Where GHDL writes the VCD: the name of a pipe the session reads. */
  readonly vcd: string;
  /** The `--read-wave-opt` file that keeps the VCD to the signals recorded; none records every signal. */
  readonly waveOptions?: string;
  /** Where GHDL lists every signal (`--write-wave-opt`): the survey's (docs/impl_values_at_error.md § 4.7). */
  readonly listSignals?: string;
  /** A board run's input log, applied again at the same times. */
  readonly inputLog?: string;
  /** Where a board replay stops at the latest, in ms of simulated time. */
  readonly stopTimeMs?: number;
  /** A file for the RS232 receiver model to write into, when the testbench has one. */
  readonly uartLog?: string;
  /** The run's own starting bytes, and a log and state file for the replay, when the testbench has the SPI memory. */
  readonly spi?: SpiFileNames;
}

/** How one start of a batch run is wired. */
export interface BatchRunOptions {
  readonly onOutput: (line: string) => void;
  readonly timeoutMs: number;
  /** Where the run records its waveform, relative to `plan.dir`, when `plan.wave` is set. */
  readonly waveFile?: string;
  /** The SPI memory's files, when the testbench has it. */
  readonly spi?: SpiFileNames;
}
