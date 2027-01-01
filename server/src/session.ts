// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * One Session per WebSocket connection — ../../docs/ghdl_implementation_plan.md
 * § 7.2. Owns a temp directory, the elaborated design, and (once running)
 * the persistent GHDL process for it. Nothing here touches the socket
 * directly; `send` is a callback so this class stays testable without a
 * real WebSocket.
 */

import {
  promises as fs,
  closeSync,
  constants as fsConstants,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BatchHandle, BatchResult, RunHandle } from './runtime.js';
import { createOutputLimiter, type OutputLimiter } from './outputLimiter.js';
import { normaliseBoardBits } from './engines/boardBits.js';
import { mismatchedFiles, mismatchMessage } from './engines/language.js';
import { isMemoryFileName, memoryTopMessage, splitRunFiles, stageMemoryFiles } from './engines/memoryFiles.js';
import { selectEngine } from './engines/selectEngine.js';
import { firstUnsafeName } from './engines/sourceNames.js';
import type { BoardFiles, PrepareRequest, PrepareResult, RunPlan, SimEngine, WaveRequest } from './engines/types.js';
import { boardPortKeys, DEFAULT_BOARD_IO, type BoardIo } from './engines/boardPorts.js';
import { SPI_OFF, SPI_ROLES, type DecodedSpi, type SpiPinNames, type SpiSettings } from './spi/spiFrame.js';
import { SpiRun, type SpiRunPins } from './spi/spiRun.js';
import { UART_OFF, type DecodedUart, type UartSettings } from './uart/uartFrame.js';
import { UartRun, type UartRunPins } from './uart/uartRun.js';
import { DEFAULT_COMPILER_OPTIONS, type CompilerOptions, type DecodedCompilerOptions } from './compilerOptions.js';
import { describeStimFields, sameStimMeaning, stateLength, stimLength } from './engines/boardShape.js';
import type { DecodedBoard } from './boardFrame.js';
import {
  type DecodedWaveLimit, type ErrorStage, type ServerFrame, type StimStep, type SynthCheckRequest, type VhdlFileInput, type WaveFormat, type WaveStatus,
} from './protocol.js';
import {
  crashBeyondReport,
  explainingReport,
  failedRunText,
  readMemoryCapMb,
  reportOf,
  silentExitOf,
  simulatorName,
  type SimulatorExit,
  type SimulatorReport,
} from './runFailure.js';
import { laterTime } from './runEndTime.js';
import { MAX_WAVE_BYTES, SYNTH_TIMEOUT_MS, VALUES_TIMEOUT_MS, WAVE_CHECK_MS, readIntSetting, readVhdlWaveFormat } from './settings.js';
import { SessionSynthCheck } from './sessionSynthCheck.js';
import { SERVER_SYNTH_SLOTS, type SynthSlots } from './synthCheck.js';
import { SERVER_VALUES_SLOTS, SessionValues, VALUES_PROTOCOL } from './values/sessionValues.js';
import { isOwnDumpNotice, overLimitMessage, OWN_DUMP_MISSING_MESSAGE, sizeLimitMessage } from './wave/waveConsole.js';
import { runWaveLimit, WAVE_LIMIT_PROTOCOL, type WaveLimits } from './wave/waveLimits.js';
import { sendWaveFile, type WaveSink } from './wave/waveTransfer.js';

/** What a `RUN` after an invalid `BOARD` frame is told (docs/board_io_config_spec.md § 8.2). */
export const RUN_REFUSED_FOR_BOARD = 'RUN refused: the last BOARD frame was not valid.';
/** What a `RUN` after an invalid `OPTIONS` frame is told: the project file's `compilerOptions` need fixing. */
export const RUN_REFUSED_FOR_OPTIONS = 'RUN refused: the compiler options (compilerOptions in the project file) are not valid.';
/** What a `RUN` after an invalid `UART` frame, or with a pin named like a board port, is told (docs/impl_rs232_terminal.md § 6.1). */
export const RUN_REFUSED_FOR_UART = 'RUN refused: the RS232 terminal settings are not valid.';
/** What a `RUN` after an invalid `SPI` frame, or with a pin named like another port of the board, is told (docs/impl_spi_memory.md § 4). */
export const RUN_REFUSED_FOR_SPI = 'RUN refused: the SPI memory settings are not valid.';
/** Said once when a run's last read of its memory log could not show everything (docs/impl_spi_memory.md § 6). */
export const SPI_INCOMPLETE_MESSAGE = 'The SPI memory could not show every byte the design wrote.';
/** Said once when a run's last read of its terminal log could not show everything (§ 6.3). */
export const UART_INCOMPLETE_MESSAGE = 'The RS232 terminal could not show everything the design sent at the end of the run.';

/**
 * `STIM needs 21 bits for this board (switches 16 + buttons 5), got 14.` The backend
 * never hears the board's name; the frontend puts it in front when it shows this.
 */
export function stimLengthMessage(board: BoardIo, got: number): string {
  return `STIM needs ${stimLength(board)} bits for this board (${describeStimFields(board)}), got ${got}.`;
}

/** The files a board testbench exchanges data through, in the session directory. */
const INPUT_FILE_NAME = 'input.txt';
const OUTPUT_FILE_NAME = 'output.txt';

/**
 * Bound on not-yet-acknowledged transitions (§ 5.13). Far above anything a
 * person can click within one acknowledgement round trip; exists only so
 * a stalled simulation can't make input.txt grow without limit.
 */
const MAX_STIM_QUEUE = 256;

/** A `STIM` step the running testbench has not acknowledged yet. */
interface QueuedStim extends StimStep {
  readonly seq: number;
}

/** A line of the testbench's input queue: `<seq> <bits>`, then ` <holdNs>` for a timed step. */
function queueLine({ seq, bits, holdNs }: QueuedStim): string {
  return holdNs === undefined ? `${seq} ${bits}\n` : `${seq} ${bits} ${holdNs}\n`;
}

/** A single untimed state equal to the last one queued changes nothing; timed steps always count. */
function isUnchanged(steps: readonly StimStep[], lastBits: string | null): boolean {
  return steps.length === 1 && steps[0].holdNs === undefined && steps[0].bits === lastBits;
}
/**
 * How often the Node side re-reads output.txt for a change (§ 7.2). Once
 * § 5.12 cut the VHDL side's own sampling to milliseconds, this became the
 * dominant term in switch-to-LED latency; it is a small read of a small
 * file, so paying it more often is the cheapest latency left to buy.
 */
const OUTPUT_POLL_MS = 20;
/** How often a finished flood window is checked for its summary line (`outputLimiter.ts`). */
const LIMITER_FLUSH_MS = 250;
/**
 * Real-time pacing (§ 5.9, reworked in § 5.13). GHDL runs a session's own
 * simulated time as fast as it can — without this, a design not declaring
 * CLOCK_50 finishes in a handful of real seconds regardless of how much
 * simulated time (a literal 10 real-hardware minutes, say) it represents,
 * which doesn't predict the design's actual timing on the board.
 *
 * The testbench blocks after every `PACING_STEP_MS` of simulated time
 * until this side writes one line into its pacing FIFO, and this side
 * writes one line per `PACING_STEP_MS` of real time. Must match the
 * `wait for 20 ms` in `tbTemplate.ts`'s heartbeat process.
 */
const PACING_STEP_MS = 20;
/** How often grants are topped up. Lateness here only slows the simulation. */
const PACING_CHECK_MS = 10;
/**
 * Bound on grants written but not yet consumed — a CLOCK_50 design runs
 * far behind real time and consumes them slowly — so the FIFO's kernel
 * buffer (64 KiB on Linux, one byte per grant) can never fill.
 */
const PACING_MAX_OUTSTANDING = 1000;
/**
 * Backing store for the one-millisecond synchronous sleep in
 * `renameOverOpenFile`. `Atomics.wait` needs a `SharedArrayBuffer`-backed
 * array and never actually observes a change here — the timeout is the
 * only exit, which is precisely the "sleep without yielding" wanted.
 */
const SLEEP_SIGNAL = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
const MS_PER_SECOND = 1000;
/** How often, and how far apart, removing the session folder is tried on teardown. */
const TEARDOWN_RETRIES = 10;
const TEARDOWN_RETRY_MS = 100;

/** How often a contended rename is retried before giving up (`renameOverOpenFile`). */
const MAX_RENAME_RETRIES = 50;
const CONTENDED_RENAME_CODES: readonly string[] = ['EPERM', 'EACCES', 'EBUSY'];
/**
 * Bound on a batch (portless-entity) run. Generous relative to the 30 s
 * build timeout (`DEFAULT_COMMAND_TIMEOUT_MS`): an actual simulation, not just analysis, and unlike
 * the persistent board mode there is no polling loop to keep a runaway
 * design alive on purpose — this is what stops a design bug (a loop with
 * no `wait`) from hanging the server instead.
 */
const BATCH_TIMEOUT_MS = 60_000;
/** True once `from` has replaced `to`; false when the destination is held open by another process. */
function renamed(from: string, to: string): boolean {
  try {
    renameSync(from, to);
    return true;
  } catch (e) {
    if (CONTENDED_RENAME_CODES.includes((e as NodeJS.ErrnoException).code ?? '')) return false;
    throw e;
  }
}

/**
 * Why a run cannot even be compiled, or `undefined` when it can. Names come first:
 * every engine writes them into the session directory, so no engine may see one that
 * would land outside it.
 */
function refusalBeforeCompile(files: readonly VhdlFileInput[], topFile: string | undefined, engine: SimEngine): string | undefined {
  const unsafeName = firstUnsafeName(files);
  if (unsafeName !== undefined) return unsafeName;
  if (topFile !== undefined && isMemoryFileName(topFile)) return memoryTopMessage(topFile);
  const strangers = mismatchedFiles(files, engine.language);
  if (strangers.length > 0) return mismatchMessage(engine.language, topFile ?? '(none)', strangers);
  return undefined;
}

/** A compile in the session folder, and the memory files its design may read there. */
interface StagedPrepare {
  readonly prepare: PrepareRequest;
  readonly memory: readonly VhdlFileInput[];
}

type SessionState = 'new' | 'compiling' | 'running' | 'stopped';

/** The prepare request's terminal fields: the pins with the terminal on, else the hint names, if any (§ 7.1). */
function uartRequest(uart: UartSettings): Pick<PrepareRequest, 'uart' | 'uartHint'> {
  if (uart.enabled) return { uart: uart.pins };
  return uart.hint === undefined ? {} : { uartHint: uart.hint };
}

/** A board run's pins, as `UART-PINS` says them: `on` where the testbench has a model. */
function pinStates({ uart }: RunPlan): UartRunPins {
  return { rx: uart?.rx ? 'on' : 'absent', tx: uart?.tx ? 'on' : 'absent' };
}

/** The prepare request's memory fields, as the terminal's. */
function spiRequest(spi: SpiSettings): Pick<PrepareRequest, 'spi' | 'spiHint'> {
  if (spi.enabled) return { spi: spi.pins };
  return spi.hint === undefined ? {} : { spiHint: spi.hint };
}

/** A run's memory pins, as `SPI-PINS` says them: a testbench (batch) run uses none, unless they are its ports. */
function spiPinStates({ mode, spi }: RunPlan): SpiRunPins {
  const stateOf = (found: boolean | undefined) => (found === true ? 'on' : 'absent');
  if (mode === 'batch' && spi === undefined) return { cs: 'unused', sck: 'unused', mosi: 'unused', miso: 'unused' };
  return { cs: stateOf(spi?.cs), sck: stateOf(spi?.sck), mosi: stateOf(spi?.mosi), miso: stateOf(spi?.miso) };
}

/** The first of the memory's pins whose name the board or the terminal uses, and whose it is. */
function spiNameClash(pins: SpiPinNames, board: BoardIo, uart: UartSettings): string | undefined {
  const boardNames = boardPortKeys(board, { legacyReset: true });
  const uartNames = uart.enabled ? [uart.pins.rx.toLowerCase(), uart.pins.tx.toLowerCase()] : [];
  for (const role of SPI_ROLES) {
    const name = pins[role];
    if (boardNames.has(name.toLowerCase())) return `${JSON.stringify(name)} is one of the board's own port names.`;
    if (uartNames.includes(name.toLowerCase())) return `${JSON.stringify(name)} is one of the RS232 terminal's pins.`;
  }
  return undefined;
}

/** What a session needs besides its text frames; every field has a production default. */
export interface SessionOptions {
  /** Binary frames: a waveform's gzip content between WAVE-BEGIN and WAVE-END. */
  readonly sendBinary?: WaveSink['sendBinary'];
  /** The server limit: a run's waveform limit when its client asks for none. Defaults to `HDL_MAX_WAVE_BYTES`. */
  readonly maxWaveBytes?: number;
  /** The allowed ceiling of a `WAVE-LIMIT` request (waveLimits.ts); defaults to the server limit. */
  readonly maxWaveRequestBytes?: number;
  readonly waveCheckMs?: number;
  readonly vhdlWaveFormat?: WaveFormat;
  /** The clock `idleSince` is read on, in ms. Defaults to `Date.now`; tests move it. */
  readonly now?: () => number;
  /**
   * A simulator crashed or died without a word (runFailure.ts): told how, for the server
   * log, which knows the client. Defaults to doing nothing.
   */
  readonly onCrash?: (description: string) => void;
  /**
   * The host's memory cap on one run, in MB, named when a run dies without a word;
   * undefined for none. Defaults to `HDLBOARD_SIM_MEMORY_MB` (`readMemoryCapMb`).
   */
  readonly memoryCapMb?: number;
  /** How long a synthesis check may take; defaults to `HDL_SYNTH_TIMEOUT_MS`. */
  readonly synthTimeoutMs?: number;
  /** The checks that may run at once; defaults to the server's (`HDL_SYNTH_MAX_CONCURRENT`). */
  readonly synthSlots?: SynthSlots;
  /** How long a replay after a runtime error may take; defaults to `HDL_VALUES_TIMEOUT_MS`. */
  readonly valuesTimeoutMs?: number;
  /** The replays that may run at once; defaults to the server's (`HDL_VALUES_MAX_CONCURRENT`). */
  readonly valuesSlots?: SynthSlots;
}

/** How long a replay may take, and how many may run at once: the options', else the server's. */
function valuesLimitsOf(options: SessionOptions): { readonly timeoutMs: number; readonly slots: SynthSlots } {
  return { timeoutMs: options.valuesTimeoutMs ?? readIntSetting(VALUES_TIMEOUT_MS), slots: options.valuesSlots ?? SERVER_VALUES_SLOTS };
}

/** How long a synthesis check may take, and how many may run at once: the options', else the server's. */
function synthLimitsOf(options: SessionOptions): { readonly timeoutMs: number; readonly slots: SynthSlots } {
  return { timeoutMs: options.synthTimeoutMs ?? readIntSetting(SYNTH_TIMEOUT_MS), slots: options.synthSlots ?? SERVER_SYNTH_SLOTS };
}

/** The waveform limits the options give, else the server's own, which no request passes (waveLimits.ts). */
function waveLimitsOf(options: SessionOptions): WaveLimits {
  const serverLimit = options.maxWaveBytes ?? readIntSetting(MAX_WAVE_BYTES);
  return { serverLimit, ceiling: options.maxWaveRequestBytes ?? serverLimit };
}

/** The cap the options give, even an explicit undefined (no cap), else the host's. */
function memoryCapOf(options: SessionOptions): number | undefined {
  return 'memoryCapMb' in options ? options.memoryCapMb : readMemoryCapMb();
}

/** The waveform of the newest batch run (docs/waveform_viewer_spec.md § 7.4). */
interface RunWave {
  /** The run's number in `WAVE-READY`/`WAVE-GET`. */
  readonly run: number;
  readonly format: WaveFormat;
  /** Relative to the session directory. */
  readonly fileName: string;
  /** The student's own `$dumpfile` wrote it, not HDLBoard. */
  readonly own: boolean;
  /** The size this run's waveform may reach (docs/impl_wave_limit_slider.md): its RUN's snapshot. */
  readonly maxBytes: number;
  /** Set once the run has ended; only then is the file offered. */
  status?: WaveStatus;
  /**
   * The latest simulated time this run's output named, in fs (runEndTime.ts): fed by this
   * run's own output callback, so a killed run's late lines never reach the next run's.
   */
  endFs?: number;
}

export class Session {
  private readonly send: (frame: ServerFrame) => void;
  private readonly dir: string;
  private state: SessionState = 'new';
  private engine: SimEngine | null = null;
  private plan: RunPlan | null = null;
  private run: RunHandle | null = null;
  private batchRun: BatchHandle | null = null;
  private outputPollTimer: NodeJS.Timeout | null = null;
  private pacingTimer: NodeJS.Timeout | null = null;
  private pacingFd: number | null = null;
  /** When this run's simulation showed its first sign of life (`pacingDue`); null before. */
  private simulationStartTime: number | null = null;
  /**
   * Bumped per run so `heartbeatPath()` is unique to it. Deleting a shared
   * heartbeat file instead would be a race, not a fix: `RESET` kills the
   * old process and starts the new one synchronously, so the old one can
   * still write once between the delete and the new run's first pacing
   * read — and that one stale value stalls the new run (§ 5.9/§ 5.11).
   * A name it cannot know makes the collision impossible rather than
   * unlikely.
   */
  private runSeq = 0;
  /**
   * `STIM`s the running testbench has not yet acknowledged, oldest first
   * (§ 5.13). `stimSeq` is per session, never per run, so an ack from a
   * just-killed process can't be mistaken for one from its replacement.
   */
  private stimQueue: QueuedStim[] = [];
  private stimSeq = 0;
  private lastStimBits: string | null = null;
  private lastSentState: string | null = null;
  private limiter: OutputLimiter | null = null;
  private limiterTimer: NodeJS.Timeout | null = null;
  /** The report that explains the running simulator's stop so far (`explainingReport`, runFailure.ts). */
  private simulatorReport: SimulatorReport | null = null;
  private destroyed = false;
  /**
   * Bumped per `RUN`. A compile is awaited, so a newer `RUN` — or the socket
   * closing — can arrive before it finishes; comparing against this after the
   * await is how the older one knows it no longer owns the session.
   */
  private runRequest = 0;
  private readonly chooseEngine: (topFile: string | undefined) => SimEngine;
  /** Whether the client asked for waveforms (`WAVE on`); off for a client that never says. */
  private waveRequested = false;
  /**
   * The board the next run is for (docs/board_io_config_spec.md § 8.2): the Default names
   * until a `BOARD` frame arrives, then that board — sticky, like `WAVE`. After an invalid
   * one, runs are refused with its reason until a valid one arrives.
   */
  private decodedBoard: DecodedBoard = { ok: true, board: DEFAULT_BOARD_IO };
  /** The compiler options of the next runs: the defaults until an `OPTIONS` frame arrives, then those — sticky, like `BOARD`. */
  private decodedOptions: DecodedCompilerOptions = { ok: true, options: DEFAULT_COMPILER_OPTIONS };
  /** The compile in progress, if any: the next one waits for it (`prepareInTurn`). */
  private compiling: Promise<void> = Promise.resolve();
  /**
   * Aborted by `destroy`: a closed connection's compile is killed, not left to run out
   * its timeout. Otherwise a client that sends RUN and reconnects, again and again,
   * would pile up compilers past the session limit.
   */
  private readonly compileAbort = new AbortController();
  /** The board of the run in progress: what its `STIM` and `STATE` lengths are (§ 6.2). */
  private runBoard: BoardIo = DEFAULT_BOARD_IO;
  /** The newest batch run's waveform, until the next run, Reset or teardown deletes it. */
  private wave: RunWave | null = null;
  /** Numbers each batch start's waveform; never reused within a session (W10). */
  private waveSeq = 0;
  private waveWatchdog: NodeJS.Timeout | null = null;
  /** The size guard's kill stopped the current run, still running when it came (§ 7.5). */
  private guardKilled = false;
  /** The limit the client asked for with `WAVE-LIMIT`; sticky, like `WAVE`. Undefined: the server's own. */
  private waveLimitRequest: number | undefined;
  /** The waveform limit of the prepared run: its RUN's snapshot, which `RESET` reuses, beside `plan`. */
  private planWaveLimit = 0;
  /** The client reads the limit in `WAVE-READY` (protocol 11). */
  private clientReadsWaveLimit = false;
  private readonly sendBinary: WaveSink['sendBinary'];
  /** The waveform transfer under way: resolves when it has ended. One at a time, so frames never mix. */
  private waveSending: Promise<void> | null = null;
  private readonly waveLimits: WaveLimits;
  private readonly waveCheckMs: number;
  private readonly vhdlWaveFormat: WaveFormat;
  private readonly now: () => number;
  private readonly onCrash: SessionOptions['onCrash'];
  private readonly memoryCapMb: number | undefined;
  private idleSinceMs: number;
  /** The synthesis checks beside the runs (protocol 8). */
  private readonly synthCheck: SessionSynthCheck;
  /** The RS232 terminal of the next runs (`UART`, docs/impl_rs232_terminal.md § 7.2): off until a frame turns it on. Sticky. */
  private decodedUart: DecodedUart = { ok: true, settings: UART_OFF };
  /** The terminal settings of the run going: its `RUN`'s snapshot, which `RESET` reuses. */
  private runUart: UartSettings = UART_OFF;
  /** The run's terminal; null with the terminal off or no run. */
  private uartRun: UartRun | null = null;
  /** The SPI memory of the next runs (`SPI`, docs/impl_spi_memory.md § 4), its run's snapshot, and the run's memory: as the terminal's. */
  private decodedSpi: DecodedSpi = { ok: true, settings: SPI_OFF };
  private runSpi: SpiSettings = SPI_OFF;
  private spiRun: SpiRun | null = null;
  /** The file the last board run's memory read its bytes from; it stays until the next start, for a replay. */
  private spiSeed: string | undefined;
  /** Starts (board, batch, `RESET`), a device on or not: the run number `UART-PINS` and `SPI-PINS` name (§ 3). */
  private deviceStarts = 0;
  /** Files of retired runs not yet removed: tried again at each start (§ 7.2). */
  private deviceLeftovers: string[] = [];
  /** The highest `UART-SEND` id this connection has used; refused ones count too (§ 6.1). */
  private lastUartSendId = 0;
  /** The values at a runtime error, from a replay of the run (docs/impl_values_at_error.md § 4.5). */
  private readonly values: SessionValues;
  /** The board run's input log, relative to the session folder; removed when the next run starts. */
  private stimLog: string | null = null;
  /** The board run going got RS232 bytes: it cannot be replayed (D7). */
  private uartInputSent = false;

  /** `chooseEngine` is replaceable so tests can drive a run without a real simulator. */
  constructor(
    send: (frame: ServerFrame) => void,
    chooseEngine: (topFile: string | undefined) => SimEngine = selectEngine,
    options: SessionOptions = {},
  ) {
    this.send = send;
    this.chooseEngine = chooseEngine;
    this.dir = mkdtempSync(join(tmpdir(), 'hdl-board-'));
    this.sendBinary = options.sendBinary ?? (() => {});
    this.waveLimits = waveLimitsOf(options);
    this.waveCheckMs = options.waveCheckMs ?? readIntSetting(WAVE_CHECK_MS);
    this.vhdlWaveFormat = options.vhdlWaveFormat ?? readVhdlWaveFormat();
    this.now = options.now ?? Date.now;
    this.onCrash = options.onCrash;
    this.memoryCapMb = memoryCapOf(options);
    this.idleSinceMs = this.now();
    this.synthCheck = new SessionSynthCheck({ dir: this.dir, send, ...synthLimitsOf(options) });
    this.values = new SessionValues({ send, ...valuesLimitsOf(options) });
  }

  /**
   * `HELLO <version>`: a client that reads `VALUES` gets the values at a runtime error (protocol 10);
   * one that reads it gets the run's limit in `WAVE-READY` (protocol 11).
   */
  handleHello(version: string): void {
    this.values.enabled = Number(version) >= VALUES_PROTOCOL;
    this.clientReadsWaveLimit = Number(version) >= WAVE_LIMIT_PROTOCOL;
  }

  /** Every state change goes through here, so `idleSince` cannot miss the end of a run. */
  private setState(next: SessionState): void {
    const wasSimulating = this.simulating;
    this.state = next;
    if (wasSimulating && !this.simulating) this.idleSinceMs = this.now();
  }

  private inputPath(): string {
    return join(this.dir, INPUT_FILE_NAME);
  }

  private outputPath(): string {
    return join(this.dir, OUTPUT_FILE_NAME);
  }

  private heartbeatName(): string {
    return `heartbeat-${this.runSeq}.txt`;
  }

  private heartbeatPath(): string {
    return join(this.dir, this.heartbeatName());
  }

  private pacingName(): string {
    return `pacing-${this.runSeq}.fifo`;
  }

  private pacingPath(): string {
    return join(this.dir, this.pacingName());
  }

  /** The names the testbench exchanges data through, relative to the session directory. */
  private boardFiles(plan: RunPlan): BoardFiles {
    return {
      input: INPUT_FILE_NAME,
      output: OUTPUT_FILE_NAME,
      heartbeat: this.heartbeatName(),
      // No FIFO with stdin pacing: the testbench reads its grants from stdin instead.
      pacing: plan.pacing === 'fifo' ? this.pacingName() : undefined,
      stimLog: this.stimLog ?? undefined,
    };
  }

  /**
   * A fresh input log for the run starting now (docs/impl_values_at_error.md § 4.1): named
   * for the run, as the heartbeat is, so a killed run's last write never lands in it. The
   * last run's goes, unless Windows still holds it; the session folder goes at teardown.
   * It starts empty, since the testbench writes it only when it applies an input: a run
   * that stops before its first input is then replayed with none, not given up on.
   */
  private beginStimLog(): void {
    this.removeStimLog();
    this.stimLog = `stimlog-${this.runSeq}.txt`;
    this.uartInputSent = false;
    try {
      writeFileSync(join(this.dir, this.stimLog), '');
    } catch {
      // Left to the testbench: a run that stops before its first input then gets no values.
    }
  }

  private removeStimLog(): void {
    if (this.stimLog === null) return;
    try {
      rmSync(join(this.dir, this.stimLog), { force: true });
    } catch {
      // Still held by the killed simulator: the session folder goes at teardown.
    }
    this.stimLog = null;
  }

  /** The board run's files: the board's, and those of the devices its testbench has a model of (§ 7.2). */
  private runFiles(plan: RunPlan): BoardFiles {
    const { uartRun, spiRun } = this;
    return {
      ...this.boardFiles(plan),
      ...(uartRun === null || plan.uart === undefined ? {} : { uart: uartRun.files }),
      ...(spiRun?.hasMemory ? { spi: spiRun.files } : {}),
    };
  }

  /** `WAVE on|off`: whether the next batch run records a waveform (docs/waveform_viewer_spec.md § 7.1). */
  handleWave(on: boolean): void {
    this.waveRequested = on;
  }

  /**
   * `WAVE-LIMIT <bytes>`: the waveform limit the next runs ask for (docs/impl_wave_limit_slider.md),
   * clamped to the allowed ceiling when a run starts. An invalid one clears the request, so the
   * next run gets the server's own limit, never an earlier value, and is refused at once.
   */
  handleWaveLimit(decoded: DecodedWaveLimit): void {
    this.waveLimitRequest = decoded.ok ? decoded.bytes : undefined;
    if (!decoded.ok) this.send({ verb: 'ERROR', stage: 'protocol', text: decoded.reason });
  }

  /** `BOARD`: the port names of the next runs. An invalid one is not answered here: the next RUN is refused with its reason. */
  handleBoard(decoded: DecodedBoard): void {
    this.decodedBoard = decoded;
  }

  /** `OPTIONS`: the compiler options of the next runs. Like `BOARD`, an invalid one is reported by the next RUN. */
  handleOptions(decoded: DecodedCompilerOptions): void {
    this.decodedOptions = decoded;
  }

  /** `UART`: the terminal of the next runs. Like `BOARD`, an invalid one is reported by the next RUN. */
  handleUart(decoded: DecodedUart): void {
    this.decodedUart = decoded;
  }

  /** `SPI`: the memory of the next runs, with its bytes. Like `BOARD`, an invalid one is reported by the next RUN. */
  handleSpi(decoded: DecodedSpi): void {
    this.decodedSpi = decoded;
  }

  /**
   * `UART-SEND` (docs/impl_rs232_terminal.md § 6.1): an id must grow, and is used up even when
   * the send is refused; the send goes to the run going if it is the run the page meant and its
   * Rx pin has a model, one send at a time.
   */
  handleUartSend(run: number, id: number, bytes: readonly number[]): void {
    if (id <= this.lastUartSendId) {
      this.send({ verb: 'ERROR', stage: 'protocol', text: `UART-SEND ${id}: a send number must be greater than the last one, ${this.lastUartSendId}.` });
      return;
    }
    this.lastUartSendId = id;
    const uart = this.uartRun;
    const isCurrentRun = uart !== null && uart.run === run && this.state === 'running';
    const result = isCurrentRun ? uart.send(id, bytes) : 'idle';
    if (result === 'ok') this.uartInputSent = true;
    else this.send({ verb: 'UART-REFUSED', id, reason: result });
  }

  /** `SYNTH-CHECK`: check the next RUN's hardware top for synthesis, beside the simulation (protocol 8). */
  handleSynthCheck(request: SynthCheckRequest): void {
    this.synthCheck.ask(request);
  }

  /** The RUN a `SYNTH-CHECK` was for was refused before it reached the session: its check is skipped. */
  refuseSynthCheck(): void {
    this.synthCheck.refuseAsked();
  }

  /**
   * `WAVE-GET <run>`: the newest finished run's waveform, or `WAVE-NONE` – for an older
   * run, one still running, or one whose file is gone (§ 7.4). Asked again while it is
   * being sent (the page gave up on that transfer), it is sent whole, with its own
   * `WAVE-BEGIN`, once the first transfer has ended: their frames never mix.
   */
  handleWaveGet(run: number): Promise<void> {
    const sending = this.waveSending;
    if (sending !== null) return sending.then(() => this.handleWaveGet(run));
    const wave = this.wave;
    if (wave === null || wave.run !== run || wave.status === undefined) {
      this.send({ verb: 'WAVE-NONE', run });
      return Promise.resolve();
    }
    const done = sendWaveFile({
      path: join(this.dir, wave.fileName),
      run,
      sink: { send: this.send, sendBinary: this.sendBinary },
      isCurrent: () => !this.destroyed && this.wave === wave,
    }).finally(() => {
      if (this.waveSending === done) this.waveSending = null;
    });
    this.waveSending = done;
    return done;
  }

  private waveRequest(): WaveRequest | undefined {
    return this.waveRequested ? { vhdlFormat: this.vhdlWaveFormat } : undefined;
  }

  /** Icarus's "dumpfile opened" notice for HDLBoard's own recording is not shown (§ 7.6). */
  private isHiddenWaveNotice(line: string): boolean {
    return this.wave !== null && !this.wave.own && isOwnDumpNotice(line, this.wave.fileName);
  }

  /** Deletes the last run's waveform: a new run, Reset and teardown each make it obsolete. */
  private clearWave(): void {
    this.stopWaveWatchdog();
    const wave = this.wave;
    this.wave = null;
    if (wave === null) return;
    try {
      rmSync(join(this.dir, wave.fileName), { force: true });
    } catch {
      // Windows: a just-stopped simulator may still hold it. It goes with the session directory.
    }
  }

  /** The waveform this batch start records, named for this start (W10), or null. */
  private beginWave(plan: RunPlan): RunWave | null {
    this.clearWave();
    this.guardKilled = false;
    const planned = plan.wave;
    if (planned === undefined || planned.unusableOwnDump) return null;
    const run = ++this.waveSeq;
    const own = planned.ownFile !== undefined;
    const fileName = planned.ownFile ?? `wave-${run}.${planned.format}`;
    this.wave = { run, format: planned.format, fileName, own, maxBytes: this.planWaveLimit };
    return this.wave;
  }

  private waveBytes(wave: RunWave): number | undefined {
    try {
      return statSync(join(this.dir, wave.fileName)).size;
    } catch {
      return undefined;
    }
  }

  /** The size guard (§ 7.5, W6): stops a run whose waveform passes the limit, keeping what it wrote. */
  private startWaveWatchdog(wave: RunWave, handle: BatchHandle): void {
    this.stopWaveWatchdog();
    this.waveWatchdog = setInterval(() => {
      if (this.wave !== wave || this.batchRun !== handle) return this.stopWaveWatchdog();
      if ((this.waveBytes(wave) ?? 0) <= wave.maxBytes) return;
      this.stopWaveWatchdog();
      // A kill that came too late (the run had already ended) decided nothing: the run keeps its own outcome.
      this.guardKilled = handle.kill();
    }, this.waveCheckMs);
  }

  private stopWaveWatchdog(): void {
    if (this.waveWatchdog) {
      clearInterval(this.waveWatchdog);
      this.waveWatchdog = null;
    }
  }

  /** Offers the ended run's waveform with `WAVE-READY`, sent before its `DONE`/`ERROR` (§ 7.4). */
  private announceWave(status: WaveStatus): void {
    this.stopWaveWatchdog();
    const wave = this.wave;
    if (wave === null) return;
    const bytes = this.waveBytes(wave);
    if (bytes === undefined) {
      // A run that wrote nothing has no waveform to offer; the student's own dump says why.
      if (wave.own) this.send({ verb: 'LOG', text: OWN_DUMP_MISSING_MESSAGE });
      this.wave = null;
      return;
    }
    wave.status = status;
    // GHW alone has no end stamp: a VCD ends where its writer stopped, which an own dump may do early.
    const endFs = wave.format === 'ghw' ? wave.endFs : undefined;
    const limit = this.clientReadsWaveLimit ? { limit: wave.maxBytes } : {};
    this.send({ verb: 'WAVE-READY', run: wave.run, format: wave.format, bytes, status, ...(endFs !== undefined && { endFs }), ...limit });
  }

  /** Stops the last run and returns the number of the new one. */
  private replaceRun(): number {
    // Cleared first: the run being replaced is not offered, its waveform is obsolete (W10).
    this.clearWave();
    this.values.cancel();
    this.stopActive('stopped');
    this.setState('compiling');
    return ++this.runRequest;
  }

  async handleRun(files: VhdlFileInput[], topFile?: string, runTarget?: string): Promise<void> {
    // The check asked for is this run's alone; one still running for the last run is no longer news.
    const synth = this.synthCheck.takeForRun();
    const request = this.replaceRun();

    const settings = this.settingsForRun();
    if (settings === undefined) {
      this.synthCheck.skip(synth);
      return;
    }
    const { board, compilerOptions, uart, spi } = settings;
    // Before the first await: a WAVE-LIMIT that comes while this run compiles is for the next one.
    const waveLimit = runWaveLimit(this.waveLimits, this.waveLimitRequest);

    const engine = this.chooseEngine(topFile);
    const refusal = refusalBeforeCompile(files, topFile, engine);
    if (refusal !== undefined) {
      this.failRun('analyze', refusal);
      this.synthCheck.skip(synth);
      return;
    }

    const { sources, memory } = splitRunFiles(files);
    const prepare: PrepareRequest = {
      dir: this.dir,
      files: sources,
      topFile,
      runTarget,
      wave: this.waveRequest(),
      board,
      compilerOptions,
      signal: this.compileAbort.signal,
      ...uartRequest(uart),
      ...spiRequest(spi),
    };
    const prepared = await this.prepareInTurn(engine, request, { prepare, memory });
    // Closed, or superseded by a newer RUN while compiling: starting now would leave a
    // simulator running that nothing tracks, and even a failure is no longer news.
    if (prepared === undefined || this.destroyed || request !== this.runRequest) {
      this.synthCheck.skip(synth);
      return;
    }
    this.runUart = uart;
    this.runSpi = spi;
    this.startPrepared(engine, prepared, waveLimit);
    this.synthCheck.start(synth, { engine, prepared, files: sources, memory });
  }

  /** A finished compile: its failure, or the run it prepared. */
  private startPrepared(engine: SimEngine, prepared: PrepareResult, waveLimit: number): void {
    if (!prepared.ok) {
      this.failRun(prepared.stage, prepared.text);
      return;
    }
    this.engine = engine;
    // Together: `RESET` restarts this plan with this limit.
    this.plan = prepared.plan;
    this.planWaveLimit = waveLimit;
    for (const message of prepared.plan.messages) this.send({ verb: 'LOG', text: message });
    if (prepared.plan.mode === 'batch') this.startBatchRun(engine, prepared.plan);
    else this.startRun(engine, prepared.plan);
  }

  /**
   * The board of the run starting now. The last inputs are replayed into the next run
   * (`startRun`); on a board where they mean something else they would press buttons or
   * set switches nobody touched, so they are dropped.
   */
  private setRunBoard(board: BoardIo): void {
    if (!sameStimMeaning(this.runBoard, board)) this.lastStimBits = null;
    this.runBoard = board;
  }

  /**
   * The board the run is for, or undefined after refusing the run: a client that sent a
   * broken board never gets a simulation with names it did not ask for. One error for one
   * problem: the BOARD frame itself is not answered, so its reason comes here.
   */
  private boardForRun(): BoardIo | undefined {
    const decoded = this.decodedBoard;
    if (!decoded.ok) {
      this.refuseRun(`${RUN_REFUSED_FOR_BOARD}\n${decoded.reason}`);
      return undefined;
    }
    this.setRunBoard(decoded.board);
    return decoded.board;
  }

  /** The compiler options the run is for, or undefined after refusing the run, as `boardForRun` does. */
  private optionsForRun(): CompilerOptions | undefined {
    const decoded = this.decodedOptions;
    if (decoded.ok) return decoded.options;
    this.refuseRun(`${RUN_REFUSED_FOR_OPTIONS}\n${decoded.reason}`);
    return undefined;
  }

  /** What the frames before a RUN set for it, or undefined after refusing it: the first that is invalid says why. */
  private settingsForRun(): { board: BoardIo; compilerOptions: CompilerOptions; uart: UartSettings; spi: SpiSettings } | undefined {
    const board = this.boardForRun();
    if (board === undefined) return undefined;
    const compilerOptions = this.optionsForRun();
    if (compilerOptions === undefined) return undefined;
    const uart = this.uartForRun(board);
    if (uart === undefined) return undefined;
    const spi = this.spiForRun(board, uart);
    return spi === undefined ? undefined : { board, compilerOptions, uart, spi };
  }

  /** The memory settings the run is for, or undefined after refusing the run, as `uartForRun` does. */
  private spiForRun(board: BoardIo, uart: UartSettings): SpiSettings | undefined {
    const decoded = this.decodedSpi;
    if (!decoded.ok) {
      this.refuseRun(`${RUN_REFUSED_FOR_SPI}\n${decoded.reason}`);
      return undefined;
    }
    const { settings } = decoded;
    const clash = settings.enabled ? spiNameClash(settings.pins, board, uart) : undefined;
    if (clash === undefined) return settings;
    this.refuseRun(`${RUN_REFUSED_FOR_SPI}\nSPI: ${clash}`);
    return undefined;
  }

  /**
   * The terminal settings the run is for, or undefined after refusing the run: an invalid `UART`
   * frame, or an enabled pin named like one of the board's ports (§ 6.1), as `boardForRun` does.
   */
  private uartForRun(board: BoardIo): UartSettings | undefined {
    const decoded = this.decodedUart;
    if (!decoded.ok) {
      this.refuseRun(`${RUN_REFUSED_FOR_UART}\n${decoded.reason}`);
      return undefined;
    }
    const { settings } = decoded;
    if (!settings.enabled) return settings;
    const boardNames = boardPortKeys(board, { legacyReset: true });
    const clash = [settings.pins.rx, settings.pins.tx].find((name) => boardNames.has(name.toLowerCase()));
    if (clash === undefined) return settings;
    this.refuseRun(`${RUN_REFUSED_FOR_UART}\nUART: ${JSON.stringify(clash)} is one of the board's own port names.`);
    return undefined;
  }

  /**
   * A RUN that never starts: why, as `ERROR protocol`, then `DONE refused`, since an
   * `ERROR protocol` alone leaves a run going (a refused RESET). The page then lets go of
   * the run and its socket, freeing the place on the server.
   */
  private refuseRun(text: string): void {
    this.failRun('protocol', text);
    this.send({ verb: 'DONE', reason: 'refused' });
  }

  /**
   * One compile at a time in the session folder: a compile cannot be stopped half-way,
   * and two would write over each other's files there. A RUN waits for the compile
   * before it; one superseded meanwhile (a newer RUN, Stop, a closed tab) never starts.
   */
  private async prepareInTurn(engine: SimEngine, request: number, { prepare, memory }: StagedPrepare): Promise<PrepareResult | undefined> {
    // A replay of the last run reads the work library this compile rewrites: it is killed, then awaited.
    await Promise.all([this.compiling, this.values.settled]);
    if (this.destroyed || request !== this.runRequest) return undefined;
    try {
      stageMemoryFiles(prepare.dir, memory);
    } catch (err) {
      return { ok: false, stage: 'internal', text: `The memory files (.hex) could not be prepared: ${String(err)}` };
    }
    const preparing = engine.prepare(prepare);
    this.compiling = preparing.then(
      () => undefined,
      () => undefined,
    );
    return preparing;
  }

  private failRun(stage: ErrorStage, text: string): void {
    this.send({ verb: 'ERROR', stage, text });
    this.setState('stopped');
  }

  private startRun(engine: SimEngine, plan: RunPlan): void {
    this.lastSentState = null;
    // These outlive a single run — they live in the session's temp
    // directory, and a re-`RUN`/`RESET` reuses it. Inheriting them is not
    // cosmetic: the pacing loop (§ 5.9) reads the heartbeat as "how far
    // this run has got", so a stale one reports the *previous* run's
    // simulated time and stalls the fresh process for exactly as long as
    // that run lasted (§ 5.11). The heartbeat gets a per-run name rather
    // than a delete, since the old process may outlive the delete by a
    // few ms; `output.txt` is shared but milder — one stale board state,
    // corrected by this run's first real one.
    this.runSeq++;
    this.removeStaleOutput();
    this.beginStimLog();
    // A fresh process starts having applied nothing, so the queue restarts
    // as the one current input state rather than replaying the old run's
    // backlog — what `input.txt` surviving across runs used to give for
    // free (§ 5.11), now that it holds transitions instead of a snapshot.
    this.stimQueue = this.lastStimBits ? [{ seq: ++this.stimSeq, bits: this.lastStimBits }] : [];
    this.writeStimQueue();
    // Opened read-write and non-blocking before the simulator starts: read-write so
    // this open doesn't wait for a reader and the simulator's own read-mode open
    // doesn't wait for a writer; non-blocking so a full FIFO could never
    // stall this event loop (PACING_MAX_OUTSTANDING keeps it from filling).
    if (plan.pacing === 'fifo') {
      execFileSync('mkfifo', [this.pacingPath()]);
      this.pacingFd = openSync(this.pacingPath(), fsConstants.O_RDWR | fsConstants.O_NONBLOCK);
    }
    this.beginDevices(plan, pinStates(plan));
    const handle = engine.startBoardRun(plan, this.runFiles(plan));
    this.run = handle;
    if (plan.pacing === 'fifo') this.startPacing(handle);
    else this.startStdinPacing(handle);
    // Identity-checked against `handle`, not just `this.destroyed`/
    // `this.state`: `kill()` (Stop/Reset/a new RUN) sets `this.run = null`
    // synchronously, but the killed child's own `close` event is
    // necessarily asynchronous — if a new run has *already* started by
    // the time it arrives, `this.state` reads 'running' again (the new
    // run's), so a plain state check would misattribute this stale exit
    // to it. `this.run !== handle` is what actually tells them apart.
    handle.onExit((code, stderr, signal) => {
      if (this.destroyed || this.run !== handle) return;
      this.run = null;
      const wasRunning = this.state === 'running';
      this.setState('stopped');
      this.stopOutputPolling();
      this.stopPacing();
      // The simulator has closed its files: what it wrote last arrives before its DONE (§ 6.3).
      this.finishDevices();
      this.endOutput();
      if (!wasRunning) return;
      // A board design that ends the simulation itself (`$finish`, `std.env.finish`)
      // is a completed run, not a crash: the student asked for it.
      if (code === 0) this.send({ verb: 'DONE', reason: 'completed' });
      else this.reportFailedRun({ engine, plan }, { code, stderr, signal });
    });
    // The design's own report/assert/$display output — the simulator writes this to
    // stdout, not the result file, so it needs its own forwarding path
    // (the generated testbench itself never writes to stdout, so
    // everything that arrives here is the student's own `report`/
    // `assert`, never internal plumbing).
    this.beginOutput();
    handle.onOutput((line) => this.forwardOutputLine(line));
    this.setState('running');
    this.sendDevicePins();
    this.send({ verb: 'READY' });
    this.startOutputPolling(() => this.pollOutput());
  }

  /**
   * The run's terminal and memory, when its settings have them on (§ 7.2): a new run number
   * and files that do not exist yet. Earlier runs' files are removed first, by their recorded
   * paths — never by a pattern, as the session folder holds the student's sources too.
   */
  private beginDevices(plan: RunPlan, uartPins: UartRunPins): void {
    this.retireDevices();
    this.removeDeviceLeftovers();
    const run = ++this.deviceStarts;
    if (this.runUart.enabled) this.uartRun = new UartRun(this.dir, run, uartPins);
    if (this.runSpi.enabled) this.spiRun = new SpiRun({ dir: this.dir, run, pins: spiPinStates(plan), bytes: this.runSpi.bytes });
    this.spiSeed = this.spiRun?.hasMemory ? this.spiRun.files.seed : undefined;
  }

  /** `UART-PINS` and `SPI-PINS`, the run boundary (§ 6.3): only for a device that is on. */
  private sendDevicePins(): void {
    const { uartRun: uart, spiRun: spi } = this;
    if (uart !== null) this.send({ verb: 'UART-PINS', run: uart.run, rx: uart.pins.rx, tx: uart.pins.tx });
    if (spi !== null) this.send({ verb: 'SPI-PINS', run: spi.run, ...spi.pins });
  }

  /** The devices' last reads, whose frames come before the run's own end. */
  private finishDevices(): void {
    this.finishUart();
    this.finishSpi();
  }

  private retireDevices(): void {
    this.retireUart();
    this.retireSpi();
  }

  /** The memory's last bounded read (docs/impl_spi_memory.md § 6); then it is retired. */
  private finishSpi(): void {
    const spi = this.spiRun;
    if (spi === null) return;
    const { frames, incomplete } = spi.finalRead();
    for (const frame of frames) this.send(frame);
    if (incomplete) this.send({ verb: 'LOG', text: SPI_INCOMPLETE_MESSAGE });
    this.retireSpi();
  }

  private retireSpi(): void {
    const spi = this.spiRun;
    if (spi === null) return;
    this.spiRun = null;
    const dropped = spi.malformedLines;
    if (dropped > 0) console.warn(`SPI memory: ${dropped} line(s) of run ${spi.run}'s log were not log lines and were dropped.`);
    this.deviceLeftovers.push(...spi.paths);
  }

  /** The run's last bounded read of its terminal (§ 6.3), whose frames come before the run's own end; then it is retired. */
  private finishUart(): void {
    const uart = this.uartRun;
    if (uart === null) return;
    const { frames, incomplete } = uart.finalRead();
    for (const frame of frames) this.send(frame);
    if (incomplete) this.send({ verb: 'LOG', text: UART_INCOMPLETE_MESSAGE });
    this.retireUart();
  }

  /** Retires the run's terminal: its send is dropped, its files are never read again, and their paths wait to be removed. */
  private retireUart(): void {
    const uart = this.uartRun;
    if (uart === null) return;
    this.uartRun = null;
    const dropped = uart.malformedLines;
    if (dropped > 0) console.warn(`RS232 terminal: ${dropped} line(s) of run ${uart.run}'s log were not log lines and were dropped.`);
    this.deviceLeftovers.push(...uart.paths);
  }

  /** Removes the files of retired runs; a file Windows still holds is tried again at the next start. */
  private removeDeviceLeftovers(): void {
    this.deviceLeftovers = this.deviceLeftovers.filter((path) => {
      try {
        rmSync(path, { force: true });
        return false;
      } catch {
        return true;
      }
    });
  }

  /** One output poll of the devices, whatever the board state does (§ 7.2). */
  private pollDevices(): void {
    for (const frame of this.uartRun?.poll() ?? []) this.send(frame);
    this.pollSpi();
  }

  private pollSpi(): void {
    for (const frame of this.spiRun?.poll() ?? []) this.send(frame);
  }

  /**
   * The simulator's own output — a design's `$display`/`report` text — goes through a
   * per-run line budget so a design that prints on every clock edge cannot flood the
   * socket and the console (`outputLimiter.ts`). Both run kinds share these three.
   */
  private beginOutput(): void {
    this.endOutput();
    this.simulatorReport = null;
    this.limiter = createOutputLimiter(Date.now);
    this.limiterTimer = setInterval(() => this.sendLogLines(this.limiter?.flush() ?? []), LIMITER_FLUSH_MS);
  }

  private forwardOutputLine(line: string): void {
    const sent = /\S/.test(line) && !this.isHiddenWaveNotice(line) ? (this.limiter?.accept(line) ?? []) : [];
    this.sendLogLines(sent);
    // Whether the line budget let the report through: a dropped one is quoted at the end.
    const report = reportOf(line, sent.includes(line));
    if (report !== undefined) this.simulatorReport = explainingReport(this.simulatorReport, report);
  }

  /**
   * Tells the student why a run failed (runFailure.ts). The server log hears of a crash,
   * even after a report, since a design can print its error and then crash; and of a
   * run that died with no word at all, since its student gets only a guess.
   */
  private reportFailedRun({ engine, plan }: { engine: SimEngine; plan: RunPlan }, exit: SimulatorExit): void {
    const crash = crashBeyondReport(exit, this.simulatorReport);
    const report = crash === undefined ? this.simulatorReport : null;
    const logged = crash ?? (report === null ? silentExitOf(exit) : undefined);
    if (logged !== undefined) this.onCrash?.(`${simulatorName(engine.language)} ${logged}`);
    // Before the ERROR: its `VALUES-PENDING` keeps the page's socket open for the values.
    this.offerValues(engine, plan, report);
    this.send({ verb: 'ERROR', stage: 'runtime', text: failedRunText(exit.stderr, report, this.memoryCapMb) });
  }

  /** A run that stopped on its own report is replayed for its values (docs/impl_values_at_error.md § 4.5). */
  private offerValues(engine: SimEngine, plan: RunPlan, report: SimulatorReport | null): void {
    const board = plan.mode === 'board';
    this.values.start({
      engine,
      plan,
      report,
      inputLog: board ? (this.stimLog ?? undefined) : undefined,
      heartbeat: board ? this.heartbeatName() : undefined,
      spiSeed: this.spiSeed,
      hadUartInput: board && this.uartInputSent,
    });
  }

  /** Reports what the budget dropped in the last window, then stops budgeting. */
  private endOutput(): void {
    this.stopLimiterTimer();
    if (this.limiter) this.sendLogLines(this.limiter.finish());
    this.limiter = null;
  }

  private stopLimiterTimer(): void {
    if (this.limiterTimer) {
      clearInterval(this.limiterTimer);
      this.limiterTimer = null;
    }
  }

  private sendLogLines(lines: readonly string[]): void {
    for (const text of lines) this.send({ verb: 'LOG', text });
  }

  private startOutputPolling(poll: () => void): void {
    this.stopOutputPolling();
    this.outputPollTimer = setInterval(poll, OUTPUT_POLL_MS);
  }

  private stopOutputPolling(): void {
    if (this.outputPollTimer) {
      clearInterval(this.outputPollTimer);
      this.outputPollTimer = null;
    }
  }

  /** The first line of `output.txt` as `<board bits> <last applied seq>`, or nothing before the run has written one. */
  private readBoardLine(): { bits: string; ack: number } | undefined {
    let text: string;
    try {
      text = readFileSync(this.outputPath(), 'utf8');
    } catch {
      return undefined; // Nothing written yet.
    }
    const [rawBits = '', ackText = ''] = (text.split('\n')[0] ?? '').trim().split(/\s+/);
    const bits = normaliseBoardBits(rawBits);
    return bits.length === stateLength(this.runBoard) ? { bits, ack: parseInt(ackText, 10) } : undefined;
  }

  /** Drops the queued transitions the testbench says it has applied. */
  private acknowledge(ack: number): void {
    if (Number.isNaN(ack) || this.stimQueue[0]?.seq === undefined || this.stimQueue[0].seq > ack) return;
    this.stimQueue = this.stimQueue.filter((s) => s.seq > ack);
    this.writeStimQueue();
  }

  private pollOutput(): void {
    this.pollDevices();
    const line = this.readBoardLine();
    if (line === undefined) return;
    this.acknowledge(line.ack);
    if (line.bits === this.lastSentState) return;
    this.lastSentState = line.bits;
    this.send({ verb: 'STATE', bits: line.bits });
  }

  /**
   * Real-time pacing (§ 5.13): tops the testbench's pacing FIFO up to one
   * grant per `PACING_STEP_MS` of real time since the simulation started (`pacingDue`). Grants
   * only ever let the simulation proceed, so a tick that fires late (a
   * loaded or CPU-capped machine) holds the simulation back instead of
   * letting it run ahead — the failure mode of § 5.9's pause-when-ahead
   * design, which on such a machine let a clockless design get a minute
   * ahead and then froze it, inputs and all, for that minute.
   * Identity-checked against `handle`, same pattern as `startRun`'s
   * `onExit`: a stale tick must not act on whatever replaced this run.
   */
  private startPacing(handle: RunHandle): void {
    this.simulationStartTime = null;
    let granted = 0;
    const tick = () => {
      if (this.run !== handle || this.pacingFd === null) return;
      let consumed = 0;
      try {
        const n = parseInt(readFileSync(this.heartbeatPath(), 'utf8').trim(), 10);
        if (!Number.isNaN(n)) consumed = Math.floor(n / PACING_STEP_MS);
      } catch {
        // No heartbeat yet — nothing consumed.
      }
      const due = this.pacingDue();
      const target = Math.min(due, consumed + PACING_MAX_OUTSTANDING);
      if (target > granted) {
        try {
          granted += writeSync(this.pacingFd, '\n'.repeat(target - granted));
        } catch {
          // EAGAIN: FIFO full — retry next tick.
        }
      }
      this.pacingTimer = setTimeout(tick, PACING_CHECK_MS);
    };
    tick();
  }

  /**
   * `startPacing`, for `plan.pacing === 'stdin'` (Windows): the same schedule —
   * one grant per `PACING_STEP_MS` of real time since the simulation started (`pacingDue`),
   * never more than `PACING_MAX_OUTSTANDING` ahead of what the testbench
   * has consumed — delivered through the child's stdin instead of a FIFO.
   * Kept separate rather than folded into `startPacing` so the POSIX path
   * above stays exactly as it was verified.
   *
   * There is no EAGAIN to handle: the write is a Node stream write, queued
   * in memory if the OS pipe is full (bounded by the outstanding cap, at
   * one byte per grant), so it can neither block the event loop nor fail
   * for want of room.
   */
  private startStdinPacing(handle: RunHandle): void {
    this.simulationStartTime = null;
    let granted = 0;
    const tick = () => {
      if (this.run !== handle) return;
      let consumed = 0;
      try {
        const n = parseInt(readFileSync(this.heartbeatPath(), 'utf8').trim(), 10);
        if (!Number.isNaN(n)) consumed = Math.floor(n / PACING_STEP_MS);
      } catch {
        // No heartbeat yet, or GHDL has the file open mid-write (Windows
        // refuses a read of a file held open for writing more readily than
        // POSIX does) — either way, treat it as nothing consumed yet.
      }
      const due = this.pacingDue();
      const target = Math.min(due, consumed + PACING_MAX_OUTSTANDING);
      if (target > granted) {
        handle.grantPacing(target - granted);
        granted = target;
      }
      this.pacingTimer = setTimeout(tick, PACING_CHECK_MS);
    };
    tick();
  }

  /**
   * The grants due by now: one per `PACING_STEP_MS` of real time since the
   * simulation itself started — its first board line or heartbeat, which both
   * testbenches write before they wait for a grant — not since the process was
   * spawned. A simulator that compiles the design as it starts (GHDL's llvm-jit
   * on Apple silicon takes most of a second, mcode a little) would otherwise be
   * owed that compile time as a burst of grants, and race through it faster
   * than `output.txt` is polled, so short-lived board states never showed.
   */
  private pacingDue(): number {
    if (this.simulationStartTime === null) {
      if (!existsSync(this.outputPath()) && !existsSync(this.heartbeatPath())) return 0;
      this.simulationStartTime = Date.now();
    }
    return Math.floor((Date.now() - this.simulationStartTime) / PACING_STEP_MS);
  }

  private stopPacing(): void {
    if (this.pacingTimer) {
      clearTimeout(this.pacingTimer);
      this.pacingTimer = null;
    }
    if (this.pacingFd !== null) {
      closeSync(this.pacingFd);
      this.pacingFd = null;
      rmSync(this.pacingPath(), { force: true });
    }
  }

  private startBatchRun(engine: SimEngine, plan: RunPlan): void {
    this.beginOutput();
    const wave = this.beginWave(plan);
    const onOutput = (line: string) => {
      this.forwardOutputLine(line);
      // Every line, before the budget drops any: a GHW waveform stops at its last change, not where the run ended.
      if (wave !== null) wave.endFs = laterTime(wave.endFs, line);
    };
    // Before the spawn, as for a board run: the retired runs' files go before the testbench may write a file of that name.
    this.beginDevices(plan, { rx: 'unused', tx: 'unused' });
    const spi = this.spiRun?.hasMemory ? this.spiRun.files : undefined;
    const handle = engine.startBatchRun(plan, { onOutput, timeoutMs: BATCH_TIMEOUT_MS, waveFile: wave?.fileName, spi });
    this.batchRun = handle;
    this.setState('running');
    this.sendDevicePins();
    this.send({ verb: 'READY' });
    if (wave !== null) this.startWaveWatchdog(wave, handle);
    if (spi !== undefined) this.startOutputPolling(() => this.pollSpi());

    handle.done.then((result) => {
      if (this.destroyed || this.batchRun !== handle) return; // superseded by Stop/Reset/a new RUN
      this.batchRun = null;
      this.stopOutputPolling();
      this.finishDevices();
      const wasRunning = this.state === 'running';
      this.setState('stopped');
      this.endOutput();
      if (wasRunning) this.reportBatchEnd(engine, plan, result); // otherwise already reported via handleStop's own DONE
    });
  }

  /**
   * Whether the run's waveform ended up over its limit: also when it passed the limit between
   * two of the guard's checks and the run ended first (docs/impl_wave_limit_slider.md).
   */
  private waveOverLimit(): boolean {
    const wave = this.wave;
    return wave !== null && (this.waveBytes(wave) ?? 0) > wave.maxBytes;
  }

  /**
   * The waveform status of a batch run that ended on its own or by the size guard. A waveform over
   * its limit is marked so. A client older than protocol 11 reads `size-limit` as "the simulation
   * was stopped", so a run that ended by itself is not marked so for it: it gets the status it got
   * before, when the guard missed. A run that ended by itself – passing or failing – closed its
   * waveform normally.
   */
  private batchWaveStatus(overLimit: boolean, timedOut: boolean): WaveStatus {
    if (this.guardKilled || (overLimit && this.clientReadsWaveLimit)) return 'size-limit';
    return timedOut ? 'timeout' : 'complete';
  }

  /**
   * How a batch run that ended on its own – or was ended by the size guard – is reported. The
   * run's outcome is the guard's only when its kill stopped a process still running, whatever exit
   * code the dying simulator chose.
   */
  private reportBatchEnd(engine: SimEngine, plan: RunPlan, result: BatchResult): void {
    const limit = this.wave?.maxBytes ?? 0;
    const overLimit = this.guardKilled || this.waveOverLimit();
    this.announceWave(this.batchWaveStatus(overLimit, result.timedOut));
    if (this.guardKilled) {
      this.send({ verb: 'LOG', text: sizeLimitMessage(limit) });
      this.send({ verb: 'DONE', reason: 'stopped' });
      return;
    }
    if (overLimit) this.send({ verb: 'LOG', text: overLimitMessage(limit) });
    this.reportOwnOutcome(engine, plan, result);
  }

  /** How a batch run ended by itself, or by its timeout: completed, failed or timed out. */
  private reportOwnOutcome(engine: SimEngine, plan: RunPlan, { code, timedOut, stderr, signal }: BatchResult): void {
    if (timedOut) {
      this.send({
        verb: 'ERROR',
        stage: 'runtime',
        text: `Simulation exceeded ${BATCH_TIMEOUT_MS / MS_PER_SECOND}s and was stopped. Check for a process with no wait statement, or a wait condition that never becomes true.`,
      });
    } else if (code !== 0) {
      this.reportFailedRun({ engine, plan }, { code, stderr, signal: signal ?? null });
    } else {
      this.send({ verb: 'DONE', reason: 'completed' });
    }
  }

  /**
   * Queues a `STIM`'s steps: one input state, or a bouncing button's timed steps,
   * which the testbench applies exactly `holdNs` apart in simulated time.
   */
  handleStim(steps: readonly StimStep[]): void {
    if (this.state !== 'running' || this.plan?.mode !== 'board') return;
    const wrong = steps.find((step) => step.bits.length !== stimLength(this.runBoard));
    if (wrong !== undefined) {
      this.send({ verb: 'ERROR', stage: 'protocol', text: stimLengthMessage(this.runBoard, wrong.bits.length) });
      return;
    }
    if (isUnchanged(steps, this.lastStimBits)) return;
    this.lastStimBits = steps[steps.length - 1].bits;
    // Queued, not overwritten (§ 5.13): a press and its release can reach
    // this process in the same event-loop turn on a loaded machine, and a
    // snapshot file would let the release replace the press before GHDL
    // ever sampled it — a lost click.
    for (const step of steps) this.stimQueue.push({ seq: ++this.stimSeq, ...step });
    if (this.stimQueue.length > MAX_STIM_QUEUE) this.stimQueue.splice(0, this.stimQueue.length - MAX_STIM_QUEUE);
    this.writeStimQueue();
  }

  private writeStimQueue(): void {
    // Write-then-rename: input.txt is read concurrently by the running
    // GHDL process, and a rename within the same directory is atomic on
    // POSIX, so the reader never observes a partially-written queue.
    const tmp = `${this.inputPath()}.tmp`;
    writeFileSync(tmp, this.stimQueue.map(queueLine).join(''));
    this.renameOverOpenFile(tmp, this.inputPath());
  }

  /**
   * `renameSync`, retried — because the atomicity the method above relies
   * on is POSIX-only.
   *
   * Windows refuses to replace a file while another process holds it
   * open, and the running testbench reopens `input.txt` on every poll
   * (every 10 us or 1 ms of simulated time), so the two collide with
   * `EPERM` sooner or later. Observed in the packaged app: a switch flip
   * threw out of the `pollOutput` timer, which is an unhandled rejection
   * away from taking the backend down.
   *
   * Retrying rather than writing in place is the point: an in-place write
   * is exactly the torn read the temp-file dance exists to prevent. GHDL
   * holds the file open only for the microseconds it takes to read a
   * handful of lines, so the contended window is far shorter than one
   * retry step, and in practice the first retry succeeds.
   *
   * Giving up is survivable and deliberately quiet: the queue is still in
   * memory, and the next `STIM` or acknowledgement rewrites it. A dropped
   * write costs at worst one input update; a thrown error costs the
   * session.
   */
  private renameOverOpenFile(from: string, to: string): void {
    for (let attempt = 0; attempt <= MAX_RENAME_RETRIES; attempt++) {
      if (renamed(from, to)) return;
      // A synchronous sleep, because the whole point is to not yield to
      // an event loop that could start another write in between.
      Atomics.wait(SLEEP_SIGNAL, 0, 0, 1);
    }
    // Gave up; the next write will carry the same queue.
  }

  /**
   * The last run's `output.txt`. On Windows the simulator just killed may still hold it
   * open for a moment (EBUSY, EPERM); after a few tries it is left, which costs one stale
   * board state, corrected by the new run's first one — never the session.
   */
  private removeStaleOutput(): void {
    try {
      rmSync(this.outputPath(), { force: true, maxRetries: MAX_RENAME_RETRIES, retryDelay: 1 });
    } catch {
      // Still held: see above.
    }
  }

  handleReset(): void {
    this.values.withdraw();
    if (this.state !== 'running' || !this.engine || !this.plan) return;
    this.stopActive(null);
    this.clearWave();
    if (this.plan.mode === 'board') this.startRun(this.engine, this.plan);
    else this.startBatchRun(this.engine, this.plan);
  }

  handleStop(): void {
    this.values.withdraw();
    if (this.state === 'compiling') this.abandonCompile();
    else this.stopActive('stopped');
  }

  /**
   * Stop while a run compiles: the compile is left to finish, but its result is dropped
   * (the request number moves on, as for a newer RUN), so nothing starts after Stop.
   */
  private abandonCompile(): void {
    this.runRequest++;
    this.setState('stopped');
    this.send({ verb: 'DONE', reason: 'stopped' });
  }

  /** Tears down whichever of the two run kinds is currently active. */
  private stopActive(reason: 'stopped' | null): void {
    this.stopOutputPolling();
    this.stopPacing();
    // What the devices' files hold now; whatever the dying simulator writes later is never read.
    this.finishDevices();
    this.endOutput();
    // The guard had already stopped this batch run, which had not exited yet: its outcome stands.
    // guardKilled is reset at each batch start, so it never belongs to an earlier run.
    const guarded = this.batchRun !== null && this.guardKilled;
    if (this.run) {
      this.run.kill();
      this.run = null;
    }
    if (this.batchRun) {
      this.batchRun.kill();
      this.batchRun = null;
    }
    if (reason && this.state === 'running') {
      this.setState('stopped');
      this.announceStop(guarded);
      this.send({ verb: 'DONE', reason });
    }
  }

  /**
   * What a stopped run recorded is kept and offered (§ 7.4: status `stopped`) – as the size
   * guard's, with its message, when the guard stopped it before Stop arrived
   * (docs/impl_wave_limit_question.md).
   */
  private announceStop(guarded: boolean): void {
    if (!guarded) {
      this.announceWave('stopped');
      return;
    }
    const limit = this.wave?.maxBytes ?? 0;
    this.announceWave('size-limit');
    this.send({ verb: 'LOG', text: sizeLimitMessage(limit) });
  }

  /** Compiling or running: what closing it to make room would interrupt (sessionLimit.ts). */
  get simulating(): boolean {
    return this.state === 'compiling' || this.state === 'running';
  }

  /** When it last stopped simulating, or when it was made if it never simulated (sessionLimit.ts). */
  get idleSince(): number {
    return this.idleSinceMs;
  }

  destroy(): void {
    this.destroyed = true;
    this.compileAbort.abort();
    this.synthCheck.close();
    this.values.close();
    this.stopWaveWatchdog();
    this.stopOutputPolling();
    this.stopPacing();
    this.stopLimiterTimer();
    if (this.run) this.run.kill();
    if (this.batchRun) this.batchRun.kill();
    // Retried: on Windows the simulator just killed still holds the folder for a moment.
    void fs.rm(this.dir, { recursive: true, force: true, maxRetries: TEARDOWN_RETRIES, retryDelay: TEARDOWN_RETRY_MS }).catch(() => {});
  }
}
