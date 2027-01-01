// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The wire protocol between the HDLBoard frontend and this backend —
 * ../../docs/ghdl_implementation_plan.md § 6. Pure functions only: no socket,
 * no filesystem, no GHDL. That is what makes this module unit-testable in
 * isolation and is the one place the grammar is implemented on the
 * backend side (the frontend's hdlClient.ts implements the same grammar
 * independently — it is a separate npm package, in the browser, and
 * cannot import this file).
 *
 * Framing (§ 6.2): one command = one WebSocket text frame. The one exception is a
 * waveform's content, sent as binary frames between WAVE-BEGIN and WAVE-END
 * (docs/waveform_viewer_spec.md § 7.4); a binary frame anywhere else is a protocol error.
 *   frame     = head-line [ LF body ]
 *   head-line = verb [ SP inline-args ]
 *   body      = everything after the first LF, verbatim, never escaped
 */

import { decodeBoardBody, encodeBoardBody, type DecodedBoard } from './boardFrame.js';
import { decodeCompilerOptions, encodeCompilerOptions, type DecodedCompilerOptions } from './compilerOptions.js';
import { MAX_STATE_BITS, MAX_STIM_BITS, MAX_STIM_HOLD_NS, MAX_STIM_STEPS } from './engines/boardLimits.js';
import { decodeSpiBody, encodeSpiBody, SPI_ROLES, type DecodedSpi } from './spi/spiFrame.js';
import { MAX_SPI_DATA_ITEMS } from './spi/spiLimits.js';
import { decodeSpiByte, encodeSpiByte, parseStateNumbers, type SpiByte } from './spi/spiState.js';
import { decodeUartBody, encodeUartBody, type DecodedUart } from './uart/uartFrame.js';
import { decodeUartItem, encodeUartItem, type UartItem } from './uart/uartItems.js';
import { MAX_UART_RECV_ITEMS, MAX_UART_SEND_BYTES } from './uart/uartLimits.js';
import type { StoppedValues } from './values/valuesRun.js';

export interface VhdlFileInput {
  name: string;
  content: string;
}

/**
 * One input state of a `STIM`. `holdNs`: how long, in simulated time, it stays before
 * the next queued state is applied — a bouncing button's steps, timed exactly. Without
 * it the testbench's own minimum dwell applies, as it always has.
 */
export interface StimStep {
  readonly bits: string;
  readonly holdNs?: number;
}

// 'busy': the server is full — this connection was refused, or closed to make room for a
// new one (sessionLimit.ts). The server closes the socket right after it.
export type ErrorStage = 'analyze' | 'elaborate' | 'runtime' | 'protocol' | 'internal' | 'busy';
// 'completed': a batch-mode (portless-entity) run reached its own natural
// end on its own — distinct from 'stopped' (the user clicked Stop) so the
// frontend can tell "your design finished" from "you ended the session".
// 'refused': the RUN never started (an invalid BOARD or OPTIONS frame, a RUN without files
// or sent before HELLO); its `ERROR protocol`
// said why. An `ERROR protocol` alone never ends a run (protocol 7).
const DONE_REASONS = ['stopped', 'completed', 'max-cycles', 'closed', 'refused'] as const;
export type DoneReason = (typeof DONE_REASONS)[number];

/** The waveform formats (docs/waveform_viewer_spec.md W2): GHW for VHDL, VCD for Verilog. */
export type WaveFormat = 'ghw' | 'vcd';
const WAVE_FORMATS: readonly WaveFormat[] = ['ghw', 'vcd'];
/** How the run that wrote a waveform ended (§ 7.4). */
export type WaveStatus = 'complete' | 'stopped' | 'timeout' | 'size-limit';
const WAVE_STATUSES: readonly WaveStatus[] = ['complete', 'stopped', 'timeout', 'size-limit'];

/**
 * How a synthesis check ended (protocol 8, docs/impl_sim_only_warnings.md § 7): GHDL's
 * exit code, or why it gave none. The server says only what happened to the process;
 * what the messages mean is the page's to decide.
 * - `timeout`: stopped at HDL_SYNTH_TIMEOUT_MS. `crash`: died on a signal or a crash status.
 * - `unavailable`: GHDL could not be started, or has no synthesis, or the run is Verilog.
 * - `busy`: the server's checks were all taken (HDL_SYNTH_MAX_CONCURRENT).
 * - `skipped`: the run did not compile, or never started. `refused`: the request named a file the run did not send.
 */
export const SYNTH_STOPS = ['timeout', 'crash', 'unavailable', 'busy', 'skipped', 'refused'] as const;
export type SynthStop = (typeof SYNTH_STOPS)[number];
const isSynthStop = (word: string): word is SynthStop => (SYNTH_STOPS as readonly string[]).includes(word);
export type SynthOutcome = { readonly kind: 'exit'; readonly code: number } | { readonly kind: SynthStop };

/** What a `SYNTH-CHECK` asks for: the hardware top and the run's files it may read. */
export interface SynthCheckRequest {
  /** The page's own number for the check, echoed in its `SYNTH-RESULT`. */
  readonly id: number;
  readonly top: string;
  readonly files: readonly string[];
}

/** The most files one check may name: a project's, never more than a RUN can carry. */
export const MAX_SYNTH_FILES = 256;
/** A unit name a check may name: a plain VHDL identifier, never an option. */
const SYNTH_TOP = /^[A-Za-z][A-Za-z0-9_]{0,254}$/;
const MAX_SYNTH_FILE_NAME = 255;

/**
 * A pin of the RS232 terminal or the SPI memory at the start of a run
 * (docs/impl_rs232_terminal.md § 6.2): `on` is in the design, `absent` is not a port of it,
 * `unused` is a batch (testbench) run's.
 */
export const DEVICE_PIN_STATES = ['on', 'absent', 'unused'] as const;
export type DevicePinState = (typeof DEVICE_PIN_STATES)[number];
const isDevicePinState = (word: string): word is DevicePinState => (DEVICE_PIN_STATES as readonly string[]).includes(word);

/** Why a `UART-SEND` was not taken: no run with the rx pin, or the last send still going out. */
export const UART_REFUSALS = ['idle', 'busy'] as const;
export type UartRefusal = (typeof UART_REFUSALS)[number];
const isUartRefusal = (word: string): word is UartRefusal => (UART_REFUSALS as readonly string[]).includes(word);

/** A `WAVE-LIMIT` request: its bytes, or why it is invalid – decoded either way, so the session can clear the request. */
export type DecodedWaveLimit = { readonly ok: true; readonly bytes: number } | { readonly ok: false; readonly reason: string };

export type ClientFrame =
  | { verb: 'HELLO'; version: string }
  // `topFile`: the submitted file whose declared entity should be
  // elaborated as top, e.g. from a "set as top" click in the Files
  // panel. Optional — omitted, the backend falls back to matching board
  // ports across every submitted entity (§ 7.3's original heuristic).
  // `runTarget`: the unit of the top file to elaborate (`RUN <file> @<unit>`,
  // docs/impl_split_screen.md D20) — a testbench inside a file that also holds its
  // design. Omitted, the backend picks the unit as it always has.
  | { verb: 'RUN'; files: VhdlFileInput[]; topFile?: string; runTarget?: string }
  // The board's port names for the next runs (docs/board_io_config_spec.md § 8). Always
  // decoded to this verb, valid or not, so the session learns about an invalid board too.
  | { verb: 'BOARD'; board: DecodedBoard }
  // The project's compiler options for the next runs (compilerOptions.ts). Like BOARD,
  // decoded to this verb valid or not, so the next RUN can say what was wrong.
  | { verb: 'OPTIONS'; options: DecodedCompilerOptions }
  // One input state, or several timed ones applied in turn (a bouncing button).
  | { verb: 'STIM'; steps: readonly StimStep[] }
  // Whether the next batch run records a waveform (docs/waveform_viewer_spec.md § 7.1).
  | { verb: 'WAVE'; on: boolean }
  // The waveform limit the next batch runs ask for, in bytes (protocol 11, docs/impl_wave_limit_slider.md).
  | { verb: 'WAVE-LIMIT'; limit: DecodedWaveLimit }
  // Asks for the waveform of run `run`; answered with WAVE-BEGIN … WAVE-END, or WAVE-NONE (§ 7.4).
  | { verb: 'WAVE-GET'; run: number }
  // A synthesis check of the next RUN's hardware top (protocol 8); it holds for that RUN only.
  | ({ verb: 'SYNTH-CHECK' } & SynthCheckRequest)
  // The RS232 terminal of the next runs (protocol 9); decoded valid or not, like BOARD.
  | { verb: 'UART'; uart: DecodedUart }
  // Bytes for the design's rx pin, during run `run` (the number its UART-PINS named).
  | { verb: 'UART-SEND'; run: number; id: number; bytes: readonly number[] }
  // The SPI memory of the next runs, with its bytes (protocol 12); decoded valid or not, like BOARD.
  | { verb: 'SPI'; spi: DecodedSpi }
  | { verb: 'RESET' }
  | { verb: 'STOP' }
  | { verb: 'PING' };

export type ServerFrame =
  | { verb: 'WELCOME'; version: string }
  | { verb: 'READY' }
  | { verb: 'STATE'; bits: string }
  | { verb: 'LOG'; text: string }
  | { verb: 'ERROR'; stage: ErrorStage; text: string }
  | { verb: 'DONE'; reason: DoneReason }
  // A run wrote a waveform; sent before its DONE/ERROR (§ 7.4). `bytes`: its size on disk.
  // `endFs`: the latest simulated time the run's output named, when one did – a GHW file
  // stops at its last change (docs/impl_testbench_run_fixes.md § 3). A fifth field, so a
  // client that reads four ignores it. `limit`: the run's waveform limit in bytes, for a client
  // that said `HELLO 11` or later – a sixth field, the fifth then `-` when there is no end time.
  | { verb: 'WAVE-READY'; run: number; format: WaveFormat; bytes: number; status: WaveStatus; endFs?: number; limit?: number }
  // The waveform follows as gzip in binary frames; `bytes` is its uncompressed size, for progress.
  | { verb: 'WAVE-BEGIN'; run: number; bytes: number }
  | { verb: 'WAVE-END'; run: number }
  // That run's waveform is not available (a newer run replaced it, or it was never written).
  | { verb: 'WAVE-NONE'; run: number }
  // How check `id` ended, and what GHDL printed (protocol 8). One per SYNTH-CHECK of a RUN that compiled or was refused.
  | { verb: 'SYNTH-RESULT'; id: number; outcome: SynthOutcome; text: string }
  // The terminal's pins for run `run`, just before its READY (protocol 9).
  | { verb: 'UART-PINS'; run: number; rx: DevicePinState; tx: DevicePinState }
  // `count` bytes of send `id` are on the wire.
  | { verb: 'UART-SENT'; id: number; count: number }
  | { verb: 'UART-REFUSED'; id: number; reason: UartRefusal }
  // What the terminal received, oldest first.
  | { verb: 'UART-RECV'; items: readonly UartItem[] }
  // The SPI memory's pins for run `run`, just before its READY (protocol 12).
  | { verb: 'SPI-PINS'; run: number; cs: DevicePinState; sck: DevicePinState; mosi: DevicePinState; miso: DevicePinState }
  // Bytes the design changed, oldest first.
  | { verb: 'SPI-DATA'; items: readonly SpiByte[] }
  // The last command and the hints: 12 numbers (docs/impl_spi_memory.md § 5.2).
  | { verb: 'SPI-STATE'; numbers: readonly number[] }
  // Before a runtime ERROR: the run is replayed for its values; VALUES or VALUES-NONE follows (protocol 10).
  | { verb: 'VALUES-PENDING' }
  // The run's last values before its runtime error, JSON (docs/impl_values_at_error.md § 4.6).
  | { verb: 'VALUES'; values: StoppedValues }
  // No values after VALUES-PENDING; a LOG before it said why.
  | { verb: 'VALUES-NONE' }
  | { verb: 'PONG' };

export interface ProtocolError {
  message: string;
  /** The frame was a RUN: refusing it ends that run with `DONE refused`, so the page stops waiting. */
  run?: true;
}

/**
 * `STIM` and `STATE` lengths follow the board (docs/board_io_v2_spec.md § 6.2): the
 * grammar bounds them by the largest board, and the session checks the exact length
 * against the board of the run (`engines/boardShape.ts`).
 */
const STIM_STEP = new RegExp(`^(?<bits>[01]{1,${MAX_STIM_BITS}})(?:/(?<hold>[1-9][0-9]*))?$`);
const STATE_PAYLOAD = new RegExp(`^[01X]{1,${MAX_STATE_BITS}}$`);

const FILE_MARKER = /^@@FILE (.+)@@$/;

/** `UART-SEND <run> <id> <hex>`: two numbers, then 1 to MAX_UART_SEND_BYTES bytes as hex pairs. */
const UART_SEND = new RegExp(`^(\\d{1,15}) (\\d{1,15}) ((?:[0-9A-Fa-f]{2}){1,${MAX_UART_SEND_BYTES}})$`);
const HEX_PAIR = /[0-9A-Fa-f]{2}/g;
const HEX_RADIX = 16;

function decodeUartSend(inline: string): ClientFrame | ProtocolError {
  const match = UART_SEND.exec(inline);
  const [, run = '', id = '', hex = ''] = match ?? [];
  if (match === null || Number(run) === 0 || Number(id) === 0) {
    return { message: `UART-SEND requires a run number, a send number and 1 to ${MAX_UART_SEND_BYTES} bytes as hex digits, got: ${JSON.stringify(inline.slice(0, 80))}` };
  }
  const bytes = (hex.match(HEX_PAIR) ?? []).map((pair) => parseInt(pair, HEX_RADIX));
  return { verb: 'UART-SEND', run: Number(run), id: Number(id), bytes };
}

const encodeHexBytes = (bytes: readonly number[]): string => bytes.map((byte) => byte.toString(HEX_RADIX).toUpperCase().padStart(2, '0')).join('');

/**
 * `STIM`'s inline args: `<bits>`, or timed steps `<bits>/<holdNs> <bits>/<holdNs> … <bits>`
 * (protocol 4). Undefined when any step is malformed or there are too many.
 */
function parseStimSteps(inline: string): StimStep[] | undefined {
  const words = inline.split(' ');
  if (words.length > MAX_STIM_STEPS) return undefined;
  const steps = words.map((word): StimStep | undefined => {
    const groups = STIM_STEP.exec(word)?.groups;
    if (groups === undefined) return undefined;
    if (groups.hold === undefined) return { bits: groups.bits };
    const holdNs = Number(groups.hold);
    return holdNs <= MAX_STIM_HOLD_NS ? { bits: groups.bits, holdNs } : undefined;
  });
  return steps.every((step) => step !== undefined) ? steps : undefined;
}

function encodeStimStep({ bits, holdNs }: StimStep): string {
  return holdNs === undefined ? bits : `${bits}/${holdNs}`;
}

function isProtocolError(v: VhdlFileInput[] | ProtocolError): v is ProtocolError {
  return 'message' in v;
}

/**
 * Splits a `RUN` body into its files (§ 6.3). A marker line is
 * `@@FILE <name>@@`; everything up to the next marker (or the end of the
 * body) is that file's content, verbatim. Content is never trimmed or
 * re-escaped — this is deliberately dumb, per § 6.1's "no escaping ever".
 */
function splitRunBody(body: string): VhdlFileInput[] | ProtocolError {
  if (body.length === 0) return [];
  const lines = body.split('\n');
  const files: VhdlFileInput[] = [];
  let currentName: string | null = null;
  let currentLines: string[] = [];

  const flush = () => {
    if (currentName !== null) {
      files.push({ name: currentName, content: currentLines.join('\n') });
    }
  };

  for (const line of lines) {
    const m = FILE_MARKER.exec(line);
    if (m) {
      flush();
      currentName = m[1];
      currentLines = [];
    } else if (currentName !== null) {
      currentLines.push(line);
    } else if (line.trim() !== '') {
      return {
        message: `RUN body has content before the first @@FILE ...@@ marker: ${JSON.stringify(line)}`,
      };
    }
  }
  flush();
  return files;
}

/**
 * `RUN`'s inline args: the top file, optionally followed by ` @<unit>`. A file name may
 * contain spaces, so the target is a trailing ` @<identifier>` after an accepted
 * extension, which no file name can end in (D20).
 */
const RUN_TARGET = /^(.*\.(?:vhdl?|vh?))\s+@([A-Za-z_]\w*)$/i;

export function parseRunHeader(inline: string): { topFile?: string; runTarget?: string } {
  const found = RUN_TARGET.exec(inline);
  if (found) return { topFile: found[1], runTarget: found[2] };
  return { topFile: inline || undefined };
}

/**
 * `SYNTH-CHECK <id>` with a JSON body `{"top":"<unit>","files":["<name>",…]}`. Invalid,
 * it is a protocol error alone: the RUN after it runs, unchecked.
 */
function decodeSynthCheck(inline: string, body: string): ClientFrame | ProtocolError {
  const id = runNumber(inline);
  if (id === undefined) return { message: `SYNTH-CHECK requires a check number, got: ${JSON.stringify(inline)}` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { message: 'SYNTH-CHECK body is not JSON' };
  }
  const request = parsed as { top?: unknown; files?: unknown };
  if (typeof request !== 'object' || request === null || typeof request.top !== 'string' || !SYNTH_TOP.test(request.top)) {
    return { message: 'SYNTH-CHECK needs a unit name as "top"' };
  }
  const { files } = request;
  const isName = (name: unknown): name is string => typeof name === 'string' && name !== '' && name.length <= MAX_SYNTH_FILE_NAME;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_SYNTH_FILES || !files.every(isName)) {
    return { message: `SYNTH-CHECK needs 1 to ${MAX_SYNTH_FILES} file names as "files"` };
  }
  return { verb: 'SYNTH-CHECK', id, top: request.top, files: [...new Set(files)] };
}

function decodeSynthOutcome(text: string): SynthOutcome | undefined {
  const [kind = '', code, ...rest] = text.split(' ');
  if (kind === 'exit') {
    const exitCode = code === undefined || rest.length > 0 ? undefined : runNumber(code);
    return exitCode === undefined ? undefined : { kind: 'exit', code: exitCode };
  }
  return code === undefined && isSynthStop(kind) ? { kind } : undefined;
}

const encodeSynthOutcome = (outcome: SynthOutcome): string => (outcome.kind === 'exit' ? `exit ${outcome.code}` : outcome.kind);

function decodeSynthResult(inline: string, body: string): ServerFrame | ProtocolError {
  const space = inline.indexOf(' ');
  const id = runNumber(space === -1 ? inline : inline.slice(0, space));
  const outcome = space === -1 ? undefined : decodeSynthOutcome(inline.slice(space + 1));
  if (id === undefined || outcome === undefined) return { message: `SYNTH-RESULT has a bad check number or outcome: ${JSON.stringify(inline)}` };
  return { verb: 'SYNTH-RESULT', id, outcome, text: body };
}

/** A RUN frame, or why it is refused, marked as a RUN's refusal. */
function decodeRun(inline: string, body: string): ClientFrame | ProtocolError {
  const files = splitRunBody(body);
  if (isProtocolError(files)) return { ...files, run: true };
  if (files.length === 0) return { message: 'RUN body contains no @@FILE ...@@ sections', run: true };
  const { topFile, runTarget } = parseRunHeader(inline);
  return runTarget === undefined ? { verb: 'RUN', files, topFile } : { verb: 'RUN', files, topFile, runTarget };
}

export function decodeClientFrame(text: string): ClientFrame | ProtocolError {
  const nl = text.indexOf('\n');
  const head = nl === -1 ? text : text.slice(0, nl);
  const body = nl === -1 ? '' : text.slice(nl + 1);
  const sp = head.indexOf(' ');
  const verb = sp === -1 ? head : head.slice(0, sp);
  const inline = sp === -1 ? '' : head.slice(sp + 1);

  switch (verb) {
    case 'HELLO': {
      if (!inline) return { message: 'HELLO requires a protocol version' };
      return { verb: 'HELLO', version: inline };
    }
    case 'RUN':
      return decodeRun(inline, body);
    case 'BOARD': {
      const board: DecodedBoard = inline === '' ? decodeBoardBody(body) : { ok: false, reason: 'BOARD takes no inline arguments' };
      return { verb: 'BOARD', board };
    }
    case 'OPTIONS': {
      const options: DecodedCompilerOptions =
        inline === '' ? decodeCompilerOptions(body) : { ok: false, reason: 'OPTIONS takes no inline arguments' };
      return { verb: 'OPTIONS', options };
    }
    case 'STIM': {
      const steps = parseStimSteps(inline);
      if (steps === undefined) {
        return {
          message: `STIM requires 1 to ${MAX_STIM_STEPS} steps of 1 to ${MAX_STIM_BITS} bits ('0'/'1'), each optionally /<hold ns> up to ${MAX_STIM_HOLD_NS}, got: ${JSON.stringify(inline)}`,
        };
      }
      return { verb: 'STIM', steps };
    }
    case 'WAVE': {
      if (inline !== 'on' && inline !== 'off') return { message: `WAVE requires on or off, got: ${JSON.stringify(inline)}` };
      return { verb: 'WAVE', on: inline === 'on' };
    }
    case 'WAVE-LIMIT':
      return { verb: 'WAVE-LIMIT', limit: decodeWaveLimit(inline, body) };
    case 'WAVE-GET': {
      const run = runNumber(inline);
      return run === undefined ? { message: `WAVE-GET requires a run number, got: ${JSON.stringify(inline)}` } : { verb: 'WAVE-GET', run };
    }
    case 'SYNTH-CHECK':
      return decodeSynthCheck(inline, body);
    case 'UART': {
      const uart: DecodedUart = inline === '' ? decodeUartBody(body) : { ok: false, reason: 'UART takes no inline arguments' };
      return { verb: 'UART', uart };
    }
    case 'UART-SEND':
      return decodeUartSend(inline);
    case 'SPI': {
      const spi: DecodedSpi = inline === '' ? decodeSpiBody(body) : { ok: false, reason: 'SPI takes no inline arguments' };
      return { verb: 'SPI', spi };
    }
    case 'RESET':
      return { verb: 'RESET' };
    case 'STOP':
      return { verb: 'STOP' };
    case 'PING':
      return { verb: 'PING' };
    default:
      return { message: `Unknown verb: ${JSON.stringify(verb)}` };
  }
}

const RUN_NUMBER = /^\d{1,15}$/;

/** Whole bytes in plain digits; a safe integer is at most 16 digits. */
const BYTE_COUNT = /^\d{1,16}$/;

/** A size in bytes: plain digits, a safe integer – 0 included. */
function byteCount(text: string): number | undefined {
  if (!BYTE_COUNT.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** `WAVE-LIMIT <bytes>`: a positive number of bytes, and no body. */
function decodeWaveLimit(inline: string, body: string): DecodedWaveLimit {
  const bytes = byteCount(inline);
  if (bytes === undefined || bytes === 0 || body !== '') {
    return { ok: false, reason: `WAVE-LIMIT requires a positive whole number of bytes, got: ${JSON.stringify(inline)}` };
  }
  return { ok: true, bytes };
}

function runNumber(text: string): number | undefined {
  return RUN_NUMBER.test(text) ? Number(text) : undefined;
}

/** `endFs`: whole femtoseconds, which may pass 2^53 (read as a Number, exact enough to draw). */
const END_FS = /^\d{1,30}$/;

/** A whole number in plain digits, never `1e+21`. */
const wholeDigits = (n: number): string => BigInt(Math.round(n)).toString();

function decodeWaveReady(inline: string): ServerFrame | ProtocolError {
  const fields = inline.split(' ');
  const [runText = '', format = '', bytesText = '', status = '', endText, limitText] = fields;
  const run = runNumber(runText);
  const bytes = runNumber(bytesText);
  if (run === undefined || bytes === undefined) return { message: `WAVE-READY has a bad run or size: ${JSON.stringify(inline)}` };
  if (!WAVE_FORMATS.includes(format as WaveFormat)) return { message: `WAVE-READY has an unknown format: ${JSON.stringify(format)}` };
  if (!WAVE_STATUSES.includes(status as WaveStatus)) return { message: `WAVE-READY has an unknown status: ${JSON.stringify(status)}` };
  if (fields.length > 6) return { message: `WAVE-READY has too many fields: ${JSON.stringify(inline)}` };
  // With a limit after it, the end time may be `-`: none.
  const noEnd = endText === undefined || (limitText !== undefined && endText === '-');
  if (!noEnd && !END_FS.test(endText)) return { message: `WAVE-READY has a bad end time: ${JSON.stringify(inline)}` };
  const limit = limitText === undefined ? undefined : byteCount(limitText);
  if (limitText !== undefined && limit === undefined) return { message: `WAVE-READY has a bad limit: ${JSON.stringify(inline)}` };
  const frame = { verb: 'WAVE-READY', run, format: format as WaveFormat, bytes, status: status as WaveStatus } as const;
  return { ...frame, ...(noEnd ? {} : { endFs: Number(endText) }), ...(limit === undefined ? {} : { limit }) };
}

export function encodeClientFrame(frame: ClientFrame): string {
  switch (frame.verb) {
    case 'HELLO':
      return `HELLO ${frame.version}`;
    case 'RUN': {
      const body = frame.files
        .map((f) => `@@FILE ${f.name}@@\n${f.content}`)
        .join('\n');
      const target = frame.topFile && frame.runTarget ? ` @${frame.runTarget}` : '';
      const head = frame.topFile ? `RUN ${frame.topFile}${target}` : 'RUN';
      return `${head}\n${body}`;
    }
    case 'BOARD':
      // An invalid board is sent as raw text by the tests that need one; there is nothing to encode.
      if (!frame.board.ok) throw new Error(`An invalid board cannot be encoded: ${frame.board.reason}`);
      return `BOARD\n${encodeBoardBody(frame.board.board)}`;
    case 'OPTIONS':
      if (!frame.options.ok) throw new Error(`Invalid compiler options cannot be encoded: ${frame.options.reason}`);
      return `OPTIONS\n${encodeCompilerOptions(frame.options.options)}`;
    case 'STIM':
      return `STIM ${frame.steps.map(encodeStimStep).join(' ')}`;
    case 'WAVE':
      return `WAVE ${frame.on ? 'on' : 'off'}`;
    case 'WAVE-LIMIT':
      if (!frame.limit.ok) throw new Error(`An invalid waveform limit cannot be encoded: ${frame.limit.reason}`);
      return `WAVE-LIMIT ${frame.limit.bytes}`;
    case 'WAVE-GET':
      return `WAVE-GET ${frame.run}`;
    case 'SYNTH-CHECK':
      return `SYNTH-CHECK ${frame.id}\n${JSON.stringify({ top: frame.top, files: frame.files })}`;
    case 'UART':
      if (!frame.uart.ok) throw new Error(`Invalid terminal settings cannot be encoded: ${frame.uart.reason}`);
      return `UART\n${encodeUartBody(frame.uart.settings)}`;
    case 'SPI':
      if (!frame.spi.ok) throw new Error(`Invalid SPI memory settings cannot be encoded: ${frame.spi.reason}`);
      return `SPI\n${encodeSpiBody(frame.spi.settings)}`;
    case 'UART-SEND':
      return `UART-SEND ${frame.run} ${frame.id} ${encodeHexBytes(frame.bytes)}`;
    case 'RESET':
      return 'RESET';
    case 'STOP':
      return 'STOP';
    case 'PING':
      return 'PING';
  }
}

export function decodeServerFrame(text: string): ServerFrame | ProtocolError {
  const nl = text.indexOf('\n');
  const head = nl === -1 ? text : text.slice(0, nl);
  const body = nl === -1 ? '' : text.slice(nl + 1);
  const sp = head.indexOf(' ');
  const verb = sp === -1 ? head : head.slice(0, sp);
  const inline = sp === -1 ? '' : head.slice(sp + 1);

  switch (verb) {
    case 'WELCOME':
      if (!inline) return { message: 'WELCOME requires a protocol version' };
      return { verb: 'WELCOME', version: inline };
    case 'READY':
      return { verb: 'READY' };
    case 'STATE':
      if (!STATE_PAYLOAD.test(inline)) {
        return {
          message: `STATE requires 1 to ${MAX_STATE_BITS} bits ('0'/'1'/'X'), got: ${JSON.stringify(inline)}`,
        };
      }
      return { verb: 'STATE', bits: inline };
    case 'LOG':
      return { verb: 'LOG', text: body };
    case 'ERROR': {
      const stage = inline as ErrorStage;
      if (!['analyze', 'elaborate', 'runtime', 'protocol', 'internal', 'busy'].includes(stage)) {
        return { message: `ERROR has an unknown stage: ${JSON.stringify(inline)}` };
      }
      return { verb: 'ERROR', stage, text: body };
    }
    case 'DONE': {
      const reason = inline as DoneReason;
      if (!DONE_REASONS.includes(reason)) {
        return { message: `DONE has an unknown reason: ${JSON.stringify(inline)}` };
      }
      return { verb: 'DONE', reason };
    }
    case 'WAVE-READY':
      return decodeWaveReady(inline);
    case 'WAVE-BEGIN': {
      const [runText = '', bytesText = ''] = inline.split(' ');
      const run = runNumber(runText);
      const bytes = runNumber(bytesText);
      if (run === undefined || bytes === undefined) return { message: `WAVE-BEGIN has a bad run or size: ${JSON.stringify(inline)}` };
      return { verb: 'WAVE-BEGIN', run, bytes };
    }
    case 'WAVE-END':
    case 'WAVE-NONE': {
      const run = runNumber(inline);
      if (run === undefined) return { message: `${verb} requires a run number, got: ${JSON.stringify(inline)}` };
      return { verb, run };
    }
    case 'SYNTH-RESULT':
      return decodeSynthResult(inline, body);
    case 'UART-PINS':
      return decodeUartPins(inline);
    case 'UART-SENT': {
      const [id, count, ...rest] = inline.split(' ').map(runNumber);
      if (id === undefined || count === undefined || rest.length > 0) return { message: `UART-SENT has a bad send number or count: ${JSON.stringify(inline)}` };
      return { verb: 'UART-SENT', id, count };
    }
    case 'UART-REFUSED': {
      const [idText = '', reason = '', ...rest] = inline.split(' ');
      const id = runNumber(idText);
      if (id === undefined || !isUartRefusal(reason) || rest.length > 0) return { message: `UART-REFUSED has a bad send number or reason: ${JSON.stringify(inline)}` };
      return { verb: 'UART-REFUSED', id, reason };
    }
    case 'UART-RECV':
      return decodeUartRecv(inline);
    case 'SPI-PINS':
      return decodeSpiPins(inline);
    case 'SPI-DATA':
      return decodeSpiData(inline);
    case 'SPI-STATE': {
      const numbers = parseStateNumbers(inline);
      return numbers === undefined ? { message: `SPI-STATE has bad numbers: ${JSON.stringify(inline.slice(0, 80))}` } : { verb: 'SPI-STATE', numbers };
    }
    case 'VALUES':
      return decodeValues(body);
    case 'VALUES-PENDING':
    case 'VALUES-NONE':
      return { verb };
    case 'PONG':
      return { verb: 'PONG' };
    default:
      return { message: `Unknown verb: ${JSON.stringify(verb)}` };
  }
}

function decodeUartPins(inline: string): ServerFrame | ProtocolError {
  const [runText = '', rx = '', tx = '', ...rest] = inline.split(' ');
  const run = runNumber(runText);
  if (run === undefined || !isDevicePinState(rx) || !isDevicePinState(tx) || rest.length > 0) return { message: `UART-PINS has a bad run or pin state: ${JSON.stringify(inline)}` };
  return { verb: 'UART-PINS', run, rx, tx };
}

function decodeSpiPins(inline: string): ServerFrame | ProtocolError {
  const [runText = '', ...states] = inline.split(' ');
  const run = runNumber(runText);
  const [cs, sck, mosi, miso, ...rest] = states.filter(isDevicePinState);
  const known = cs !== undefined && sck !== undefined && mosi !== undefined && miso !== undefined;
  if (run === undefined || !known || rest.length > 0 || states.length > SPI_ROLES.length) return { message: `SPI-PINS has a bad run or pin state: ${JSON.stringify(inline)}` };
  return { verb: 'SPI-PINS', run, cs, sck, mosi, miso };
}

function decodeSpiData(inline: string): ServerFrame | ProtocolError {
  const words = inline.split(' ');
  const items = words.map(decodeSpiByte);
  if (words.length > MAX_SPI_DATA_ITEMS || !items.every((item): item is SpiByte => item !== undefined)) {
    return { message: `SPI-DATA has a bad byte or too many: ${JSON.stringify(inline.slice(0, 80))}` };
  }
  return { verb: 'SPI-DATA', items };
}

/** `VALUES`' JSON body; only its outline is checked, as the server wrote it (§ 4.6). */
function decodeValues(body: string): ServerFrame | ProtocolError {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { message: 'VALUES body is not JSON' };
  }
  const values = parsed as Partial<StoppedValues> | null;
  if (!Array.isArray(values?.signals) || !Array.isArray(values.scopes) || !Array.isArray(values.unrecorded)) {
    return { message: 'VALUES body lacks its signals, scopes or unrecorded names' };
  }
  return { verb: 'VALUES', values: values as StoppedValues };
}

function decodeUartRecv(inline: string): ServerFrame | ProtocolError {
  const words = inline.split(' ');
  const items = words.map(decodeUartItem);
  if (words.length > MAX_UART_RECV_ITEMS || !items.every((item): item is UartItem => item !== undefined)) {
    return { message: `UART-RECV has a bad item or too many: ${JSON.stringify(inline.slice(0, 80))}` };
  }
  return { verb: 'UART-RECV', items };
}

export function encodeServerFrame(frame: ServerFrame): string {
  switch (frame.verb) {
    case 'WELCOME':
      return `WELCOME ${frame.version}`;
    case 'READY':
      return 'READY';
    case 'STATE':
      return `STATE ${frame.bits}`;
    case 'LOG':
      return `LOG\n${frame.text}`;
    case 'ERROR':
      return `ERROR ${frame.stage}\n${frame.text}`;
    case 'DONE':
      return `DONE ${frame.reason}`;
    case 'WAVE-READY': {
      const head = `WAVE-READY ${frame.run} ${frame.format} ${frame.bytes} ${frame.status}`;
      const end = frame.endFs === undefined ? undefined : wholeDigits(frame.endFs);
      if (frame.limit === undefined) return end === undefined ? head : `${head} ${end}`;
      return `${head} ${end ?? '-'} ${wholeDigits(frame.limit)}`;
    }
    case 'WAVE-BEGIN':
      return `WAVE-BEGIN ${frame.run} ${frame.bytes}`;
    case 'WAVE-END':
      return `WAVE-END ${frame.run}`;
    case 'WAVE-NONE':
      return `WAVE-NONE ${frame.run}`;
    case 'SYNTH-RESULT':
      return `SYNTH-RESULT ${frame.id} ${encodeSynthOutcome(frame.outcome)}\n${frame.text}`;
    case 'UART-PINS':
      return `UART-PINS ${frame.run} ${frame.rx} ${frame.tx}`;
    case 'UART-SENT':
      return `UART-SENT ${frame.id} ${frame.count}`;
    case 'UART-REFUSED':
      return `UART-REFUSED ${frame.id} ${frame.reason}`;
    case 'UART-RECV':
      return `UART-RECV ${frame.items.map(encodeUartItem).join(' ')}`;
    case 'SPI-PINS':
      return `SPI-PINS ${frame.run} ${frame.cs} ${frame.sck} ${frame.mosi} ${frame.miso}`;
    case 'SPI-DATA':
      return `SPI-DATA ${frame.items.map(encodeSpiByte).join(' ')}`;
    case 'SPI-STATE':
      return `SPI-STATE ${frame.numbers.join(' ')}`;
    case 'VALUES':
      return `VALUES\n${JSON.stringify(frame.values)}`;
    case 'VALUES-PENDING':
    case 'VALUES-NONE':
      return frame.verb;
    case 'PONG':
      return 'PONG';
  }
}
