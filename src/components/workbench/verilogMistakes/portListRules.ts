// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Mistakes in the punctuation of a module's port list. Pure. */

import type { Advice } from '../diagnosticAdvice';
import type { SourceToken } from '../symbols/sourceTokens';
import { isVerilogReservedWord } from '../verilogWords';
import { portListText } from './mistakeText';
import { adviceToInsert, codeAt, codeLineAbove, endOfCode, type MistakePlace, type MistakeRule } from './sourceView';

const DIRECTIONS: ReadonlySet<string> = new Set(['input', 'output', 'inout']);
/** A line in a module header's parentheses can start with these. */
const HEADER_WORDS: ReadonlySet<string> = new Set([...DIRECTIONS, 'parameter', 'localparam']);

/**
 * Whether 1-based `line` starts inside a module's port list. A semicolon closes the
 * module header; parentheses around parameters come before the ports.
 */
export function insidePortList(tokens: readonly SourceToken[], line: number): boolean {
  const before = tokens.filter((token) => token.line < line - 1);
  const header = before.slice(lastIndexOf(before, MODULE_WORDS) + 1);
  if (header.length === before.length || header.some(({ text }) => text === ';' || text === 'endmodule')) return false;
  return countOf(header, '(') - countOf(header, ')') === 1;
}

const MODULE_WORDS: ReadonlySet<string> = new Set(['module', 'macromodule']);
const countOf = (tokens: readonly SourceToken[], text: string): number => tokens.filter((token) => token.text === text).length;

function lastIndexOf(tokens: readonly SourceToken[], words: ReadonlySet<string>): number {
  for (let i = tokens.length - 1; i >= 0; i--) if (words.has(tokens[i].text)) return i;
  return -1;
}

/** `input [9:0] SW output [9:0] LEDR` on one line. */
const commaBetweenPorts: MistakeRule = ({ view, line }) => {
  const found = /(?<name>[A-Za-z_][\w$]*)(?=\s+(?:input|output|inout)\b)/.exec(codeAt(view, line));
  const name = found?.groups?.name;
  if (!found || name === undefined || isVerilogReservedWord(name)) return undefined;
  return { headline: portListText.comma(name), insertionIndex: found.index + name.length };
};

/** The module's statements start while its port list is still open. */
const listNotClosed: MistakeRule = (place) => {
  const { view, line } = place;
  const first = view.tokens.find((token) => token.line === line - 1);
  const last = codeLineAbove(view, line);
  if (first === undefined || last === undefined || !insidePortList(view.tokens, line)) return undefined;
  if (!isVerilogReservedWord(first.text) || HEADER_WORDS.has(first.text)) return undefined;
  return adviceToInsert(place, endOfCode(view, last), portListText.notClosed(last));
};

export const WRONG_SEPARATOR = "';' is an invalid port declaration separator.";
const SUPERFLUOUS_COMMA = 'Superfluous comma in port declaration list.';

function separatorHeadline(next: string | undefined): string {
  if (next === ')') return portListText.lastSemicolon();
  return next !== undefined && DIRECTIONS.has(next) ? portListText.semicolonBetween() : portListText.notClosedBefore();
}

/** A `;` inside the port list: between two ports, after the last one, or where the `)` is missing. */
const wrongSeparator: MistakeRule = ({ view, line }) => {
  const index = view.tokens.findIndex((token) => token.line === line - 1 && token.text === ';');
  if (index < 0) return undefined;
  const { start, end } = view.tokens[index];
  return { headline: separatorHeadline(view.tokens[index + 1]?.text), span: { start, end } };
};

const superfluousComma: MistakeRule = ({ view, line }) => {
  const index = codeAt(view, line).lastIndexOf(',');
  return { headline: portListText.lastComma(), ...(index >= 0 && { span: { start: index, end: index + 1 } }) };
};

/** Messages Icarus only prints about a port list. */
export function portListMessageAdvice(place: MistakePlace): Advice | undefined {
  if (place.message === WRONG_SEPARATOR) return wrongSeparator(place);
  return place.message === SUPERFLUOUS_COMMA ? superfluousComma(place) : undefined;
}

export function portListAdvice(place: MistakePlace): Advice | undefined {
  return commaBetweenPorts(place) ?? listNotClosed(place);
}
