// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The generics and ports of every VHDL entity or component declaration in a file, each declaration as
 * written: its group of names, its mode, its subtype and its default value. Read
 * by pattern from the blanked source, like the testbench detector's units
 * (tbDetect/designUnits.ts). The testbench template (testbenchTemplate/vhdlInterface.ts),
 * the component completion (componentCompletion/) and the port map completion
 * (portMapCompletion/) start from here. An entity with a declaration that is not `names : [mode] subtype [:= value]`, or
 * a clause still missing its `(`, `)` or `;`, is left out rather than read in part. Pure.
 */

import { isBlank, splitTopLevel, wordsOf, type Range, type SourceText } from './testbenchTemplate/sourceText';

/** One `names : [mode] subtype [:= value]` of an interface list. */
export interface InterfaceDeclaration {
  readonly names: readonly string[];
  /** Lower case; `undefined` when none is written. */
  readonly mode: string | undefined;
  readonly subtype: string;
  readonly value: string | undefined;
}

export interface EntityInterface {
  /** As written. */
  readonly name: string;
  /** Where its `entity` or `component` keyword is in the source. */
  readonly start: number;
  readonly generics: readonly InterfaceDeclaration[];
  readonly ports: readonly InterfaceDeclaration[];
}

const ENTITY_HEADER = /\bentity\s+(\w+)\s+is\b/gi;
/** `component x`, with or without `is`: not the instance `u : component x`, nor the name after `end component`. */
const COMPONENT_HEADER = /(?<!:\s*|\bend\s+)\bcomponent\s+(\w+)(?:\s+is\b)?/gi;
const MODE = /^(in|out|inout|buffer|linkage)\b\s*/i;

/** A `generic ( … )` or `port ( … )` clause: what is inside the brackets, and where the clause ends. */
interface Clause {
  readonly list: Range;
  readonly end: number;
  /** False while its `(`, `)` or `;` is still missing. */
  readonly complete: boolean;
}

/** Every entity of the source whose interface reads in full, in the order they are written. */
export function entityInterfaces(read: SourceText): EntityInterface[] {
  return interfacesAfter(read, ENTITY_HEADER);
}

/** Every component declaration of the source whose interface reads in full, in the order they are written. */
export function componentInterfaces(read: SourceText): EntityInterface[] {
  return interfacesAfter(read, COMPONENT_HEADER);
}

function interfacesAfter(read: SourceText, unitHeader: RegExp): EntityInterface[] {
  return [...read.code.matchAll(unitHeader)].flatMap((header) => {
    const entity = entityAt(read, header.index, header[0].length);
    return entity === undefined ? [] : [{ ...entity, name: header[1] }];
  });
}

/** The interface of the entity whose header starts at `start` and is `length` long. */
function entityAt(read: SourceText, start: number, length: number): Omit<EntityInterface, 'name'> | undefined {
  const afterHeader = start + length;
  const genericClause = clauseAt(read.code, afterHeader, 'generic');
  const portClause = clauseAt(read.code, genericClause?.end ?? afterHeader, 'port');
  const generics = clauseDeclarations(read, genericClause);
  const ports = clauseDeclarations(read, portClause);
  return generics && ports && { start, generics, ports };
}

/** A clause's declarations: none without a clause; `undefined` when it is unfinished or one does not read. */
function clauseDeclarations(read: SourceText, clause: Clause | undefined): InterfaceDeclaration[] | undefined {
  if (clause === undefined) return [];
  return clause.complete ? declarationsIn(read, clause.list) : undefined;
}

/** The `keyword ( … );` clause that starts at `at`, after white space, if there is one. */
function clauseAt(code: string, at: number, keyword: 'generic' | 'port'): Clause | undefined {
  const start = new RegExp(`^\\s*${keyword}\\b\\s*(\\()?`, 'i').exec(code.slice(at));
  if (!start) return undefined;
  if (start[1] === undefined) return { list: { from: at, to: at }, end: at, complete: false };
  const open = at + start[0].length - 1;
  const close = closingBracket(code, open);
  if (close === undefined) return { list: { from: open + 1, to: code.length }, end: code.length, complete: false };
  const semicolon = /^\s*;/.exec(code.slice(close + 1));
  const end = close + 1 + (semicolon?.[0].length ?? 0);
  return { list: { from: open + 1, to: close }, end, complete: semicolon !== null };
}

/** Where the `)` that matches the `(` at `open` is; `undefined` when it is missing. */
function closingBracket(code: string, open: number): number | undefined {
  let depth = 0;
  for (let at = open; at < code.length; at++) {
    if (code[at] === '(') depth++;
    else if (code[at] === ')' && --depth === 0) return at;
  }
  return undefined;
}

/** Each declaration of an interface list; `undefined` when one does not read. */
function declarationsIn(read: SourceText, list: Range): InterfaceDeclaration[] | undefined {
  const declarations: InterfaceDeclaration[] = [];
  for (const part of splitTopLevel(read.code, list, ';')) {
    if (isBlank(read.code, part)) continue;
    const declaration = readDeclaration(read, part);
    if (declaration === undefined) return undefined;
    declarations.push(declaration);
  }
  return declarations;
}

function readDeclaration(read: SourceText, range: Range): InterfaceDeclaration | undefined {
  const code = read.code.slice(range.from, range.to);
  const colon = code.search(/:(?!=)/);
  if (colon < 0) return undefined;
  const assign = code.indexOf(':=', colon);
  const typeEnd = assign < 0 ? code.length : assign;
  const names = namesBefore(code, colon);
  const typed = modeAndSubtype(read, { from: range.from + colon + 1, to: range.from + typeEnd });
  if (names === undefined || typed === undefined) return undefined;
  const value = assign < 0 ? undefined : wordsOf(read.text, { from: range.from + assign + 2, to: range.to });
  return { names, ...typed, value };
}

/** The names before the declaration's `:`, a `signal` or `constant` in front of them left out. */
function namesBefore(code: string, colon: number): string[] | undefined {
  const names = code.slice(0, colon).replace(/^\s*(?:signal|constant)\s+/i, '').split(',').map((name) => name.trim());
  return names.every((name) => /^[A-Za-z]\w*$/.test(name)) ? names : undefined;
}

function modeAndSubtype(read: SourceText, range: Range): Pick<InterfaceDeclaration, 'mode' | 'subtype'> | undefined {
  const words = wordsOf(read.text, range);
  const mode = MODE.exec(words);
  const subtype = words.slice(mode?.[0].length ?? 0);
  return subtype === '' ? undefined : { mode: mode?.[1].toLowerCase(), subtype };
}
