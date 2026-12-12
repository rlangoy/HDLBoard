// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A Verilog file as the rules for beginners' mistakes read it: line by line, with
 * comments and the text of strings blanked out so every column stays where it was. The rules here
 * only run after Icarus has rejected the file, on text it could not parse, so they
 * match patterns instead of a syntax tree. Pure.
 */

import type { Advice, Span } from '../diagnosticAdvice';
import type { SourceToken } from '../symbols/sourceTokens';
import type { Token } from '../vhdlHighlight';

export interface SourceView {
  /** One entry per line; comments and the text of strings are spaces. */
  readonly code: readonly string[];
  readonly tokens: readonly SourceToken[];
  /** The names the file declares: a word the student chose is never "corrected". */
  readonly declared: ReadonlySet<string>;
  /** The 1-based line of a block comment that never ends. */
  readonly openComment?: number;
}

/** One compiler message, and the source it is about. */
export interface MistakePlace {
  readonly message: string;
  /** 1-based. */
  readonly line: number;
  readonly view: SourceView;
}

export type MistakeRule = (place: MistakePlace) => Advice | undefined;

/** A column of a line: 1-based line, 0-based index, as everywhere in the diagnostics. */
export interface SourcePoint {
  readonly line: number;
  readonly index: number;
}

/** The text of a line's code: a comment becomes as many spaces, and a string keeps only its quotes. */
export function codeOf(tokens: readonly Token[]): string {
  return tokens.map(blanked).join('');
}

function blanked({ text, type }: Token): string {
  if (type === 'comment') return ' '.repeat(text.length);
  return type === 'string' ? text.replace(/[^"]/g, ' ') : text;
}

/** The line a block comment starts on, when the file ends inside it. */
export function openCommentLine(source: string): number | undefined {
  const code = source.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (text) => text.replace(/[^\n]/g, ' '));
  const opened = code.indexOf('/*');
  return opened < 0 ? undefined : code.slice(0, opened).split('\n').length;
}

/** The code of 1-based `line`; empty outside the file. */
export function codeAt(view: SourceView, line: number): string {
  return view.code[line - 1] ?? '';
}

const hasCode = (text: string): boolean => text.trim() !== '';

/** The nearest line above `line` that holds code. */
export function codeLineAbove(view: SourceView, line: number): number | undefined {
  for (let above = line - 1; above >= 1; above--) if (hasCode(codeAt(view, above))) return above;
  return undefined;
}

/** The nearest line below `line` that holds code. */
export function codeLineBelow(view: SourceView, line: number): number | undefined {
  for (let below = line + 1; below <= view.code.length; below++) if (hasCode(codeAt(view, below))) return below;
  return undefined;
}

/** Where a line's code ends: the place to type what is missing there. */
export function endOfCode(view: SourceView, line: number): SourcePoint {
  return { line, index: codeAt(view, line).trimEnd().length };
}

const MODULE_START = /\b(?:macro)?module\b/;

/** Whether a module starts on `line` or above it. */
export function isInModule(view: SourceView, line: number): boolean {
  return view.code.slice(0, line).some((text) => MODULE_START.test(text));
}

/** The 1-based line the module around `line` starts on; 1 when there is none above. */
export function moduleStart(view: SourceView, line: number): number {
  for (let above = line; above >= 1; above--) if (MODULE_START.test(codeAt(view, above))) return above;
  return 1;
}

/** The code of the module around `line`, from its `module` line down to the line before. */
export function moduleCodeBefore(view: SourceView, line: number): string {
  return view.code.slice(moduleStart(view, line - 1) - 1, line - 1).join('\n');
}

/** Advice about code on `line`: underlined when Icarus reported that line, otherwise the line is named. */
export function adviceOn(place: MistakePlace, line: number, found: { readonly headline: string; readonly span: Span }): Advice {
  if (line === place.line) return found;
  return { headline: `Line ${line}: ${found.headline}`, relatedLine: line, insertionIndex: found.span.start };
}

/** Advice to type something at a point. */
export function adviceToInsert(place: MistakePlace, at: SourcePoint, headline: string): Advice {
  const related = at.line === place.line ? {} : { relatedLine: at.line };
  return { headline, insertionIndex: at.index, ...related };
}

/** The first advice any of the rules gives. */
export function firstAdvice(rules: readonly MistakeRule[], place: MistakePlace): Advice | undefined {
  for (const rule of rules) {
    const advice = rule(place);
    if (advice !== undefined) return advice;
  }
  return undefined;
}
