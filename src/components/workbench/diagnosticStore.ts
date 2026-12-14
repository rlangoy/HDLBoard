// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Per-file storage of located diagnostics, with the caps and dedup policy of
 * docs/editor_diagnostics_implementation_plan.md § 4.5.1. Pure: every function
 * returns a new object and never mutates its input. It does no text formatting
 * (that is `diagnosticText.ts`).
 */

import type { Advice, AdvisedDiagnostic, QuickFix, Span } from './diagnosticAdvice';
import { lineAfterEdit, type LineEdit } from './diagnosticEdits';
import type { LocatedDiagnostic } from './diagnosticLocation';
import type { DiagnosticSeverity } from './diagnostics';
import { MAX_DIAGNOSTIC_DETAILS } from './diagnostics';

/** A runtime assertion with a changing text ($error("count=%0d", i)) would otherwise grow without bound. */
export const MAX_MESSAGES_PER_LINE = 5;
/** Bounds the DOM work of a file full of errors. */
export const MAX_MARKED_LINES_PER_FILE = 200;

/** One message on a line: a Diagnostic without its location. */
export interface LineMessage {
  readonly severity: DiagnosticSeverity;
  /** The compiler's text: what the dedup compares, and what the console shows. */
  readonly message: string;
  readonly details: readonly string[];
  /** What HDLBoard adds (docs/editor_diagnostics_improvement_plan.md § 4.1). */
  readonly advice?: Advice;
  /** The compiler's column: GHDL may say the same of two places on a line. */
  readonly column?: number;
  /** Shown only in the gutter and the tooltip (`Diagnostic.quiet`). */
  readonly quiet?: boolean;
  /** A warning whose advice an error on the line gives too: kept for its console link, and not shown. */
  readonly repeated?: true;
  /** The student clicked in the editor: shown only in the gutter and the tooltip, as a quiet one is. */
  readonly dismissed?: true;
}

/** Everything reported on one line; `severity` is the worst of its messages. */
export interface LineDiagnostic {
  readonly line: number;
  readonly severity: DiagnosticSeverity;
  readonly messages: readonly LineMessage[];
}

/** Per file id, lines ascending. A file with nothing reported has no key. */
export type DiagnosticsByFile = Readonly<Record<string, readonly LineDiagnostic[]>>;

export const NO_DIAGNOSTICS: DiagnosticsByFile = {};

/** Recover advice and streamed details when a console link names a recorded message. */
export function withStoredMessage(byFile: DiagnosticsByFile, diagnostic: LocatedDiagnostic): AdvisedDiagnostic {
  const line = byFile[diagnostic.fileId]?.find((entry) => entry.line === diagnostic.line);
  const same = line?.messages.filter((entry) => isSameMessage(entry, diagnostic)) ?? [];
  const message = same.find((entry) => entry.column === diagnostic.column) ?? same[0];
  return message ? { ...diagnostic, ...message, column: diagnostic.column } : diagnostic;
}

/** A muted follow-on error (Rule F): shown only in the gutter and the tooltip. */
export function isFollowOn(message: { readonly advice?: Advice }): boolean {
  return message.advice?.followOnOf !== undefined;
}

/** A line whose every message is a muted follow-on error. */
export function isFollowOnLine(line: LineDiagnostic): boolean {
  return line.messages.every(isFollowOn);
}

/** A quiet warning, or a message the student dismissed: its marker stays, its tint goes. */
function isQuiet(message: Pick<LineMessage, 'quiet' | 'dismissed'>): boolean {
  return message.quiet === true || message.dismissed === true;
}

/**
 * Shown only in the gutter and the tooltip: a muted follow-on error, a quiet
 * warning, or a dismissed message; or not at all, when an error says the same. None has inline text or an underline, counts on
 * the file's tab, or is where the editor jumps.
 */
export function isMuted(message: Pick<LineMessage, 'advice' | 'quiet' | 'dismissed' | 'repeated'>): boolean {
  return message.repeated === true || isFollowOn(message) || isQuiet(message);
}

/** A line whose every message is muted. */
export function isMutedLine(line: LineDiagnostic): boolean {
  return line.messages.every(isMuted);
}

/** A line whose every message is quiet or dismissed: its `!` or `✕` stays, its tint goes. */
export function isQuietLine(line: LineDiagnostic): boolean {
  return line.messages.every(isQuiet);
}

function displayRank(message: LineMessage): number {
  return (isMuted(message) ? 2 : 0) + (message.severity === 'error' ? 0 : 1);
}

/** Errors first, then warnings, then muted messages; equal ranks keep arrival order (the sort is stable). */
export function byDisplayOrder(a: LineMessage, b: LineMessage): number {
  return displayRank(a) - displayRank(b);
}

/** Counts the messages the student is meant to read: muted ones are left out. */
export function countSeverities(lines: readonly LineDiagnostic[]): { errors: number; warnings: number } {
  const messages = lines.flatMap((line) => line.messages).filter((m) => !isMuted(m));
  const errors = messages.filter((m) => m.severity === 'error').length;
  return { errors, warnings: messages.length - errors };
}

/** The Quick Fix offered on a line: that of the first message shown that has one. */
export function quickFixOf(line: LineDiagnostic): QuickFix | undefined {
  const shown = line.messages.filter((m) => !isMuted(m)).sort(byDisplayOrder);
  return shown.find((m) => m.advice?.fix)?.advice?.fix;
}

/** The words to underline on a line: those of its messages that are not muted. */
export function visibleSpans(line: LineDiagnostic): Span[] {
  return line.messages.flatMap((m) => (m.advice?.span && !isMuted(m) ? [m.advice.span] : []));
}

/**
 * The lines a message points at from elsewhere (Rules D and E), each with the
 * marked line that points there. A line that is marked itself gets no hint.
 */
export function hintLines(lines: readonly LineDiagnostic[]): ReadonlyMap<number, LineDiagnostic> {
  const marked = new Set(lines.map((line) => line.line));
  const hints = new Map<number, LineDiagnostic>();
  for (const line of lines) {
    for (const { advice } of line.messages) {
      const related = advice?.relatedLine;
      if (related !== undefined && !marked.has(related) && !hints.has(related)) hints.set(related, line);
    }
  }
  return hints;
}

function withinMessageLimit(messages: readonly LineMessage[]): boolean {
  return messages.length < MAX_MESSAGES_PER_LINE;
}

function withinLineLimit(lines: readonly LineDiagnostic[]): boolean {
  return lines.length < MAX_MARKED_LINES_PER_FILE;
}

function worstSeverity(messages: readonly LineMessage[]): DiagnosticSeverity {
  return messages.some((m) => m.severity === 'error') ? 'error' : 'warning';
}

/** GHDL's second error about a literal of other bits than its parameter, at the same column as `string length does not match`. */
const LITERAL_ARGUMENT_AGAIN = /^actual constraints don't match formal ones$/;

/**
 * GHDL warns about a vector of other bits at analysis, and the run then stops at the same
 * line: the advice is the same, so the student reads it once, with the first error.
 */
function withoutRepeats(messages: readonly LineMessage[]): readonly LineMessage[] {
  const unmarked = messages.map(({ repeated: _before, ...message }): LineMessage => message);
  const errors = unmarked.filter((m) => m.severity === 'error' && m.advice?.headline !== undefined);
  const isRepeat = (m: LineMessage) => {
    const said = errors.find((error) => error.advice?.headline === m.advice?.headline);
    if (said === undefined || said === m) return false;
    return m.severity === 'warning' || (LITERAL_ARGUMENT_AGAIN.test(m.message) && m.column === said.column);
  };
  return unmarked.map((message) => (isRepeat(message) ? { ...message, repeated: true } : message));
}

function lineWith(line: number, messages: readonly LineMessage[]): LineDiagnostic {
  return { line, severity: worstSeverity(messages), messages: withoutRepeats(messages) };
}

type MessageKey = Pick<LineMessage, 'severity' | 'message'>;

function isSameMessage(a: MessageKey, b: MessageKey): boolean {
  return a.severity === b.severity && a.message === b.message;
}

/** `y <= a when s = '1' else b;`, both too long: one sentence of GHDL's at two columns, with other advice on each, or none. */
function isAboutAnotherPlace(a: LineMessage, b: LineMessage): boolean {
  const havePlaces = a.column !== undefined && b.column !== undefined;
  return havePlaces && a.column !== b.column && a.advice?.headline !== b.advice?.headline;
}

/** True when `longer` starts with every detail of `shorter`, in order, and adds more. */
function extendsDetails(shorter: readonly string[], longer: readonly string[]): boolean {
  return longer.length > shorter.length && shorter.every((detail, i) => longer[i] === detail);
}

/**
 * The parser re-emits a message with the notes that arrived in later frames
 * (Icarus); such a repeat replaces the stored details. Any other repeat
 * changes nothing and returns `stored` itself.
 */
function withDetailsOf(stored: LineMessage, repeat: LineMessage): LineMessage {
  if (!extendsDetails(stored.details, repeat.details)) return stored;
  const details = repeat.details.slice(0, MAX_DIAGNOSTIC_DETAILS);
  return { ...stored, details, advice: repeat.advice ?? stored.advice };
}

/** Adds or merges one message on a line; returns `messages` itself when nothing changed. */
function addToMessages(messages: readonly LineMessage[], message: LineMessage): readonly LineMessage[] {
  const stored = messages.find((m) => isSameMessage(m, message) && !isAboutAnotherPlace(m, message));
  if (stored) {
    const merged = withDetailsOf(stored, message);
    return merged === stored ? messages : messages.map((m) => (m === stored ? merged : m));
  }
  if (withinMessageLimit(messages)) return [...messages, message];
  return message.severity === 'error' ? withErrorForWarning(messages, message) : messages;
}

/** A full line takes an error in place of its last warning: the error is what stopped the run. */
function withErrorForWarning(messages: readonly LineMessage[], error: LineMessage): readonly LineMessage[] {
  const lastWarning = messages.map(({ severity }) => severity).lastIndexOf('warning');
  return lastWarning < 0 ? messages : [...messages.filter((_, i) => i !== lastWarning), error];
}

/** Adds one message to a file's lines; returns the input array itself when nothing was added. */
function addToLines(lines: readonly LineDiagnostic[], diagnostic: AdvisedDiagnostic): readonly LineDiagnostic[] {
  const message: LineMessage = {
    severity: diagnostic.severity,
    message: diagnostic.message,
    details: diagnostic.details,
    ...(diagnostic.advice && { advice: diagnostic.advice }),
    ...(diagnostic.column !== undefined && { column: diagnostic.column }),
    ...(diagnostic.quiet && { quiet: true }),
  };
  const existing = lines.find((l) => l.line === diagnostic.line);
  if (existing) {
    const messages = addToMessages(existing.messages, message);
    if (messages === existing.messages) return lines;
    const updated = lineWith(existing.line, messages);
    return lines.map((l) => (l === existing ? updated : l));
  }
  if (!withinLineLimit(lines)) return lines;
  return [...lines, lineWith(diagnostic.line, [message])].sort((a, b) => a.line - b.line);
}

/**
 * Groups by file and line. If nothing was added, returns `byFile` itself: up to
 * 200 LOG lines arrive per second, and once a repeating assertion is stored
 * each further frame must cost React no render.
 */
export function addToFiles(byFile: DiagnosticsByFile, located: readonly AdvisedDiagnostic[]): DiagnosticsByFile {
  let next = byFile;
  for (const diagnostic of located) {
    const before = next[diagnostic.fileId] ?? [];
    const after = addToLines(before, diagnostic);
    if (after !== before) next = { ...next, [diagnostic.fileId]: after };
  }
  return next;
}

/** Returns the same object when the file has no entry, so React does not re-render for nothing. */
export function withoutFile(byFile: DiagnosticsByFile, fileId: string): DiagnosticsByFile {
  if (!(fileId in byFile)) return byFile;
  const { [fileId]: _removed, ...rest } = byFile;
  return rest;
}

/** The file's lines changed by `change`; `byFile` itself when they are the same array. */
function withFileLines(
  byFile: DiagnosticsByFile,
  fileId: string,
  change: (lines: readonly LineDiagnostic[]) => readonly LineDiagnostic[],
): DiagnosticsByFile {
  const before = byFile[fileId];
  if (before === undefined) return byFile;
  const after = change(before);
  if (after === before) return byFile;
  return after.length === 0 ? withoutFile(byFile, fileId) : { ...byFile, [fileId]: after };
}

/** Each message changed by `change`; `lines` itself when none changed. */
function withMessages(
  lines: readonly LineDiagnostic[],
  change: (message: LineMessage, line: LineDiagnostic) => LineMessage,
): readonly LineDiagnostic[] {
  let changed = false;
  const after = lines.map((line) => {
    const messages = line.messages.map((message) => change(message, line));
    if (messages.every((message, i) => message === line.messages[i])) return line;
    changed = true;
    return { ...line, messages };
  });
  return changed ? after : lines;
}

function dismissedMessage(message: LineMessage): LineMessage {
  return message.dismissed ? message : { ...message, dismissed: true };
}

function shownMessage(message: LineMessage): LineMessage {
  if (!message.dismissed) return message;
  const { dismissed: _dismissed, ...shown } = message;
  return shown;
}

/** A click in the editor: the file's messages are dismissed; their markers and tooltips stay. */
export function withFileDismissed(byFile: DiagnosticsByFile, fileId: string): DiagnosticsByFile {
  return withFileLines(byFile, fileId, (lines) => withMessages(lines, dismissedMessage));
}

/** A console link to the file: its dismissed messages show again. */
export function withFileShown(byFile: DiagnosticsByFile, fileId: string): DiagnosticsByFile {
  return withFileLines(byFile, fileId, (lines) => withMessages(lines, shownMessage));
}

/** A line of a file. */
interface FilePlace {
  readonly fileId: string;
  readonly line: number;
}

/** A click on a line number or its marker: that line's dismissed messages show again. */
export function withLineShown(byFile: DiagnosticsByFile, place: FilePlace): DiagnosticsByFile {
  const shownOnLine = (message: LineMessage, line: LineDiagnostic) =>
    line.line === place.line ? shownMessage(message) : message;
  return withFileLines(byFile, place.fileId, (lines) => withMessages(lines, shownOnLine));
}

/**
 * The message after an edit. One that points at another line is about that line's
 * code too (a `;` missing there, the declaration of a vector to convert): it goes when
 * that line was edited.
 */
function messageAfterEdit(message: LineMessage, edit: LineEdit): LineMessage[] {
  const { relatedLine, declarationLines = [] } = message.advice ?? {};
  const moved = declarationLines.flatMap((line) => lineAfterEdit(line, edit) ?? []);
  const related = relatedLine === undefined ? undefined : lineAfterEdit(relatedLine, edit);
  const isOutdated = moved.length < declarationLines.length || (relatedLine !== undefined && related === undefined);
  if (isOutdated) return [];
  if (related === relatedLine && moved.every((line, i) => line === declarationLines[i])) return [message];
  const places = { ...(related !== undefined && { relatedLine: related }), ...(moved.length > 0 && { declarationLines: moved }) };
  return [{ ...message, advice: { ...message.advice, ...places } }];
}

function lineAfterEditOf(marked: LineDiagnostic, edit: LineEdit): LineDiagnostic[] {
  const line = lineAfterEdit(marked.line, edit);
  if (line === undefined) return [];
  const messages = marked.messages.flatMap((message) => messageAfterEdit(message, edit));
  return messages.length === 0 ? [] : [lineWith(line, messages)];
}

/** The student edited the file: the edited lines lose their markers, and the lines below move with the text. */
export function withFileEdited(byFile: DiagnosticsByFile, fileId: string, edit: LineEdit): DiagnosticsByFile {
  return withFileLines(byFile, fileId, (lines) => lines.flatMap((marked) => lineAfterEditOf(marked, edit)));
}
