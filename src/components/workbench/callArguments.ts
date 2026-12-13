// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The arguments of the calls and port maps on a line of VHDL: `l10` in `f(l10)`, for the
 * first parameter of `f`, and in `port map (a => l10)`, for the port `a`. Found by
 * pattern: whether `f` is a function, or an array, is for the reader to look up
 * (formalLookup.ts). Pure.
 */

import { closedStatements, pieceOnLine, type Extent, type StatementText } from './statementText';
import type { InterfaceOwner } from './vhdlDeclarations';
import { closingParenthesis, topLevelMatches, type Piece } from './vhdlExpression';
import { isReservedWord } from './vhdlWords';

/** What the arguments go to. */
export type Callee = InterfaceOwner;

/** A parameter or port, by its name (`a => l10`) or its place in the list, from 0. */
export type FormalName = string | number;

export interface CallArgument {
  readonly callee: Callee;
  readonly formal: FormalName;
  /** On the line asked for. */
  readonly value: Piece;
  /** Where the value ends is on the line: none of it is on the next. */
  readonly isComplete: boolean;
  /** `a => l10`, when it is written by name and all on this line. */
  readonly association?: Piece;
  /**
   * The design reads it as it starts, and a check of it that fails names this line: in a port
   * map, or on the first line of a statement without a choice. A process may never read it.
   */
  readonly isReadAtStart: boolean;
}

const OPENING = /\b(?<name>\w+)\s*\(/g;
const PORT_MAP = /\bport\s+map\s*\($/i;
/** `u1 : entity work.sub`; without `entity`, `sub` is a component. */
const INSTANCE = /\b\w+\s*:\s*(?:(?<entity>entity)\s+\w+\.|component\s+)?(?<unit>\w+)(?:\s*\(\s*\w+\s*\))?\s*(?:generic|port)\s+map\b/gi;
/** `work.tools.f(`: which `f` is meant, the names in front say, and they are not looked up. */
const QUALIFIED = /\.\s*\w+\s*\($/;
const NAMED = /^\s*(?<formal>\w+)\s*=>/;
const ARROW = /=>/;

/** What is called by the `name(` that ends at `open`, its parenthesis; undefined for `if (`, `generic map (` and `work.tools.f(`. */
function calleeAt(shape: string, name: string, open: number): Callee | undefined {
  const before = shape.slice(0, open + 1);
  if (!PORT_MAP.test(before)) return isReservedWord(name) || QUALIFIED.test(before) ? undefined : { kind: 'subprogram', name };
  const instance = [...before.matchAll(INSTANCE)].pop()?.groups;
  return instance && { kind: instance.entity === undefined ? 'component' : 'entity', name: instance.unit };
}

/** The items between the parentheses at `open` and `close`, split at their commas. */
function itemsBetween(shape: string, open: number, close: number): Extent[] {
  const first = open + 1;
  const commas = topLevelMatches(shape.slice(first, close), /,/).map((match) => first + match.index);
  return [...commas, close].map((end, i) => ({ start: i === 0 ? first : commas[i - 1] + 1, end }));
}

/** The parameter an item is for, and where its value starts; undefined for one part of it: `a(0) => x`. */
function formalOf(item: string, position: number): { readonly formal: FormalName; readonly valueAt: number } | undefined {
  const named = NAMED.exec(item);
  if (named?.groups) return { formal: named.groups.formal, valueAt: named[0].length };
  return topLevelMatches(item, ARROW).length === 0 ? { formal: position, valueAt: 0 } : undefined;
}

const CHOICE = /\b(?:when|select|if|case)\b/i;
/** What may be in front of the statement itself: the `begin` of the architecture, on the line before. */
const BEFORE_STATEMENT = /^[\s\S]*\bbegin\b/i;

/** Whether nothing decides if the statement reads what is at `start`, and it is on the statement's first line. */
function isOnFirstLine(shape: string, start: number): boolean {
  const before = shape.slice(0, start).replace(BEFORE_STATEMENT, '');
  return !before.trimStart().includes('\n') && !CHOICE.test(shape);
}

/** The whole of `a => l10` as a piece of the line. */
function associationOf(statement: StatementText, item: Extent, formal: FormalName): Piece | undefined {
  const written = typeof formal === 'string' ? pieceOnLine(statement, item) : undefined;
  return written?.isWhole ? written.piece : undefined;
}

function argumentsIn(statement: StatementText): CallArgument[] {
  const { shape } = statement;
  return [...shape.matchAll(OPENING)].flatMap((match) => {
    const open = match.index + match[0].length - 1;
    const close = closingParenthesis(shape, open);
    const callee = calleeAt(shape, match.groups?.name ?? '', open);
    if (close === undefined || callee === undefined) return [];
    return itemsBetween(shape, open, close).flatMap(({ start, end }, position) => {
      const associated = formalOf(shape.slice(start, end), position);
      if (associated === undefined) return [];
      const value = pieceOnLine(statement, { start: start + associated.valueAt, end });
      if (value === undefined) return [];
      const association = associationOf(statement, { start, end }, associated.formal);
      const isReadAtStart = callee.kind !== 'subprogram' || isOnFirstLine(shape, start);
      return [{ callee, formal: associated.formal, value: value.piece, isComplete: value.isWhole, association, isReadAtStart }];
    });
  });
}

/** Every argument that starts on 1-based `line`, the outer call's before those of a call in it. */
export function argumentsOn(lines: readonly string[], line: number): CallArgument[] {
  return closedStatements(lines, line).flatMap(argumentsIn);
}
