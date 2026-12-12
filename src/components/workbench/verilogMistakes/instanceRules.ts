// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Mistakes in a module instance, `half h(.a(x), .b(y));`. Icarus reports these with one
 * message on the instance's first line and one where it stopped reading, so the rules
 * look at the whole statement around the reported line. Pure.
 */

import type { Advice } from '../diagnosticAdvice';
import { matchingClose } from '../symbols/analysis';
import type { SourceToken } from '../symbols/sourceTokens';
import { isVerilogReservedWord } from '../verilogWords';
import { instanceText } from './mistakeText';
import { adviceOn, adviceToInsert, moduleStart, type MistakePlace } from './sourceView';

/** The indices of an instance's parts in the file's tokens. */
interface Instance {
  readonly module: number;
  /** The `(` of `#(...)`, when the instance sets parameters. */
  readonly parameters?: number;
  readonly open: number;
  readonly close: number;
}

type InstanceRule = (place: MistakePlace, instance: Instance) => Advice | undefined;

/** What a statement can follow. */
const STATEMENT_ENDS: ReadonlySet<string> = new Set([';', 'begin', 'end', 'endmodule', 'endcase', 'endgenerate', 'endfunction', 'endtask']);

const startsStatement = (tokens: readonly SourceToken[], i: number): boolean => i === 0 || STATEMENT_ENDS.has(tokens[i - 1].text);
const isName = (token: SourceToken | undefined): boolean => token?.type === 'identifier';

/** `module name (` or `module #(...) name (`, starting at token `i`. */
function instanceAt(tokens: readonly SourceToken[], i: number): Instance | undefined {
  if (!isName(tokens[i]) || !startsStatement(tokens, i)) return undefined;
  const parameters = parametersAt(tokens, i + 1);
  const name = parameters === undefined ? i + 1 : matchingClose(tokens, parameters) + 1;
  if (!isName(tokens[name])) return undefined;
  const open = name + 1;
  const close = closeOf(tokens, open);
  return close === undefined ? undefined : { module: i, parameters, open, close };
}

/** The `(` of `#(...)` at token `i`. */
const parametersAt = (tokens: readonly SourceToken[], i: number): number | undefined =>
  (tokens[i]?.text === '#' && tokens[i + 1]?.text === '(' ? i + 1 : undefined);

/** The `)` of the `(` at token `open`; undefined when there is no `(`, or it is never closed. */
function closeOf(tokens: readonly SourceToken[], open: number): number | undefined {
  if (tokens[open]?.text !== '(') return undefined;
  const close = matchingClose(tokens, open);
  return tokens[close].text === ')' ? close : undefined;
}

/** Whether 0-based `row` is in the instance, or on the line Icarus reached because its `;` is missing. */
function covers(tokens: readonly SourceToken[], { module, close }: Instance, row: number): boolean {
  const next = tokens[close + 1];
  const reached = next !== undefined && next.text !== ';' ? next.line : tokens[close].line;
  return tokens[module].line <= row && row <= reached;
}

/** What cannot stand inside the parentheses of an instance: its `)` is missing. */
const isOutside = ({ text }: SourceToken): boolean => text === ';' || isVerilogReservedWord(text);

/** The `(` of the last instance that starts on 1-based `line` or above it; -1 without one. */
function lastInstanceOpen(tokens: readonly SourceToken[], line: number): number {
  for (let i = tokens.length - 1; i >= 2; i--) {
    if (tokens[i].text !== '(' || tokens[i].line >= line) continue;
    if (isName(tokens[i - 1]) && isName(tokens[i - 2]) && startsStatement(tokens, i - 2)) return i;
  }
  return -1;
}

/** An instance whose `)` is missing: the statement after it starts inside its parentheses. */
function instanceNotClosed(place: MistakePlace): Advice | undefined {
  const { view: { tokens }, line } = place;
  const open = lastInstanceOpen(tokens, line);
  if (open < 0) return undefined;
  const close = matchingClose(tokens, open);
  const outside = tokens.findIndex((token, i) => i > open && isOutside(token));
  if (outside < 0 || (outside > close && tokens[close].text === ')')) return undefined;
  const { text: module, line: row } = tokens[open - 2];
  const last = tokens[outside - 1];
  return adviceToInsert(place, { line: last.line + 1, index: last.end }, instanceText.notClosed(module, row + 1));
}

function instanceAround({ view, line }: MistakePlace): Instance | undefined {
  for (let i = view.tokens.length - 1; i >= 0; i--) {
    const instance = view.tokens[i].line < line ? instanceAt(view.tokens, i) : undefined;
    if (instance !== undefined && covers(view.tokens, instance, line - 1)) return instance;
  }
  return undefined;
}

/** The index of the first token of each connection: after the `(` and after every `,` of the list itself. */
function connectionStarts(tokens: readonly SourceToken[], { open, close }: Instance): number[] {
  const starts = [open + 1];
  for (let i = open + 1; i < close; i++) {
    if ('([{'.includes(tokens[i].text)) i = matchingClose(tokens, i, tokens[i].text, closingOf(tokens[i].text));
    else if (tokens[i].text === ',') starts.push(i + 1);
  }
  return starts;
}

const CLOSING_BRACKETS: ReadonlyMap<string, string> = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const closingOf = (opening: string): string => CLOSING_BRACKETS.get(opening) ?? ')';

const insideBlock: InstanceRule = (place, { module }) => {
  const { tokens } = place.view;
  const firstRow = moduleStart(place.view, place.line) - 1;
  const before = tokens.slice(0, module).filter((token) => token.line >= firstRow);
  const depth = before.filter(({ text }) => text === 'begin').length - before.filter(({ text }) => text === 'end').length;
  const inGenerate = before.some(({ text }) => text === 'generate' || text === 'genvar');
  if (depth <= 0 || inGenerate) return undefined;
  const { text, line, start, end } = tokens[module];
  return adviceOn(place, line + 1, { headline: instanceText.insideBlock(text), span: { start, end } });
};

/** `half #(W=2) h(...)`. */
const parameterByName: InstanceRule = (place, { parameters }) => {
  const { tokens } = place.view;
  if (parameters === undefined || tokens[parameters + 2]?.text !== '=') return undefined;
  const [name, , value] = tokens.slice(parameters + 1);
  return adviceOn(place, name.line + 1, { headline: instanceText.parameter(name.text, value.text), span: { start: name.start, end: value.end } });
};

/** `.a(x) .b(y)`: the parenthesis that closes a connection is followed by the next one's dot. */
const missingComma: InstanceRule = (place, instance) => {
  const { tokens } = place.view;
  for (const start of connectionStarts(tokens, instance)) {
    if (tokens[start].text !== '.') continue;
    const end = matchingClose(tokens, start + 2);
    if (tokens[end + 1]?.text !== '.') continue;
    const { line, end: index } = tokens[end];
    return adviceToInsert(place, { line: line + 1, index }, instanceText.missingComma(`.${tokens[start + 1].text}(...)`, line + 1));
  }
  return undefined;
};

const lastComma: InstanceRule = (place, { close }) => {
  const last = place.view.tokens[close - 1];
  if (last.text !== ',') return undefined;
  return adviceToInsert(place, { line: last.line + 1, index: last.end }, instanceText.lastComma(last.line + 1));
};

const namedAndPositional: InstanceRule = ({ view }, instance) => {
  const named = connectionStarts(view.tokens, instance).filter((start) => view.tokens[start].text === '.').length;
  const all = connectionStarts(view.tokens, instance).length;
  return named > 0 && named < all ? { headline: instanceText.mixed() } : undefined;
};

const wrongEnd: InstanceRule = (place, { close }) => {
  const { tokens } = place.view;
  const next = tokens[close + 1];
  if (next?.text === ')') return { headline: instanceText.extraClose(), span: { start: next.start, end: next.end } };
  if (next === undefined || [';', ',', '{'].includes(next.text)) return undefined;
  const { line, end } = tokens[close];
  return adviceToInsert(place, { line: line + 1, index: end }, instanceText.missingSemicolon(line + 1));
};

const RULES: readonly InstanceRule[] = [insideBlock, parameterByName, missingComma, lastComma, namedAndPositional, wrongEnd];

export function instanceAdvice(place: MistakePlace): Advice | undefined {
  const instance = instanceAround(place);
  if (instance === undefined) return instanceNotClosed(place);
  for (const rule of RULES) {
    const advice = rule(place, instance);
    if (advice !== undefined) return advice;
  }
  return undefined;
}

/** The port `name` of an instance on this line, when the dot in front of it is missing. */
export function isConnectionWithoutDot(place: MistakePlace, name: string): boolean {
  const instance = instanceAround(place);
  if (instance === undefined) return false;
  return connectionStarts(place.view.tokens, instance).some((start) => place.view.tokens[start].text === name);
}
