// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Verilog instance around the caret, `counter #(.WIDTH(4)) u1 (.clk(clk), .q())`,
 * finished or still being typed: its module, its name, its two lists, and where each value
 * is. Writing the lists, Tab between the values and the list of connections all read it from
 * here (docs/impl_verilog_instance_completion.md § 2). Pure.
 *
 * Structure is read from the source's `code`; whether a value is empty from its `text`,
 * because `code` blanks strings too.
 */

import type { FormValue } from '../codeCompletion/valueForm';
import { skipSpace, splitTopLevel, type Range, type SourceText } from '../testbenchTemplate/sourceText';
import { isVerilogReservedWord } from '../verilogWords';
import { isAtModuleLevel } from './moduleLevel';

/** `#( … )` or `( … )`. */
export type ListKind = 'parameter' | 'port';

export interface ConnectionValue extends FormValue {
  readonly text: string;
  /** Its own `)` is missing: the next connection, or the end of the list, follows. */
  readonly lacksBracket: boolean;
  /** There is no comma in front of the next connection. */
  readonly lacksComma: boolean;
}

/** `.sum (x)`. */
export interface NamedConnection {
  readonly name: string;
  readonly value: ConnectionValue;
}

export interface ConnectionList {
  readonly kind: ListKind;
  /** Where its `#` or `(` is. */
  readonly start: number;
  /** Where its `(` is; `undefined` after a `#` alone. */
  readonly open: number | undefined;
  /** Where its own `)` is; `undefined` while it is missing. */
  readonly close: number | undefined;
  /** Those written by name, up to the first place that is not. */
  readonly connections: readonly NamedConnection[];
  /** What is there instead, in a list that has its `)`: the values by position, `#(4, 2)`. */
  readonly byPosition: readonly string[];
  /** After all that is read of it. */
  readonly end: number;
}

/** `, u2 (` after an instance: another one of the module. Any other `,` goes on with a list closed too early. */
export const ANOTHER_INSTANCE = /^\s*,\s*[A-Za-z_]\w*\s*\(/;

/** `.W 4`, `W(4)` or `W = 4`, meant as a connection by name; `3 4`, without its comma. */
const MISWRITTEN = /^\.|^[A-Za-z_]\w*\s*\(|[^=!<>]=[^=]|\w[\s.]+\w/;

/** In `#(.STEP(1), WIDTH(4))` or `#(WIDTH = 4)` not all is what it seems: what the student means is not known. */
export function isPartlyRead(list: ConnectionList | undefined): boolean {
  if (list === undefined || list.byPosition.length === 0) return false;
  return list.connections.length > 0 || list.byPosition.some((text) => MISWRITTEN.test(text));
}

export interface Word extends Range {
  readonly text: string;
}

export interface ModuleInstance {
  readonly module: Word;
  /** `u1`; `undefined` while it is not typed. */
  readonly name: Word | undefined;
  readonly parameters: ConnectionList | undefined;
  readonly ports: ConnectionList | undefined;
  /** After the last of these; the `;` is not counted. */
  readonly end: number;
}

const STATEMENT_START = /;|\b(?:begin|end)\b(?:\s*:\s*\w+)?|\b(?:endmodule|endcase|generate|endgenerate|endfunction|endtask)\b/g;
/** `` `include "x.vh" `` in front of the instance is a line of its own. */
const DIRECTIVE_LINES = /^(?:\s*`[^\n]*\n)*/;
const NAME = /[A-Za-z_]\w*/y;
const END_OF_NAME = /^(?:\s*[(;]|[ \t]*(?:\n|$))/;
const CONNECTION_START = /\.\s*(?<name>[A-Za-z_]\w*)\s*\(/y;
/** The next connection, inside a value whose own `)` is missing. */
const NEXT_CONNECTION = /(?:^[\s,]*|[\s,]+)\.\s*[A-Za-z_]\w*\s*\(/;
/** Wherever it is in a value, `x.sum(y)` too: more likely a `),` left out than a function of another module. */
const CONNECTION = /\.\s*[A-Za-z_]\w*\s*\(/;
const CONNECTION_NEXT = /^\s*\.\s*[A-Za-z_]\w*\s*\(/;
const BRACKET_PAIRS = ['()', '[]', '{}'];

/** The instance `caret` is in or just after, on its line; `undefined` elsewhere. */
export function moduleInstanceAt(read: SourceText, caret: number): ModuleInstance | undefined {
  const start = statementStart(read.code, caret);
  const module = wordAt(read.code, start);
  if (module === undefined || module.to > caret || !isAtModuleLevel(read.code, start)) return undefined;
  const instance = instanceFrom(read, module);
  const isInside = read.code.slice(instance.end, caret).trim() === '';
  const isOnItsLine = !read.code.slice(instance.end, caret).includes('\n');
  return caret <= instance.end || (isInside && isOnItsLine) ? instance : undefined;
}

/** Where the statement `caret` is in starts: after the `;`, or the word, that ends the one before. */
function statementStart(code: string, caret: number): number {
  const last = [...code.slice(0, caret).matchAll(STATEMENT_START)].pop();
  const start = last === undefined ? 0 : last.index + last[0].length;
  return start + (DIRECTIVE_LINES.exec(code.slice(start, caret))?.[0].length ?? 0);
}

/** The name at `at` or after the white space there; a word of the language is none. */
function wordAt(code: string, at: number): Word | undefined {
  const from = skipSpace(code, at);
  const text = matchAt(NAME, code, from)?.[0];
  return text === undefined || isVerilogReservedWord(text) ? undefined : { text, from, to: from + text.length };
}

function matchAt(pattern: RegExp, code: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(code);
}

function instanceFrom(read: SourceText, module: Word): ModuleInstance {
  const parameters = parametersAfter(read, module.to);
  const nameStart = parameters?.end ?? module.to;
  const name = instanceName(read.code, nameStart);
  const headEnd = name?.to ?? nameStart;
  const ports = portsAfter(read, headEnd);
  return { module, name, parameters, ports, end: ports?.end ?? headEnd };
}

function portsAfter(read: SourceText, at: number): ConnectionList | undefined {
  const open = skipSpace(read.code, at);
  return read.code[open] === '(' ? listAt(read, { kind: 'port', start: open, open }) : undefined;
}

function parametersAfter(read: SourceText, at: number): ConnectionList | undefined {
  const start = skipSpace(read.code, at);
  if (read.code[start] !== '#') return undefined;
  const open = skipSpace(read.code, start + 1);
  if (read.code[open] === '(') return listAt(read, { kind: 'parameter', start, open });
  return { kind: 'parameter', start, open: undefined, close: undefined, connections: [], byPosition: [], end: start + 1 };
}

/** On the line of what is in front of it, or in front of a `(`, a `;` or nothing more: a word further down may start the next statement. */
function instanceName(code: string, at: number): Word | undefined {
  const name = wordAt(code, at);
  if (name === undefined) return undefined;
  const isOnTheLine = !code.slice(at, name.from).includes('\n');
  return isOnTheLine || END_OF_NAME.test(code.slice(name.to)) ? name : undefined;
}

type ListStart = Pick<ConnectionList, 'kind' | 'start'> & { readonly open: number };

/** The list of the `(` at `open`, as far as it is connections by name. */
function listAt(read: SourceText, { kind, start, open }: ListStart): ConnectionList {
  const { code } = read;
  const connections: NamedConnection[] = [];
  let at = open + 1;
  for (let next = connectionAt(read, at); next !== undefined; next = connectionAt(read, at)) {
    connections.push(next.connection);
    at = next.end;
  }
  const after = skipSpace(code, at);
  const close = code[after] === ')' ? after : closingBracket(code, at);
  // `text`, as a string is blank in `code`.
  const isAllByName = close === undefined || read.text.slice(at, close).trim() === '';
  const byPosition = isAllByName ? [] : textsIn(read, { from: at, to: close });
  const list = { kind, start, open, close, connections, byPosition, end: close === undefined ? at : close + 1 };
  return close === undefined ? withOwnBracket(read, list) : list;
}

function textsIn({ code, text }: SourceText, range: Range): string[] {
  return splitTopLevel(code, range, ',').map(({ from, to }) => text.slice(from, to).trim());
}

interface ReadConnection {
  readonly connection: NamedConnection;
  readonly end: number;
}

function connectionAt(read: SourceText, at: number): ReadConnection | undefined {
  const from = at + (/^[\s,]*/.exec(read.code.slice(at))?.[0].length ?? 0);
  const start = matchAt(CONNECTION_START, read.code, from);
  if (start?.groups === undefined) return undefined;
  const { region, ...missing } = valueRegion(read, from + start[0].length);
  const { lacksBracket } = missing;
  const value = valueIn(read, region, missing);
  return { connection: { name: start.groups.name, value }, end: lacksBracket ? region.to : region.to + 1 };
}

type Missing = Pick<ConnectionValue, 'lacksBracket' | 'lacksComma'>;

/** From after the `(` to its `)`, or to the next connection when it has none before that. */
export function valueRegion({ code, text }: SourceText, from: number): Missing & { readonly region: Range } {
  const close = closingBracket(code, from);
  const to = close ?? endOfStatement(code, from);
  const next = NEXT_CONNECTION.exec(code.slice(from, to));
  if (next === null) {
    return { region: { from, to }, lacksBracket: close === undefined, lacksComma: close !== undefined && CONNECTION_NEXT.test(code.slice(close + 1)) };
  }
  // `text`, as a string in front of the connection is blank in `code`.
  const inFront = text.slice(from, from + next.index + next[0].indexOf('.'));
  const value = inFront.replace(/[\s,]+$/, '');
  return { region: { from, to: from + value.length }, lacksBracket: true, lacksComma: !inFront.slice(value.length).includes(',') };
}

/** The `)` of a `(` just in front of `from`; `undefined` when the statement ends without it. */
function closingBracket(code: string, from: number): number | undefined {
  const end = endOfStatement(code, from);
  let depth = 1;
  for (let at = from; at < end; at++) {
    if (code[at] === '(') depth++;
    else if (code[at] === ')' && --depth === 0) return at;
  }
  return undefined;
}

export function endOfStatement(code: string, from: number): number {
  const semicolon = code.indexOf(';', from);
  return semicolon < 0 ? code.length : semicolon;
}

function valueIn(read: SourceText, region: Range, missing: Missing): ConnectionValue {
  const raw = read.text.slice(region.from, region.to);
  const isEmpty = raw.trim() === '';
  const from = region.from + (isEmpty ? 0 : raw.length - raw.trimStart().length);
  const written = { from, to: isEmpty ? from : region.from + raw.trimEnd().length };
  const isOne = splitTopLevel(read.code, region, ',').length === 1 && !CONNECTION.test(read.code.slice(region.from, region.to));
  return { region, written, text: raw.trim(), isEmpty, isFinished: !missing.lacksBracket && isOne && isBalanced(read, region), ...missing };
}

/** In `.a (SW[)` the value goes on. */
function isBalanced({ code, text }: SourceText, { from, to }: Range): boolean {
  const count = (part: string, mark: string) => part.split(mark).length - 1;
  const areClosed = BRACKET_PAIRS.every(([opening, closing]) => count(code.slice(from, to), opening) === count(code.slice(from, to), closing));
  return areClosed && count(text.slice(from, to), '"') % 2 === 0;
}

/**
 * In `.b (⏎);` the `)` on a line of its own is the list's, and the value of `.b` lacks its
 * own: a list seldom ends without one, and a value seldom goes on to the next line.
 */
function withOwnBracket(read: SourceText, list: ConnectionList): ConnectionList {
  const last = list.connections[list.connections.length - 1];
  if (last === undefined || last.value.lacksBracket) return list;
  const { region } = last.value;
  // `text`, as a string is blank in `code`.
  const written = read.text.slice(region.from, region.to);
  const lastLine = written.split('\n').slice(1).pop();
  if (lastLine === undefined || lastLine.trim() !== '') return list;
  const ownRegion = { from: region.from, to: region.from + written.trimEnd().length };
  const value = valueIn(read, ownRegion, { lacksBracket: true, lacksComma: false });
  return { ...list, connections: [...list.connections.slice(0, -1), { ...last, value }], close: region.to, end: region.to + 1 };
}
