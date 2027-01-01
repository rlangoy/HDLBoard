// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Workbench's WebSocket client for the simulation backend, which runs
 * GHDL or Icarus Verilog behind one endpoint —
 * ../../../docs/ghdl_implementation_plan.md § 6, § 8.2. The only file in this
 * app that speaks the wire protocol; `Workbench.tsx` calls this, never
 * `WebSocket` directly.
 *
 * Mirrors server/src/protocol.ts's grammar independently (a separate npm
 * package, in the browser, cannot import that file) — keep the two in
 * sync by hand if the protocol changes.
 */

import { isMemoryFile, sourceFolderFor } from './fileKinds';
import { memoryTextForRun } from './hexEditor/hexText';
import type { VhdlFile } from './files';
import type { RunWaveStatus, WaveFormat } from '../waveform/model';
import { BOARD_VERB, encodeBoardFrame, encodeV1BoardFrame, fitsV1BoardFrame } from '../../boards/boardFrame';
import type { BoardPorts } from '../../boards/types';
import type { CompilerOptions } from '../../project/types';
import { BOARD_TEXT } from './boardText';
import type { TimedStim } from './bouncyButtons';
import { WaveRunNumbers } from './waveRunNumbers';
import { parseSpiBytes, parseSpiPins, parseSpiState, spiFrame, type SpiClientHandlers, type SpiRunSettings } from './spi/spiFrames';
import { decodeUartItems, type UartItem } from './uart/uartItems';
import { parseStoppedValues, type StoppedValues } from './stoppedValues/stoppedValues';

/** `<bits>`, or `<bits>/<holdNs>` for a step that holds a set time. */
function stimStepText({ bits, holdNs }: TimedStim): string {
  return holdNs === undefined ? bits : `${bits}/${holdNs}`;
}

// 3: board shapes, a JSON BOARD body and STIM/STATE lengths per board (docs/board_io_v2_spec.md § 6).
// 4: timed STIM steps, `STIM <bits>/<holdNs> … <bits>` — a bouncing pushbutton.
// 5: `ERROR busy` — the server is full; the socket was refused, or closed for a new one.
// 6: `OPTIONS` — the project's compiler options, sent before RUN.
// 7: an `ERROR protocol` only refuses a request and the run goes on; a refused RUN ends with `DONE refused`.
// 8: `SYNTH-CHECK <id>` before a RUN asks for a synthesis check of its hardware top beside the
// simulation; `SYNTH-RESULT <id> <outcome>` answers it (docs/impl_sim_only_warnings.md § 7).
// 9: the RS232 terminal — `UART` before RUN, `UART-SEND`; `UART-PINS`, `UART-SENT`,
// `UART-REFUSED` and `UART-RECV` back (docs/impl_rs232_terminal.md § 6).
// 10: `VALUES-PENDING` before a runtime ERROR, then `VALUES` (a run's last values before
// the error) or `VALUES-NONE` (docs/impl_values_at_error.md § 4.6).
// 11: `WAVE-LIMIT <bytes>` before RUN – the desktop's waveform limit – and the run's limit
// in `WAVE-READY` (docs/impl_wave_limit_slider.md).
// 12: the SPI memory — `SPI` before RUN; `SPI-PINS`, `SPI-DATA` and `SPI-STATE` back (docs/impl_spi_memory.md § 4).
const PROTOCOL_VERSION = '12';
/**
 * The `ERROR` stage of a full server (server/src/sessionLimit.ts): this connection was
 * refused, or closed to make room for another student. The server closes the socket next.
 */
export const BUSY_STAGE = 'busy';
/** The `ERROR` stage of a frame the server would not act on: a refused request (protocol 7). */
const PROTOCOL_STAGE = 'protocol';
/** `DONE refused`: the RUN never started; the `ERROR protocol` before it said why (protocol 7). */
export const REFUSED_REASON = 'refused';
/** The first protocol whose BOARD frame carries a board's shape; an older backend gets the 1.6 frame. */
const SHAPED_BOARD_PROTOCOL = 3;
/** The first protocol that takes the OPTIONS frame; an older backend compiles with its own defaults. */
const OPTIONS_PROTOCOL = 6;
/** The first protocol that takes timed STIM steps; an older backend gets the final state alone. */
const TIMED_STIM_PROTOCOL = 4;
/**
 * The first protocol whose `ERROR protocol` only refuses a request (a RESET or a waveform
 * download over the server's limits, a bad STIM): the run goes on. An older backend's
 * may have refused the RUN, so it is reported as an error, as before.
 */
const REFUSAL_PROTOCOL = 7;
/** The `ERROR` stages that end a run (server/src/protocol.ts): the client then closes its socket. */
const RUN_ENDING_STAGES: readonly string[] = ['analyze', 'elaborate', 'runtime', 'internal'];
/** The first protocol that takes SYNTH-CHECK; an older backend runs the design unchecked. */
const SYNTH_PROTOCOL = 8;
/** The first protocol with the RS232 terminal; an older backend gets no UART frame. */
const UART_PROTOCOL = 9;
/** The first protocol that takes WAVE-LIMIT; an older backend records with its own limit. */
const WAVE_LIMIT_PROTOCOL = 11;
/** The first protocol with the SPI memory; an older backend gets no SPI frame. */
const SPI_PROTOCOL = 12;
/** How much of a malformed terminal frame the developer console shows. */
const MALFORMED_PREVIEW_CHARS = 80;

/** The `UART` frame: the terminal of the next run (docs/impl_rs232_terminal.md § 6.1). */
function uartFrame(uart: UartRunSettings): string {
  const pins = uart.pins === undefined ? {} : { rx: uart.pins.rx, tx: uart.pins.tx };
  return `UART\n${JSON.stringify({ enabled: uart.enabled, ...pins })}`;
}
/**
 * How long a finished run's socket stays open for its synthesis check's answer: longer than
 * the server's own limit (HDL_SYNTH_TIMEOUT_MS, 4 s), so a check that ends there is still heard.
 */
export const SYNTH_ANSWER_WAIT_MS = 10_000;
/**
 * How long a run that stopped on an error keeps its socket open for its values
 * (`VALUES-PENDING`, protocol 10): longer than the server's own limit on the replay
 * (HDL_VALUES_TIMEOUT_MS, 60 s), so a replay that ends there is still heard.
 */
export const VALUES_ANSWER_WAIT_MS = 90_000;
/** A backend that answers WELCOME without a number is the oldest one. */
const OLDEST_PROTOCOL = 1;
/** What a backend older than the BOARD frame answers it with: it then runs with the Default names. */
const UNKNOWN_BOARD_VERB = `Unknown verb: "${BOARD_VERB}"`;

/** A synthesis check of the run's hardware top (protocol 8): the page's number for it, the unit, the files it reads. */
export interface SynthCheckRequest {
  readonly id: number;
  readonly top: string;
  readonly files: readonly string[];
}

/** How the server ended a check without an exit code (server/src/protocol.ts `SynthOutcome`). */
const SYNTH_STOPS = ['timeout', 'crash', 'unavailable', 'busy', 'skipped', 'refused'] as const;
export type SynthStop = (typeof SYNTH_STOPS)[number];
const isSynthStop = (word: string): word is SynthStop => (SYNTH_STOPS as readonly string[]).includes(word);

/**
 * How a check ended: GHDL's exit code, the server's reason, or the page's own —
 * `unsupported` (the backend predates protocol 8), `no-answer` (none came in time).
 */
export type SynthOutcome = { readonly kind: 'exit'; readonly code: number } | { readonly kind: SynthStop | 'unsupported' | 'no-answer' };

export interface SynthResult {
  readonly id: number;
  readonly outcome: SynthOutcome;
  /** What GHDL printed. */
  readonly text: string;
}

const CHECK_NUMBER = /^\d{1,15}$/;

/** `SYNTH-RESULT <id> exit <code>` or `SYNTH-RESULT <id> <stop>`, with GHDL's text as the body; undefined when malformed. */
export function parseSynthResult(inline: string, body: string): SynthResult | undefined {
  const [idText = '', kind = '', code, ...rest] = inline.split(' ');
  if (!CHECK_NUMBER.test(idText) || rest.length > 0) return undefined;
  const id = Number(idText);
  if (kind === 'exit') return code !== undefined && CHECK_NUMBER.test(code) ? { id, outcome: { kind: 'exit', code: Number(code) }, text: body } : undefined;
  return code === undefined && isSynthStop(kind) ? { id, outcome: { kind }, text: body } : undefined;
}

/** The RS232 terminal's settings for a run (`UART`, docs/impl_rs232_terminal.md § 6.1). */
export interface UartRunSettings {
  readonly enabled: boolean;
  /** The design's Rx and Tx ports; with the terminal off only sent for the extra-port hint. */
  readonly pins?: { readonly rx: string; readonly tx: string };
}

/** How a terminal pin stands at a run's start: `on` has a model, `absent` is not a port, `unused` a testbench run's. */
export type UartPinState = 'on' | 'absent' | 'unused';
/** Why the server did not take a send. */
export type UartRefusal = 'idle' | 'busy';

/** `UART-PINS <run> <rx> <tx>`: the run boundary (§ 6.3). */
export interface UartPinsFrame {
  readonly run: number;
  readonly rx: UartPinState;
  readonly tx: UartPinState;
}

/** The terminal's frames (protocol 9). */
export interface UartClientHandlers {
  onPins(pins: UartPinsFrame): void;
  onSent(id: number, count: number): void;
  onRefused(id: number, reason: UartRefusal): void;
  onReceived(items: readonly UartItem[]): void;
  /** The run was started with the terminal on, but the backend predates protocol 9. */
  onUnsupported(): void;
}

const UART_PIN_STATES: readonly string[] = ['on', 'absent', 'unused'];
const UART_REFUSALS: readonly string[] = ['idle', 'busy'];

/** `UART-PINS`' inline arguments, or undefined when they are malformed. */
export function parseUartPins(inline: string): UartPinsFrame | undefined {
  const [run = '', rx = '', tx = '', ...rest] = inline.split(' ');
  if (!RUN_NUMBER.test(run) || !UART_PIN_STATES.includes(rx) || !UART_PIN_STATES.includes(tx) || rest.length > 0) return undefined;
  return { run: Number(run), rx: rx as UartPinState, tx: tx as UartPinState };
}

/** What the frames sent before a RUN set for it. They go with every RUN, so a reconnect needs no state. */
export interface RunSettings {
  /** Whether a batch run records a waveform (WAVE). */
  readonly recordWave: boolean;
  /**
   * The waveform limit the run asks for, in bytes (WAVE-LIMIT): the desktop app's slider.
   * Omitted, no WAVE-LIMIT is sent and the backend uses its own limit, as a browser page does.
   */
  readonly waveLimitBytes?: number;
  /** The board's port names (BOARD). */
  readonly board: BoardPorts;
  /** A synthesis check beside the run (SYNTH-CHECK); absent, none. Answered through `onSynthResult`. */
  readonly synthCheck?: SynthCheckRequest;
  /** The project file's compilerOptions (OPTIONS); omitted, every option at its default. */
  readonly compilerOptions?: CompilerOptions;
  /** The RS232 terminal (UART); omitted, no UART frame — an older page's behaviour. */
  readonly uart?: UartRunSettings;
  /** The SPI memory (SPI); omitted, no SPI frame. */
  readonly spi?: SpiRunSettings;
}

export interface HdlClientHandlers {
  onReady(): void;
  /** `STATE`'s payload as sent; `decodeState` reads it for the active board. */
  onState(bits: string): void;
  onLog(text: string): void;
  /** The run ended on an error, or never started. */
  onError(stage: string, text: string): void;
  /** The server refused one request, and why; the run goes on (protocol 7). */
  onRefused(text: string): void;
  onDone(reason: string): void;
  onClosed(): void;
  /** A synthesis check's answer (protocol 8), or the page's own when none can come. */
  onSynthResult?(result: SynthResult): void;
  /** The last run's values before its runtime error (protocol 10, docs/impl_values_at_error.md). */
  onValues?(values: StoppedValues): void;
  /**
   * The backend does not know the BOARD frame, so it simulates with the Default names.
   * Called once per connection; no more BOARD frames are sent on it.
   */
  onOldBackend?(): void;
  /** The waveform frames (docs/waveform_viewer_spec.md § 7.4); omitted, they are ignored. */
  wave?: WaveClientHandlers;
  /** The RS232 terminal's frames (docs/impl_rs232_terminal.md § 6.2); omitted, they are ignored. */
  uart?: UartClientHandlers;
  spi?: SpiClientHandlers;
}

/** `WAVE-READY <run> <format> <bytes> <status> [<endFs|-> [<limit>]]`: a run wrote a waveform. */
export interface WaveReady {
  readonly run: number;
  readonly format: WaveFormat;
  readonly bytes: number;
  readonly status: RunWaveStatus;
  /** The latest simulated time the run's output named, in fs, when the backend says (a GHW stops at its last change). */
  readonly endFs?: number;
  /** The run's waveform limit in bytes, from a backend at protocol 11 or later. */
  readonly limit?: number;
}

export interface WaveClientHandlers {
  onReady(ready: WaveReady): void;
  /** The transfer of `run` starts; `bytes` is the file's uncompressed size. */
  onBegin(run: number, bytes: number): void;
  /** One binary frame of gzip data, between `onBegin` and `onEnd`. */
  onChunk(chunk: ArrayBuffer): void;
  onEnd(run: number): void;
  /** That run's waveform is not available, or its transfer stopped. */
  onNone(run: number): void;
}

const WAVE_FORMATS: readonly string[] = ['ghw', 'vcd'];
const WAVE_STATUSES: readonly string[] = ['complete', 'stopped', 'timeout', 'size-limit'];
const RUN_NUMBER = /^\d{1,15}$/;
/** Whole femtoseconds; past 2^53 a `Number` is not exact, but the end only lengthens the waveform. */
const END_FS = /^\d{1,30}$/;
/** Whole bytes; a safe integer is at most 16 digits. */
const BYTE_COUNT = /^\d{1,16}$/;

/** A limit in bytes: plain digits, a safe integer, 0 included (a valid HDL_MAX_WAVE_BYTES). */
function byteCount(text: string): number | undefined {
  if (!BYTE_COUNT.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * `WAVE-READY`'s inline arguments, or undefined when they are malformed. The end time is
 * optional (an older backend sends none); in a frame of five fields a malformed one is
 * dropped and the waveform is still offered, at the length its file has. A sixth field,
 * the run's limit (protocol 11), is read strictly: its end time is digits or `-`.
 */
export function parseWaveReady(inline: string): WaveReady | undefined {
  const fields = inline.split(' ');
  const [run = '', format = '', bytes = '', status = '', end = '', limitText] = fields;
  if (!RUN_NUMBER.test(run) || !RUN_NUMBER.test(bytes)) return undefined;
  if (!WAVE_FORMATS.includes(format) || !WAVE_STATUSES.includes(status)) return undefined;
  const ready = { run: Number(run), format: format as WaveFormat, bytes: Number(bytes), status: status as RunWaveStatus };
  if (fields.length > 6) return undefined;
  const endFs = END_FS.test(end) ? Number(end) : undefined;
  const withEnd = endFs !== undefined && Number.isFinite(endFs) ? { ...ready, endFs } : ready;
  if (limitText === undefined) return withEnd;
  const limit = byteCount(limitText);
  if (limit === undefined || (end !== '-' && !END_FS.test(end))) return undefined;
  return { ...withEnd, limit };
}

/** A busy message, split into its text and the download link it ends in, if any. */
export interface BusyNotice {
  readonly text: string;
  readonly url?: string;
}

const TRAILING_URL = /:?\s*(https:\/\/\S+)$/;

/** The text of an `ERROR busy` frame, with the URL it ends in taken out to show as a link. */
export function busyNotice(text: string): BusyNotice {
  const found = TRAILING_URL.exec(text);
  if (found === null || found[1] === undefined) return { text };
  return { text: `${text.slice(0, found.index)}.`, url: found[1] };
}

/**
 * The backend's URL, on the page's own host — never a hardcoded `localhost`
 * (§ 6.4). With a `port` (dev: Vite on 5173, backend on 9010) it targets that
 * port; without one it is the page's own origin, for a reverse proxy that
 * forwards `/hdlsim` (Docker, Render). `wss:` on an `https:` page, since
 * browsers block a plain `ws:` socket from one.
 */
export function hdlBackendUrl(port?: number): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const host = port ? `${window.location.hostname}:${port}` : window.location.host;
  return `${scheme}://${host}/hdlsim`;
}

/**
 * An HTTP route on the same backend, e.g. its GitHub sign-in routes
 * (server/src/githubAuth.ts). Like hdlBackendUrl: without a `port`, the page's
 * own origin, where the reverse proxy forwards the route.
 */
export function hdlBackendHttpUrl(port: number | undefined, path: string): string {
  const host = port ? `${window.location.hostname}:${port}` : window.location.host;
  return `${window.location.protocol}//${host}${path}`;
}

/**
 * The files one run sends: those in the folder of the top file (`sourceFolderFor`:
 * `verilog/` for a Verilog top, `vhdl/` otherwise). A `work/` testbench run from the
 * TB pane is the top itself, so it goes too — every other `work/` file stays out
 * (docs/impl_split_screen.md D21). Shared by `HdlClient.run` and the diagnostics
 * snapshot, so the snapshot is exactly what was uploaded. The memory files go with every
 * run: a design reads them by name.
 */
export function filesForRun(files: readonly VhdlFile[], topFileName?: string): VhdlFile[] {
  const top = files.find((f) => f.name === topFileName);
  const folder = sourceFolderFor(top);
  return files.filter((f) => f.folder === folder || f.folder === 'memory' || (f === top && f.folder === 'work'));
}

/** `RUN`'s head line: `RUN <top> [@<unit>]` (D20); keep in step with server/src/protocol.ts. */
export function runHeader(topFileName?: string, runTarget?: string | null): string {
  if (!topFileName) return 'RUN';
  return runTarget ? `RUN ${topFileName} @${runTarget}` : `RUN ${topFileName}`;
}

export class HdlClient {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private readonly handlers: HdlClientHandlers;
  // Whether the current socket has ever received READY. A close before
  // that happens means the backend was never actually reached — a plain
  // `onClosed()` there is indistinguishable from a normal Stop, and the
  // Workbench console would show nothing at all (found by actually
  // stopping the backend and clicking Start, not by reading this code:
  // the failure is a same-tick connection refusal, not a slow timeout —
  // near-instant on localhost, and silent without this).
  private everReady = false;
  // Binary frames are only valid between WAVE-BEGIN and WAVE-END (waveform spec § 7.4).
  private waveTransfer = false;
  // False once this connection's backend has said it does not know BOARD (an older backend).
  private backendKnowsBoard = true;
  // The protocol the backend named in WELCOME; undefined until it has answered HELLO.
  private backendVersion: number | undefined;
  // What waits for WELCOME: a run's frames depend on the backend's version (§ 6.3).
  private afterWelcome: Array<() => void> = [];
  // Whether the last run offered a waveform (WAVE-READY). It lives in this socket's session on
  // the server, so the socket stays open after the run for the viewer and Download to fetch it.
  private waveOffered = false;
  // The waveform run numbers the handlers see: unique in the page, though sessions repeat theirs.
  private readonly waveRuns = new WaveRunNumbers();
  // The synthesis check whose answer this socket waits for, and its timer once compilation is over.
  private synthAwaited: { readonly id: number; readonly timer?: ReturnType<typeof setTimeout> } | null = null;
  // The run stopped on an error and its values are on their way (VALUES-PENDING): the timer that gives up on them.
  private valuesAwaited: ReturnType<typeof setTimeout> | null = null;
  // The run ended while its check or its values were still out: the socket closes once both are in.
  private closeWhenAnswered = false;

  constructor(url: string, handlers: HdlClientHandlers) {
    this.url = url;
    this.handlers = handlers;
  }

  private ensureSocket(): WebSocket {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return this.ws;
    }
    this.everReady = false;
    this.backendKnowsBoard = true;
    this.backendVersion = undefined;
    this.afterWelcome = [];
    this.waveTransfer = false;
    this.waveRuns.newSession();
    const ws = new WebSocket(this.url);
    // Waveform content arrives as binary frames; an ArrayBuffer goes straight to the worker.
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      ws.send(`HELLO ${PROTOCOL_VERSION}`);
    };
    ws.onmessage = (event) => {
      if (typeof event.data === 'string') this.handleFrame(event.data);
      else this.handleBinary(event.data);
    };
    ws.onclose = () => {
      if (!this.everReady) {
        this.handlers.onError('internal', `Could not reach the simulation backend at ${this.url}.`);
      }
      this.handlers.onClosed();
      this.stopAwaitingSynth();
    };
    ws.onerror = () => {
      // onclose fires right after in every browser; nothing extra to do here.
    };
    this.ws = ws;
    return ws;
  }

  private handleFrame(text: string): void {
    const nl = text.indexOf('\n');
    const head = nl === -1 ? text : text.slice(0, nl);
    const body = nl === -1 ? '' : text.slice(nl + 1);
    const sp = head.indexOf(' ');
    const verb = sp === -1 ? head : head.slice(0, sp);
    const inline = sp === -1 ? '' : head.slice(sp + 1);

    switch (verb) {
      case 'WELCOME':
        this.welcome(inline);
        break;
      case 'READY':
        this.everReady = true;
        this.startSynthTimer();
        this.handlers.onReady();
        break;
      case 'STATE':
        this.handlers.onState(inline);
        break;
      case 'LOG':
        this.handlers.onLog(body);
        break;
      case 'ERROR':
        this.handleError(inline, body);
        break;
      case 'DONE':
        this.handlers.onDone(inline);
        this.runEnded();
        break;
      case 'SYNTH-RESULT':
        this.handleSynthResult(inline, body);
        break;
      case 'WAVE-READY':
      case 'WAVE-BEGIN':
      case 'WAVE-END':
      case 'WAVE-NONE':
        this.handleWaveFrame(verb, inline);
        break;
      case 'UART-PINS':
      case 'UART-SENT':
      case 'UART-REFUSED':
      case 'UART-RECV':
        this.handleUartFrame(verb, inline);
        break;
      case 'SPI-PINS':
      case 'SPI-DATA':
      case 'SPI-STATE':
        this.handleSpiFrame(verb, inline);
        break;
      case 'VALUES-PENDING':
        this.awaitValues();
        break;
      case 'VALUES':
        this.handleValues(body);
        break;
      case 'VALUES-NONE':
        this.valuesAnswered();
        break;
      case 'PONG':
        break;
      default:
        // Unknown verb: ignore, per § 6.2 — never disconnect on this.
        break;
    }
  }

  /**
   * `ERROR`: the old backend's answer to BOARD is noted, and a refused request is only
   * reported. A `protocol` one leaves the run going on the server (a bad STIM, a verb an
   * older backend does not know), so only the stages that end a run end it here.
   */
  private handleError(stage: string, text: string): void {
    if (this.isOldBackendAnswer(stage, text)) {
      this.noteOldBackend();
      return;
    }
    if (this.isRefusal(stage)) {
      this.handlers.onRefused(text);
      return;
    }
    this.handlers.onError(stage, text);
    if (stage === BUSY_STAGE) this.letGoOfSocket();
    else if (RUN_ENDING_STAGES.includes(stage)) this.runEnded();
  }

  /**
   * The run ended (`DONE`, or an `ERROR`), and the Workbench shows it stopped. The socket
   * is closed, so its place on the server is free for another student while this one
   * reads the console or edits; the next Start opens a fresh one. A run that offered a
   * waveform keeps it open, as the waveform goes with its session on the server.
   */
  private runEnded(): void {
    this.startSynthTimer();
    if (this.waveOffered) return;
    // Its session on the server runs the check and the replay; closing now would kill them unanswered.
    if (this.awaitsAnswer()) this.closeWhenAnswered = true;
    else this.detachSocket()?.close();
  }

  private awaitsAnswer(): boolean {
    return this.synthAwaited !== null || this.valuesAwaited !== null;
  }

  /** A check or the values answered (or given up on): a finished run's socket closes once nothing more is awaited. */
  private answered(): void {
    if (!this.closeWhenAnswered || this.awaitsAnswer()) return;
    this.closeWhenAnswered = false;
    this.detachSocket()?.close();
  }

  /** `VALUES-PENDING`: the run that is stopping is replayed on the server for its values. */
  private awaitValues(): void {
    this.forgetValuesWait();
    this.valuesAwaited = setTimeout(() => this.valuesAnswered(), VALUES_ANSWER_WAIT_MS);
  }

  /** `VALUES`: handed on when awaited, then the socket of the finished run may close. */
  private handleValues(body: string): void {
    const values = parseStoppedValues(body);
    if (values === undefined) console.warn('HdlClient: dropped a malformed VALUES frame');
    else if (this.valuesAwaited !== null) this.handlers.onValues?.(values);
    this.valuesAnswered();
  }

  private valuesAnswered(): void {
    this.forgetValuesWait();
    this.answered();
  }

  /** Stops waiting for the values without a word: a newer run, or the socket is gone. */
  private forgetValuesWait(): void {
    if (this.valuesAwaited !== null) clearTimeout(this.valuesAwaited);
    this.valuesAwaited = null;
  }

  /** A `SYNTH-RESULT`: handed on, and the socket of a finished run closes once its own check is answered. */
  private handleSynthResult(inline: string, body: string): void {
    const result = parseSynthResult(inline, body);
    if (result === undefined) {
      console.warn(`HdlClient: dropped a malformed SYNTH-RESULT: ${JSON.stringify(inline)}`);
      return;
    }
    this.handlers.onSynthResult?.(result);
    if (this.synthAwaited?.id === result.id) this.synthAnswered();
  }

  /**
   * Starts the clock on the awaited check, once: at READY or at the run's end, whichever
   * comes first, so the compile time does not count. After SYNTH_ANSWER_WAIT_MS it has no answer.
   */
  private startSynthTimer(): void {
    if (!this.synthAwaited || this.synthAwaited.timer !== undefined) return;
    const { id } = this.synthAwaited;
    const timer = setTimeout(() => {
      this.synthAnswered();
      this.handlers.onSynthResult?.({ id, outcome: { kind: 'no-answer' }, text: '' });
    }, SYNTH_ANSWER_WAIT_MS);
    this.synthAwaited = { id, timer };
  }

  /** The awaited check is answered (or given up on): a finished run's socket may close now. */
  private synthAnswered(): void {
    if (this.synthAwaited !== null) clearTimeout(this.synthAwaited.timer);
    this.synthAwaited = null;
    this.answered();
  }

  /** The socket is gone: its check can no longer be answered, nor its values come. */
  private stopAwaitingSynth(): void {
    const id = this.synthAwaited?.id;
    this.forgetSynthWait();
    this.forgetValuesWait();
    if (id !== undefined) this.handlers.onSynthResult?.({ id, outcome: { kind: 'no-answer' }, text: '' });
  }

  /**
   * Stops waiting without a word: a newer RUN cancels the last run's check on the server,
   * which never answers it, and the page has moved on from it too.
   */
  private forgetSynthWait(): void {
    if (this.synthAwaited !== null) clearTimeout(this.synthAwaited.timer);
    this.synthAwaited = null;
    this.closeWhenAnswered = false;
  }

  /** Sends the run's SYNTH-CHECK when this backend takes one; an older backend's run goes unchecked, and says so. */
  private sendSynthCheck(ws: WebSocket, request: SynthCheckRequest): void {
    if (!this.backendSpeaks(SYNTH_PROTOCOL)) {
      this.handlers.onSynthResult?.({ id: request.id, outcome: { kind: 'unsupported' }, text: '' });
      return;
    }
    ws.send(`SYNTH-CHECK ${request.id}\n${JSON.stringify({ top: request.top, files: request.files })}`);
    this.synthAwaited = { id: request.id };
  }

  /**
   * The server is full and closes this socket (`ERROR busy`). Let go of it now rather
   * than wait for the close: a proxy can hold that back (Render's did), and until then
   * every Start would go to the dead socket. The next Start opens a fresh one.
   */
  private letGoOfSocket(): void {
    const ws = this.detachSocket();
    if (ws === null) return;
    ws.close();
    this.handlers.onClosed();
    this.stopAwaitingSynth();
  }

  /** Forgets the socket: nothing it still sends, nor its close, reaches the handlers. */
  private detachSocket(): WebSocket | null {
    const ws = this.ws;
    if (ws === null) return null;
    ws.onclose = null;
    ws.onmessage = null;
    this.ws = null;
    return ws;
  }

  private welcome(version: string): void {
    this.backendVersion = Number.parseInt(version, 10) || OLDEST_PROTOCOL;
    const waiting = this.afterWelcome;
    this.afterWelcome = [];
    for (const action of waiting) action();
  }

  private whenWelcomed(action: () => void): void {
    if (this.backendVersion === undefined) this.afterWelcome.push(action);
    else action();
  }

  /**
   * The BOARD frame this backend understands: the JSON frame from protocol 3, the 1.6
   * frame before it, which only a board of the Default shape at 50 MHz fits — undefined for any
   * other board (§ 6.3).
   */
  private boardFrameFor(board: BoardPorts): string | undefined {
    if (this.backendSpeaks(SHAPED_BOARD_PROTOCOL)) return encodeBoardFrame(board);
    return fitsV1BoardFrame(board) ? encodeV1BoardFrame(board) : undefined;
  }

  /** `ERROR protocol` about the BOARD verb: the backend predates it, and the RUN that follows still runs. */
  private isOldBackendAnswer(stage: string, text: string): boolean {
    return stage === PROTOCOL_STAGE && text.includes(UNKNOWN_BOARD_VERB);
  }

  /** `ERROR protocol` from a backend that ends a refused RUN with `DONE refused` (REFUSAL_PROTOCOL). */
  private isRefusal(stage: string): boolean {
    return stage === PROTOCOL_STAGE && this.backendSpeaks(REFUSAL_PROTOCOL);
  }

  /** The backend named `version` or a later one in WELCOME; one that has not answered yet counts as the oldest. */
  private backendSpeaks(version: number): boolean {
    return (this.backendVersion ?? OLDEST_PROTOCOL) >= version;
  }

  private noteOldBackend(): void {
    if (!this.backendKnowsBoard) return;
    this.backendKnowsBoard = false;
    this.handlers.onOldBackend?.();
  }

  private handleBinary(data: unknown): void {
    if (!(data instanceof ArrayBuffer) || !this.waveTransfer) {
      console.warn('HdlClient: dropped a binary frame outside a waveform transfer');
      return;
    }
    this.handlers.wave?.onChunk(data);
  }

  private handleWaveFrame(verb: string, inline: string): void {
    const wave = this.handlers.wave;
    if (verb === 'WAVE-READY') {
      const ready = parseWaveReady(inline);
      if (ready === undefined) {
        console.warn(`HdlClient: dropped a malformed WAVE-READY: ${JSON.stringify(inline)}`);
        return;
      }
      this.waveOffered = true;
      wave?.onReady({ ...ready, run: this.waveRuns.offered(ready.run) });
      return;
    }
    const [runText = '', bytesText = '0'] = inline.split(' ');
    // Only ever an answer to WAVE-GET, which asks for a run this session offered.
    const run = RUN_NUMBER.test(runText) ? this.waveRuns.pageRun(Number(runText)) : undefined;
    if (run === undefined) return;
    this.waveTransfer = verb === 'WAVE-BEGIN';
    if (verb === 'WAVE-BEGIN') wave?.onBegin(run, Number(bytesText));
    else if (verb === 'WAVE-END') wave?.onEnd(run);
    else wave?.onNone(run);
  }

  /** The terminal's frames; a malformed one is dropped, as a malformed waveform frame is. */
  private handleUartFrame(verb: string, inline: string): void {
    const uart = this.handlers.uart;
    if (uart === undefined) return;
    if (verb === 'UART-RECV') {
      const items = decodeUartItems(inline);
      const preview = JSON.stringify(inline.slice(0, MALFORMED_PREVIEW_CHARS));
      if (items === undefined) console.warn(`HdlClient: dropped a malformed UART-RECV: ${preview}`);
      else uart.onReceived(items);
      return;
    }
    if (verb === 'UART-PINS') {
      const pins = parseUartPins(inline);
      if (pins !== undefined) uart.onPins(pins);
      return;
    }
    const [idText = '', second = '', ...rest] = inline.split(' ');
    if (!RUN_NUMBER.test(idText) || rest.length > 0) return;
    if (verb === 'UART-SENT' && RUN_NUMBER.test(second)) uart.onSent(Number(idText), Number(second));
    else if (verb === 'UART-REFUSED' && UART_REFUSALS.includes(second)) uart.onRefused(Number(idText), second as UartRefusal);
  }

  /** The SPI memory's frames; a malformed one is dropped. */
  private handleSpiFrame(verb: 'SPI-PINS' | 'SPI-DATA' | 'SPI-STATE', inline: string): void {
    const spi = this.handlers.spi;
    if (spi === undefined) return;
    const pins = verb === 'SPI-PINS' ? parseSpiPins(inline) : undefined;
    const bytes = verb === 'SPI-DATA' ? parseSpiBytes(inline) : undefined;
    const state = verb === 'SPI-STATE' ? parseSpiState(inline) : undefined;
    if (pins !== undefined) spi.onPins(pins);
    else if (bytes !== undefined) spi.onBytes(bytes);
    else if (state !== undefined) spi.onState(state);
    else console.warn(`HdlClient: dropped a malformed ${verb}: ${JSON.stringify(inline.slice(0, MALFORMED_PREVIEW_CHARS))}`);
  }

  /** Sends the run's SPI memory (`SPI`), or tells the page this backend has none. */
  private sendSpiSettings(ws: WebSocket, spi: SpiRunSettings): void {
    if (this.backendSpeaks(SPI_PROTOCOL)) ws.send(spiFrame(spi));
    else if (spi.enabled) this.handlers.spi?.onUnsupported();
  }

  /** Sends the run's terminal settings (`UART`), or tells the page this backend has no terminal. */
  private sendUartSettings(ws: WebSocket, uart: UartRunSettings): void {
    if (this.backendSpeaks(UART_PROTOCOL)) ws.send(uartFrame(uart));
    else if (uart.enabled) this.handlers.uart?.onUnsupported();
  }

  /** The OPTIONS frame for this backend: undefined for one that predates it. */
  private optionsFrameFor(compilerOptions: CompilerOptions | undefined): string | undefined {
    if (!this.backendSpeaks(OPTIONS_PROTOCOL)) return undefined;
    return `OPTIONS\n${JSON.stringify(compilerOptions ?? {})}`;
  }

  /**
   * Sends the files of one design folder — the folder of the top file
   * (`sourceFolderFor`: `verilog/` for a Verilog top, `vhdl/` otherwise) —
   * as the `@@FILE ...@@`-framed body (§ 6.3). The backend picks its
   * simulator from the top file's extension. `topFileName`, when given
   * (the file currently marked as top in the Files panel), is sent as
   * `RUN`'s inline arg so the backend elaborates that file's design
   * rather than guessing from board-port matches — see `portDetect.ts`'s
   * `findTopEntity`. `settings` go in the WAVE, BOARD, OPTIONS and SYNTH-CHECK frames just before the RUN.
   */
  run(files: VhdlFile[], topFileName: string | undefined, runTarget: string | null, settings: RunSettings): void {
    const { recordWave, waveLimitBytes, board, compilerOptions, synthCheck, uart, spi } = settings;
    // The last run's waveform goes when this run starts (W10), on the server too.
    this.waveOffered = false;
    // This run uses the socket, and the last run's check and values will never be answered.
    this.forgetSynthWait();
    this.forgetValuesWait();
    const ws = this.ensureSocket();
    const sourceFiles = filesForRun(files, topFileName);
    const body = sourceFiles.map((f) => `@@FILE ${f.name}@@\n${isMemoryFile(f) ? memoryTextForRun(f.content) : f.content}`).join('\n');
    const head = runHeader(topFileName, runTarget);
    const send = () => {
      const boardFrame = this.boardFrameFor(board);
      if (boardFrame === undefined) {
        this.handlers.onError(PROTOCOL_STAGE, BOARD_TEXT.oldBackendShape);
        this.runEnded();
        return;
      }
      // WAVE goes right before the RUN it is for (docs/waveform_viewer_spec.md § 7.1).
      ws.send(`WAVE ${recordWave ? 'on' : 'off'}`);
      // WAVE-LIMIT beside it, only from the desktop and only to a backend that takes it (docs/impl_wave_limit_slider.md).
      if (waveLimitBytes !== undefined && this.backendSpeaks(WAVE_LIMIT_PROTOCOL)) ws.send(`WAVE-LIMIT ${waveLimitBytes}`);
      // BOARD too: settings for the next run, sent before every RUN, so a reconnect needs no state.
      if (this.backendKnowsBoard) ws.send(boardFrame);
      // OPTIONS too, always: a project without options must not keep the last project's.
      const optionsFrame = this.optionsFrameFor(compilerOptions);
      if (optionsFrame !== undefined) ws.send(optionsFrame);
      // UART too, always when known: a run with the terminal off must not keep the last run's (§ 6.1).
      if (uart !== undefined) this.sendUartSettings(ws, uart);
      if (spi !== undefined) this.sendSpiSettings(ws, spi);
      // SYNTH-CHECK last: it holds for the RUN right after it (docs/impl_sim_only_warnings.md § 7).
      if (synthCheck !== undefined) this.sendSynthCheck(ws, synthCheck);
      ws.send(`${head}\n${body}`);
    };
    // Still connecting: `onopen` (ensureSocket) sends HELLO first; the run waits for WELCOME.
    if (ws.readyState === WebSocket.OPEN) this.whenWelcomed(send);
    else ws.addEventListener('open', () => this.whenWelcomed(send), { once: true });
  }

  /** Sends a `STIM` payload, as `encodeStim` writes it for the active board. */
  stim(bits: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`STIM ${bits}`);
  }

  /**
   * Sends timed steps — a bouncing button — as one `STIM`, so the backend has them all
   * before the first is applied. A backend older than protocol 4 gets the last state alone.
   */
  stimSteps(steps: readonly TimedStim[]): void {
    const last = steps[steps.length - 1];
    if (last === undefined) return;
    if (!this.backendSpeaks(TIMED_STIM_PROTOCOL)) {
      this.stim(last.bits);
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(`STIM ${steps.map(stimStepText).join(' ')}`);
  }

  /**
   * Sends bytes to the design's Rx pin during run `run` (`UART-SEND`); false when there is no
   * open socket to a backend that knows the verb, and nothing was sent.
   */
  uartSend(run: number, id: number, bytes: readonly number[]): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.backendSpeaks(UART_PROTOCOL)) return false;
    const hex = bytes.map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join('');
    this.ws.send(`UART-SEND ${run} ${id} ${hex}`);
    return true;
  }

  /**
   * Asks for the waveform of `run` (`WAVE-GET`); it arrives through `handlers.wave`.
   * A run whose session is gone — the socket closed, or another one opened since — has
   * gone with it (`onNone`).
   */
  waveGet(run: number): void {
    const serverRun = this.waveRuns.serverRun(run);
    const open = this.ws !== null && this.ws.readyState === WebSocket.OPEN;
    if (open && serverRun !== undefined) this.ws?.send(`WAVE-GET ${serverRun}`);
    else this.handlers.wave?.onNone(run);
  }

  // RESET and STOP cancel the values on the server, which then never answers them (§ 4.6).
  reset(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send('RESET');
    this.valuesAnswered();
  }

  stop(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send('STOP');
    this.valuesAnswered();
  }

  close(): void {
    this.forgetSynthWait();
    this.forgetValuesWait();
    this.detachSocket()?.close();
  }
}
