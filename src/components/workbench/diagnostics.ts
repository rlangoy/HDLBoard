// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Turns the text GHDL and Icarus Verilog print into structured diagnostics —
 * docs/editor_diagnostics_implementation_plan.md § 4.1–4.3. Pure: no React, no
 * DOM. A line is recognized by its shape alone, never by which tool ran.
 */

import { languageOfName } from './fileKinds';
import { isLibraryCheck } from './libraryMessages';

export type DiagnosticSeverity = 'error' | 'warning';

/** Bounds repeated continuation lines from simulator output. */
export const MAX_DIAGNOSTIC_DETAILS = 20;

/** One problem as the simulator reported it, before it is matched to a project file. */
export interface Diagnostic {
  /** The file name as printed, with a leading "./" removed. */
  readonly fileName: string;
  /** 1-based. */
  readonly line: number;
  /** 1-based; GHDL only. Unused by the first version of the UI but kept, as LSP does. */
  readonly column?: number;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** Related notes printed right after it: Icarus "declared here", GHDL "(found: 'end')". */
  readonly details: readonly string[];
  /** A design's runtime assertion/report, whose wording must not become compiler advice. */
  readonly fromReport?: boolean;
  /**
   * A warning about something that may well be intended — HDLBoard's own "not a board
   * port" — shown only as the gutter's `!` and its tooltip: no inline text, no tint,
   * not on the file's tab.
   */
  readonly quiet?: boolean;
  /**
   * A check GHDL placed in its own IEEE library (`std_logic_1164-body.vhdl:202`) whose
   * place in the design libraryCheck.ts can find.
   */
  readonly libraryCheck?: true;
  /** GHDL's path of the process that ran a failed library check: `/de1_soc/P0`. */
  readonly instance?: string;
  /**
   * Set when a library check is placed at its statement's first line, not at the
   * operator that failed (libraryCheck.ts): the advice then names no operator on it.
   */
  readonly atStatement?: true;
}

export type LineResult =
  | { readonly kind: 'diagnostic'; readonly diagnostic: Diagnostic }
  /** GHDL compile message that starts with "(" — § 4.3 rule 2. Only recognizer 1 returns this. */
  | { readonly kind: 'continuation'; readonly diagnostic: Diagnostic }
  | { readonly kind: 'note'; readonly message: string; readonly fileName?: string; readonly line?: number }
  /** A GHDL run error that names no place ("overflow detected"); its place is the next `callSite`. */
  | { readonly kind: 'unplaced'; readonly message: string }
  /** A frame of the backtrace GHDL prints under an unplaced error: "  from: process … at slice.vhd:14". */
  | { readonly kind: 'callSite'; readonly fileName: string; readonly line: number }
  /** The process a stopping run error happened in: "  instance: /de1_soc/P0". */
  | { readonly kind: 'instance'; readonly path: string }
  /** A failed library check that stopped the run: its place in the design is the next `instance`. */
  | { readonly kind: 'awaitsInstance'; readonly diagnostic: Diagnostic }
  | { readonly kind: 'declined' }
  | { readonly kind: 'none' };

type Groups = Readonly<Record<string, string>>;

interface Recognizer {
  readonly pattern: RegExp;
  /** Builds the result from the named groups of a match. */
  readonly interpret: (groups: Groups) => LineResult;
}

/** Icarus prints included headers as "./defs.vh" because the backend compiles with -I. */
const LEADING_CURRENT_DIR = './';

/**
 * Icarus reports a missing include one line after the `include (measured:
 * an include on line 3 is reported as line 4, also as the last line of a file).
 */
const INCLUDE_LINE_OFFSET = -1;

/**
 * Icarus reports a syntax error where it *noticed* it — the next token. On
 * DE1_SoC.v with the ";" of line 19 removed it says line 23 (the next code
 * after a blank line and two comments), and separately reports line 19 as
 * "Syntax error in left side of continuous assignment."
 */
export const ICARUS_SYNTAX_HINT =
  'Icarus noticed a problem here. If this line looks right, check how the previous line ends.';

const GHDL_LEVEL: Readonly<Record<string, DiagnosticSeverity | undefined>> = {
  error: 'error',
  fatal: 'error',
  warning: 'warning',
};

const GHDL_REPORT_LEVEL: Readonly<Record<string, DiagnosticSeverity | undefined>> = {
  error: 'error',
  failure: 'error',
  warning: 'warning',
};

const ICARUS_LEVEL: Readonly<Record<string, DiagnosticSeverity | undefined>> = {
  error: 'error',
  Error: 'error',
  sorry: 'error',
  warning: 'warning',
};

const VVP_LEVEL: Readonly<Record<string, DiagnosticSeverity | undefined>> = {
  ERROR: 'error',
  FATAL: 'error',
  WARNING: 'warning',
};

/** GHDL's last line after any run error: it adds nothing to the error above it. */
const GHDL_RUN_FAILED = 'simulation failed';
/** GHDL's line after a failed `assert … severity failure`, before its `instance:` line. */
const GHDL_ASSERTION_FAILED = 'assertion failed';

/** GHDL compile messages that continue the previous one: "(found: 'end')". */
function isGhdlContinuation(message: string): boolean {
  return message.startsWith('(');
}

/** Normalization of the printed file name: the only place that changes it (§ 4.4.1). */
export function normalizeFileName(printed: string): string {
  return printed.startsWith(LEADING_CURRENT_DIR) ? printed.slice(LEADING_CURRENT_DIR.length) : printed;
}

function build(
  groups: Groups,
  severity: DiagnosticSeverity,
  options: { readonly lineOffset?: number; readonly details?: readonly string[]; readonly fromReport?: boolean } = {},
): Diagnostic | undefined {
  const line = Number(groups.line) + (options.lineOffset ?? 0);
  if (!(line >= 1)) return undefined;
  const column = groups.column === undefined ? undefined : Number(groups.column);
  return {
    fileName: normalizeFileName(groups.file),
    line,
    ...(column === undefined ? {} : { column }),
    severity,
    message: groups.message.trimEnd(),
    details: options.details ?? [],
    ...(options.fromReport && { fromReport: true }),
  };
}

function diagnosticOrNone(diagnostic: Diagnostic | undefined): LineResult {
  return diagnostic ? { kind: 'diagnostic', diagnostic } : { kind: 'none' };
}

/** Maps a captured level through a severity table; a level missing from it is declined (e.g. `note`). */
function byLevel(
  levels: Readonly<Record<string, DiagnosticSeverity | undefined>>,
  groups: Groups,
  options?: Parameters<typeof build>[2],
): LineResult {
  const severity = levels[groups.level];
  return severity ? diagnosticOrNone(build(groups, severity, options)) : { kind: 'declined' };
}

const RECOGNIZERS: readonly Recognizer[] = [
  {
    // GHDL analysis/elaboration: "syntax.vhdl:13:15:error: ';' expected at end of signal assignment"
    pattern: /^(?<file>.+?):(?<line>\d+):(?<column>\d+):(?<level>error|warning|fatal|note):\s*(?<message>.*)$/,
    interpret: (groups) => {
      const result = byLevel(GHDL_LEVEL, groups);
      if (result.kind === 'diagnostic' && isGhdlContinuation(result.diagnostic.message)) {
        return { kind: 'continuation', diagnostic: result.diagnostic };
      }
      return result;
    },
  },
  {
    // GHDL run, report/assertion: "tb.vhdl:8:9:@0ms:(assertion error): values differ"
    pattern: /^(?<file>.+?):(?<line>\d+):(?<column>\d+):@[^:]*:\((?:assertion|report) (?<level>note|warning|error|failure)\):\s*(?<message>.*)$/,
    interpret: (groups) => {
      const result = byLevel(GHDL_REPORT_LEVEL, groups);
      if (result.kind !== 'diagnostic' || !isLibraryCheck(result.diagnostic.fileName, result.diagnostic.message)) return result;
      const diagnostic: Diagnostic = { ...result.diagnostic, libraryCheck: true };
      // A failure stops the run, and GHDL names the process on a later line.
      return groups.level === 'failure' ? { kind: 'awaitsInstance', diagnostic } : { kind: 'diagnostic', diagnostic };
    },
  },
  {
    // GHDL run, failed check: "ghdl:error: index (5) out of bounds (0 to 3) at bound.vhdl:9".
    // The file is everything from the first " at " to the last ":line": a name may hold
    // spaces, even " at " ("look at me.vhd"), but never ":" (server/src/engines/sourceNames.ts).
    pattern: /^(?:.*[\\/])?ghdl[^\\/:]*:error: (?<message>.+?) at (?<file>[^:]+):(?<line>\d+)$/,
    interpret: (groups) => diagnosticOrNone(build(groups, 'error')),
  },
  {
    // GHDL run, failed check with its place only in the backtrace below: "ghdl:error: overflow detected"
    pattern: /^(?:.*[\\/])?ghdl[^\\/:]*:error: (?<message>.+)$/,
    interpret: ({ message }) => (message === GHDL_RUN_FAILED ? { kind: 'declined' } : { kind: 'unplaced', message }),
  },
  {
    // Under a run error that stopped the run: "  instance: /de1_soc/P0"
    pattern: /^\s+instance: (?<path>\/\S+)$/,
    interpret: ({ path }) => ({ kind: 'instance', path }),
  },
  {
    // The innermost frame comes first: "  from: process work.slice_bounds(test).P0 at slice_bounds.vhd:14"
    // The file is delimited as in the failed check above: "… at my design.vhd:14".
    pattern: /^\s+from: .*? at (?<file>[^:]+):(?<line>\d+)$/,
    interpret: ({ file, line }) => ({ kind: 'callSite', fileName: normalizeFileName(file), line: Number(line) }),
  },
  {
    // vvp run: "ERROR: tb.v:6: values differ"
    pattern: /^(?<level>ERROR|WARNING|FATAL): (?<file>.+?):(?<line>\d+): (?<message>.*)$/,
    interpret: (groups) => byLevel(VVP_LEVEL, groups, { fromReport: true }),
  },
  {
    // Icarus note under an error: "regassign.v:3:      : LEDR is declared here as wire."
    // Must run before the Icarus recognizers below.
    pattern: /^(?<file>.+?):(?<line>\d+):\s+: (?<message>.*)$/,
    interpret: (groups) => ({
      kind: 'note', message: groups.message.trimEnd(),
      fileName: normalizeFileName(groups.file), line: Number(groups.line),
    }),
  },
  {
    // Icarus compile: "undeclared.v:5: error: Unable to bind wire/reg/memory `SWX' in `undeclared'"
    pattern: /^(?<file>.+?):(?<line>\d+): (?<level>error|Error|warning|sorry): (?<message>.*)$/,
    interpret: (groups) => byLevel(ICARUS_LEVEL, groups),
  },
  {
    // Icarus bare syntax error, no "error:" word: "syntax.v:6: syntax error"
    pattern: /^(?<file>.+?):(?<line>\d+): (?<message>syntax error)$/,
    interpret: (groups) => diagnosticOrNone(build(groups, 'error', { details: [ICARUS_SYNTAX_HINT] })),
  },
  {
    // Icarus, an undeclared name assigned in `always`, the one error it prints without "error:" —
    // "loop.v:8: register ``i'' unknown in demo."
    pattern: /^(?<file>.+?):(?<line>\d+): (?<message>register ``[^']+'' unknown in \S+)$/,
    interpret: (groups) => diagnosticOrNone(build(groups, 'error')),
  },
  {
    // Icarus missing include: "miss.v:2: Include file nope.vh not found"
    pattern: /^(?<file>.+?):(?<line>\d+): (?<message>Include file .+ not found)$/,
    interpret: (groups) => diagnosticOrNone(build(groups, 'error', { lineOffset: INCLUDE_LINE_OFFSET })),
  },
  {
    // HDLBoard's backend, why an existing header was "not found" (server/src/verilog/includeCycles.ts):
    // "b.vh exists, but Icarus could not open it. …"
    pattern: /^(?<message>.+? exists, but Icarus could not open it\. .*)$/,
    interpret: ({ message }) => ({ kind: 'note', message }),
  },
  {
    // HDLBoard's backend, a port the board does not connect (server/src/engines/extraPorts.ts):
    // "Warning: `Dummy` (DE1_SoC.vhdl, line 21) is not a board input, so the board holds it at 0."
    pattern: /^Warning: (?<message>`[^`]+` \((?<file>[^,()]+), line (?<line>\d+)\) .*)$/,
    interpret: (groups) => {
      const diagnostic = build(groups, 'warning');
      return diagnostic ? { kind: 'diagnostic', diagnostic: { ...diagnostic, quiet: true } } : { kind: 'none' };
    },
  },
];

/**
 * Tries the recognizers in order; the first that matches decides. A `declined`
 * result stops the search too, so a looser pattern further down cannot pick up
 * a line that was deliberately refused (a GHDL `note`, a `report note`).
 */
export function recognizeLine(text: string): LineResult {
  const line = text.endsWith('\r') ? text.slice(0, -1) : text;
  for (const recognizer of RECOGNIZERS) {
    const match = recognizer.pattern.exec(line);
    if (match?.groups) return recognizer.interpret(match.groups);
  }
  return { kind: 'none' };
}

function placedRunError(message: string, { fileName, line }: { readonly fileName: string; readonly line: number }): Diagnostic {
  return { fileName, line, severity: 'error', message, details: [] };
}

interface Builder {
  diagnostic: Diagnostic;
  details: string[];
}

/**
 * Walks the lines once, keeping the last diagnostic (`previous`) so notes and
 * continuations can attach to it (§ 4.3).
 *
 * `declined` and `none` lines keep `previous` on purpose: GHDL prints the source
 * echo and the caret line *between* an error and its continuation:
 *
 *   syntax.vhdl:13:15:error: ';' expected at end of signal assignment
 *       LEDR <= SW
 *                 ^
 *   syntax.vhdl:13:15:error: (found: 'end')
 *
 * Resetting `previous` on unmatched lines would lose the "(found: 'end')" detail.
 *
 * An unplaced run error waits for the first frame of its backtrace, which is
 * where the check failed; the outer frames are ignored.
 */
export function parseDiagnostics(text: string): Diagnostic[] {
  const parser = new DiagnosticParser();
  return [...parser.parse(text), ...parser.finish()];
}

type Note = Extract<LineResult, { kind: 'note' }>;

/** An Icarus compiler message; a design's own `$error`/`$warning` report gets no notes. */
function mayGetNotes(diagnostic: Diagnostic): boolean {
  return languageOfName(diagnostic.fileName) === 'verilog' && !diagnostic.fromReport;
}

function isNoteOf(note: Note, diagnostic: Diagnostic): boolean {
  return note.fileName === diagnostic.fileName && note.line === diagnostic.line;
}

/** Adds a note up to the limit; returns the diagnostic as it now stands. */
function withNote(builder: Builder, note: string): Diagnostic {
  const { details } = builder;
  if (details.length < MAX_DIAGNOSTIC_DETAILS) details.push(note);
  return { ...builder.diagnostic, details: [...details] };
}

/**
 * Parses simulator output that comes in pieces. A run's output reaches the
 * browser one LOG line at a time, and GHDL prints the place of an unplaced run
 * error ("overflow detected") on a later line, in its backtrace: the parser
 * keeps that error from one `parse` to the next until a frame places it.
 * An adjacent Icarus note re-emits its diagnostic with added details; the store
 * merges that update into the existing marker without adding another warning.
 */
export class DiagnosticParser {
  private unplaced: string | undefined;
  private pendingNote: Diagnostic | undefined;
  /** A failed library check waiting for its `instance:` line; any other line drops it. */
  private awaitingInstance: Diagnostic | undefined;

  /** The end of the text: a library check still waiting for its path comes without one. */
  finish(): Diagnostic[] {
    const waiting = this.awaitingInstance;
    this.awaitingInstance = undefined;
    return waiting === undefined ? [] : [waiting];
  }

  parse(text: string): Diagnostic[] {
    const finished: Builder[] = [];
    let previous: Builder | undefined;

    const start = (diagnostic: Diagnostic): void => {
      previous = { diagnostic, details: [...diagnostic.details] };
      finished.push(previous);
    };

    for (const line of text.split('\n')) {
      const result = recognizeLine(line);
      const pending = this.pendingNote;
      if (line.trim() !== '') this.pendingNote = undefined;
      if (this.awaitingInstance !== undefined && line.trim() !== '') {
        const waiting = this.awaitingInstance;
        // GHDL's own line between the two, "ghdl:error: assertion failed", says nothing more.
        if (result.kind === 'unplaced' && result.message === GHDL_ASSERTION_FAILED) continue;
        this.awaitingInstance = undefined;
        if (result.kind === 'instance') {
          start({ ...waiting, instance: result.path });
          continue;
        }
        // No path (the output limit may have cut it): the check is still placed where it can
        // be without one — a project file of the printed name, or the one line that certainly fails.
        start(waiting);
      }
      if (result.kind === 'awaitsInstance') {
        this.awaitingInstance = result.diagnostic;
      } else if (result.kind === 'unplaced') {
        this.unplaced = result.message;
      } else if (result.kind === 'callSite') {
        if (this.unplaced !== undefined) start(placedRunError(this.unplaced, result));
        this.unplaced = undefined;
      } else if (result.kind === 'note') {
        // Successful Icarus builds send warning details in separate LOG frames:
        // an adjacent note at the same place re-emits the earlier frame's warning.
        if (!previous && pending && isNoteOf(result, pending)) start(pending);
        if (previous && mayGetNotes(previous.diagnostic)) this.pendingNote = withNote(previous, result.message);
        else if (previous) withNote(previous, result.message);
      } else if (result.kind === 'continuation') {
        const sameFile = previous?.diagnostic.fileName === result.diagnostic.fileName;
        if (previous && sameFile) previous.details.push(result.diagnostic.message);
        else start(result.diagnostic);
      } else if (result.kind === 'diagnostic') {
        start(result.diagnostic);
        if (mayGetNotes(result.diagnostic)) this.pendingNote = result.diagnostic;
      }
    }
    return finished.map(({ diagnostic, details }) => ({ ...diagnostic, details }));
  }
}
