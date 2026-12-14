// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The names the connections of an instance can use: those its module, and the generate
 * blocks around it, declare above it (docs/impl_verilog_instance_completion.md § 6). Icarus
 * refuses a name declared further down. Pure.
 */

import { matchingClose } from '../symbols/analysis';
import { cellAtCaret } from '../symbols/caretPosition';
import { sourceTokens, type SourceToken } from '../symbols/sourceTokens';
import { analyzeVerilog } from '../symbols/verilogSymbols';
import { cachedByText } from '../textCache';
import { declaredNameIndices } from '../verilogDeclaredNames';
import { tokenizeVerilog, VERILOG_TYPES } from '../verilogHighlight';
import type { PortDirection } from '../verilogPorts';

/** What a name stands for, and so what may be connected to it. */
export type Storage = 'net' | 'variable' | 'constant';

export interface DeclaredName {
  readonly name: string;
  /** Of a port of the module. */
  readonly direction: PortDirection | undefined;
  readonly storage: Storage;
  /** `wire`, `reg`, `localparam integer`, …, as declared last. */
  readonly keyword: string;
  /** `3:0`; `undefined` for a single bit, and a constant without one. */
  readonly range: string | undefined;
  /** A constant's value, its words without the space between them. */
  readonly value: string | undefined;
  /** An array of words, a `real`: no port takes the whole of it. */
  readonly isConnectable: boolean;
}

const DIRECTIONS: ReadonlySet<string> = new Set<PortDirection>(['input', 'output', 'inout']);
const CONSTANTS: ReadonlySet<string> = new Set(['parameter', 'localparam', 'genvar']);
const VARIABLES: ReadonlySet<string> = new Set(['reg', 'logic', 'integer', 'time', 'real', 'realtime']);
/** Not bits, more of them than a port has, or a value only inside its own loop. */
const NOT_CONNECTABLE: ReadonlySet<string> = new Set(['time', 'real', 'realtime', 'genvar']);
const FILE_SCOPE = 0;
const VALUE_END: ReadonlySet<string> = new Set([',', ';', ')']);
const OPENING: ReadonlySet<string> = new Set(['(', '[', '{']);
const CLOSING: ReadonlySet<string> = new Set([')', ']', '}']);

const analysisOf = cachedByText((code) => {
  const tokens = sourceTokens(tokenizeVerilog(code.split('\n')));
  return { tokens, analysis: analyzeVerilog(tokens) };
});

/**
 * `code`: the file with its comments and strings blanked; `offset`: where the instance starts.
 * The innermost and latest declaration of a name counts.
 */
export function namesAt(code: string, offset: number): DeclaredName[] {
  const { tokens, analysis } = analysisOf(code);
  const instance = tokenFrom(tokens, cellAtCaret(code, offset));
  // Not the scope of the word in front of it: an `end` belongs to the block it ends.
  const visible = scopesAround(analysis.scopeParents, analysis.tokenScopes[instance] ?? FILE_SCOPE);
  const names = new Map<string, DeclaredName & { readonly scope: number }>();
  for (let at = 0; at < instance; at++) {
    const scope = analysis.tokenScopes[at];
    if (!visible.has(scope)) continue;
    for (const declared of declaredAt(tokens, at)) names.set(declared.name, { ...mergedWith(names.get(declared.name), declared, scope), scope });
  }
  return [...names.values()];
}

function tokenFrom(tokens: readonly SourceToken[], cell: { readonly line: number; readonly offset: number }): number {
  const found = tokens.findIndex(({ line, start }) => line > cell.line || (line === cell.line && start >= cell.offset));
  return found < 0 ? tokens.length : found;
}

/** `scope` and those around it, but for the file: a module does not see another's names. */
function scopesAround(parents: readonly number[], scope: number): ReadonlySet<number> {
  const around = new Set<number>();
  for (let at = scope; at > FILE_SCOPE; at = parents[at]) around.add(at);
  return around;
}

/** `output [3:0] q; reg [3:0] q;` and `input wire a` declare one name with two words. */
function mergedWith(earlier: (DeclaredName & { readonly scope: number }) | undefined, later: DeclaredName, scope: number): DeclaredName {
  if (earlier === undefined || earlier.scope !== scope) return later;
  return {
    ...later,
    direction: later.direction ?? earlier.direction,
    // A direction alone makes a net, unless another word says otherwise.
    storage: DIRECTIONS.has(later.keyword) ? earlier.storage : later.storage,
    range: later.range ?? earlier.range,
    isConnectable: later.isConnectable && earlier.isConnectable,
  };
}

/** What the declaring word at `at` declares. */
function declaredAt(tokens: readonly SourceToken[], at: number): DeclaredName[] {
  const keyword = tokens[at].text;
  if (!DIRECTIONS.has(keyword) && !CONSTANTS.has(keyword) && !VERILOG_TYPES.has(keyword) && keyword !== 'logic') return [];
  if (isOnlyType(tokens, at)) return [];
  const names = declaredNameIndices(tokens, at);
  const type = constantType(keyword, tokens[at + 1]?.text);
  const ranges = rangesBetween(tokens, at, names[0] ?? at);
  return names.map((index) => ({
    name: tokens[index].text,
    direction: DIRECTIONS.has(keyword) ? (keyword as PortDirection) : undefined,
    storage: storageOf(keyword),
    keyword: type === undefined ? keyword : `${keyword} ${type}`,
    range: ranges[0],
    value: CONSTANTS.has(keyword) ? valueAfter(tokens, index) : undefined,
    isConnectable: ranges.length <= 1 && tokens[index + 1]?.text !== '[' && !NOT_CONNECTABLE.has(type ?? keyword),
  }));
}

/** `integer` in `localparam integer N`. */
function constantType(keyword: string, next: string | undefined): string | undefined {
  return CONSTANTS.has(keyword) && next !== undefined && VARIABLES.has(next) ? next : undefined;
}

/** In `localparam integer N` the word before declares it, and in `function integer f` it is what `f` returns. */
function isOnlyType(tokens: readonly SourceToken[], at: number): boolean {
  const before = tokens[at - 1]?.text;
  return CONSTANTS.has(before) || before === 'function' || (before === 'automatic' && tokens[at - 2]?.text === 'function');
}

function storageOf(keyword: string): Storage {
  if (CONSTANTS.has(keyword)) return 'constant';
  return VARIABLES.has(keyword) ? 'variable' : 'net';
}

/** The text in each `[ … ]` between the declaring word and its first name. */
function rangesBetween(tokens: readonly SourceToken[], from: number, to: number): string[] {
  const ranges: string[] = [];
  for (let at = from + 1; at < to; at++) {
    if (tokens[at].text !== '[') continue;
    const close = matchingClose(tokens, at, '[', ']');
    ranges.push(tokens.slice(at + 1, close).map(({ text }) => text).join(''));
    at = close;
  }
  return ranges;
}

/** `N + 1` in `K = N + 1;`. */
function valueAfter(tokens: readonly SourceToken[], name: number): string | undefined {
  if (tokens[name + 1]?.text !== '=') return undefined;
  const from = name + 2;
  let at = from;
  for (let depth = 0; at < tokens.length; at++) {
    const { text } = tokens[at];
    if (depth === 0 && VALUE_END.has(text)) break;
    if (OPENING.has(text)) depth++;
    else if (CLOSING.has(text)) depth--;
  }
  return tokens.slice(from, at).map(({ text }) => text).join('');
}
