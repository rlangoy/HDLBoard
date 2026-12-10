// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Whether the caret is where a component declaration may be completed
 * (docs/impl_component_completion.md § 3): just after `component`, and perhaps
 * the start of a name, alone on a line of an architecture's declarative part,
 * and not the first line of a declaration already written. Pure.
 */

import { cellAtCaret } from '../symbols/caretPosition';
import { blankSource } from '../tbDetect/blank';
import { splitLines } from '../textLines';
import { architectureDeclarativePart } from '../vhdlStructure';
import { architectureLastLine } from '../vhdlUnits';

export interface CompletionContext {
  /** Where `component` starts: the declaration replaces the text from here to the caret. */
  readonly start: number;
  readonly end: number;
  /** What is typed after `component`: the start of a name, or nothing. */
  readonly filter: string;
  /** The spaces and tabs before `component`. */
  readonly indent: string;
  /** The entity the architecture belongs to: it is not offered as its own component. */
  readonly ownEntity: string | undefined;
  /** The components the architecture declares already, above and below the caret, as written. */
  readonly declared: readonly string[];
}

/** `component` and perhaps the start of a name, alone before the caret on its line. */
const TYPED = /^(?<indent>[ \t]*)component(?:[ \t]+(?<filter>\w*))?$/i;
/** What follows the first line of a component declaration (Rune: no completion there). */
const DECLARATION_GOES_ON = /^\s*(?:is|generic|port|end\s+component)\b/i;
/** `component x`, but not the instance `u : component x` of the statements. */
const DECLARED_COMPONENT = /(?<!:\s*)\bcomponent\s+(\w+)/gi;
/** The header the declarative part starts with, perhaps spread over lines. */
const ARCHITECTURE_HEADER = /\barchitecture\s+\w+\s+of\s+(\w+)\s+is\b/i;
const COMPONENT_KEYWORD = 'component';

export function componentCompletionAt(text: string, caret: number): CompletionContext | undefined {
  const typed = typedAt(text, caret);
  if (typed === undefined) return undefined;
  const { lineStart, ...typedText } = typed;
  const lines = splitLines(text);
  const header = architectureDeclarativePart(lines, cellAtCaret(text, caret).line + 1);
  if (header === undefined) return undefined;
  // Blanked, so a `/* … */` comment around the line or a `component` in a string counts for nothing.
  const code = blankSource('vhdl', text).code;
  if (!isKeywordAt(code, typed.start) || DECLARATION_GOES_ON.test(code.slice(caret))) return undefined;
  const headerStart = startOfLine(text, header);
  const architectureEnd = startOfLine(text, architectureLastLine(lines, header) + 1);
  const above = code.slice(headerStart, lineStart);
  const below = code.slice(caret, architectureEnd);
  return {
    ...typedText,
    end: caret,
    ownEntity: ARCHITECTURE_HEADER.exec(above)?.[1],
    declared: [...declaredIn(above), ...declaredIn(below)],
  };
}

/** `component` and perhaps the start of a name before the caret, and nothing after it on the line. */
function typedAt(text: string, caret: number) {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const typed = TYPED.exec(text.slice(lineStart, caret))?.groups;
  if (typed === undefined || !isRestOfLineBlank(text, caret)) return undefined;
  return { lineStart, start: lineStart + typed.indent.length, indent: typed.indent, filter: typed.filter ?? '' };
}

function isKeywordAt(code: string, at: number): boolean {
  return code.slice(at, at + COMPONENT_KEYWORD.length).toLowerCase() === COMPONENT_KEYWORD;
}

function declaredIn(code: string): string[] {
  return [...code.matchAll(DECLARED_COMPONENT)].map((match) => match[1]);
}

function isRestOfLineBlank(text: string, caret: number): boolean {
  const newline = text.indexOf('\n', caret);
  return text.slice(caret, newline < 0 ? text.length : newline).trim() === '';
}


/**
 * The offset where 1-based `line` starts, the text's length past its last line; a `\r`
 * before a newline counts, so offsets stay the text's own.
 */
function startOfLine(text: string, line: number): number {
  let start = 0;
  for (let passed = 1; passed < line; passed++) {
    const newline = text.indexOf('\n', start);
    if (newline < 0) return text.length;
    start = newline + 1;
  }
  return start;
}
