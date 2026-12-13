// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The values a statement assigns, wherever they are written: `LEDR <= a when s = '1'
 * else b;` assigns two, `with s select LEDR <= a when '1', b when others;` too, and `b`
 * may be on a later line than its target. GHDL's column points at one of them; a run's
 * failed check names only their line. Read by pattern. Pure.
 */

import { closedStatements, type StatementText } from './statementText';
import { topLevelMatches, type AssignmentOperator, type Piece, type ValueAssignment } from './vhdlExpression';
import { isReservedWord } from './vhdlWords';

/** One value of an assignment, on one line. */
export interface AssignedValue extends ValueAssignment {
  /** The statement assigns nothing else: the value needs no condition to be assigned. */
  readonly isOnlyValue: boolean;
  /** The value is all that is between `<=` and `;`. */
  readonly endsStatement: boolean;
}

/**
 * What may stand between the end of the statement before and an assignment's target: the
 * start of a block, `else`, a case choice, a label, and `with … select`.
 */
const BEFORE_TARGET =
  /^(?:[\s\S]*\b(?:begin|then|loop|generate|is)\b)?\s*(?:else\b\s*)?(?:when\b[\s\S]*?=>\s*)?(?:\w+\s*:(?!=)\s*)?(?:with\b[\s\S]*?\bselect\b\s*\??\s*)?/i;
const TARGET = /^(?<target>\w+(?:\s*\([\s\S]*?\))?)\s*(?<operator><=|:=)/;
/** What ends a value, or the condition, choice or delay after one. */
const SEPARATOR = /\bwhen\b|\belse\b|\bafter\b|,/i;
const CONDITION = /\bwhen\b/i;
/** After these comes a value; after `when` and `after` something else. */
const BEFORE_VALUE: ReadonlySet<string> = new Set(['else', ',']);

interface Target {
  readonly text: string;
  /** Where it starts, in the statement. */
  readonly start: number;
  readonly operator: AssignmentOperator;
  /** Where the values start, in the statement. */
  readonly end: number;
}

/** Offsets in a statement, end exclusive. */
interface Extent {
  readonly start: number;
  readonly end: number;
}

function targetOf({ text, shape }: StatementText): Target | undefined {
  const start = BEFORE_TARGET.exec(shape)?.[0].length ?? 0;
  const match = TARGET.exec(shape.slice(start));
  if (!match?.groups) return undefined;
  const { target, operator } = match.groups;
  return { text: text.slice(start, start + target.length), start, operator: operator as AssignmentOperator, end: start + match[0].length };
}

/** The parts of `shape` from `start` that are values, not conditions, choices or delays. */
function valueExtents(shape: string, start: number): Extent[] {
  const extents: Extent[] = [];
  let valueStart: number | undefined = start;
  for (const match of topLevelMatches(shape.slice(start), SEPARATOR)) {
    const at = start + match.index;
    if (valueStart !== undefined) extents.push({ start: valueStart, end: at });
    valueStart = BEFORE_VALUE.has(match[0].toLowerCase()) ? at + match[0].length : undefined;
  }
  if (valueStart !== undefined) extents.push({ start: valueStart, end: shape.length });
  return extents;
}

/** A value without the blanks and comments around it, as a piece of its line; undefined when it starts on another line. */
function pieceOnLine({ text, shape, lineStart }: StatementText, { start, end }: Extent): { readonly piece: Piece; readonly isWhole: boolean } | undefined {
  const written = shape.slice(start, end);
  const first = start + written.length - written.trimStart().length;
  const last = start + written.trimEnd().length;
  const isOnLine = first >= lineStart && first < last && !shape.slice(Math.max(lineStart, 0), first).includes('\n');
  if (!isOnLine) return undefined;
  const lineEnd = shape.indexOf('\n', first);
  const isWhole = lineEnd < 0 || last <= lineEnd;
  const stop = isWhole ? last : first + shape.slice(first, lineEnd).trimEnd().length;
  return { piece: { text: text.slice(first, stop), start: first - lineStart, end: stop - lineStart }, isWhole };
}

function valuesOf(statement: StatementText): AssignedValue[] {
  const target = targetOf(statement);
  const targetName = /^\w+/.exec(target?.text ?? '')?.[0];
  if (target === undefined || targetName === undefined || isReservedWord(targetName)) return [];
  const { shape } = statement;
  const extents = valueExtents(shape, target.end);
  const isOnlyValue = extents.length === 1 && topLevelMatches(shape.slice(target.end), CONDITION).length === 0;
  return extents.flatMap((extent) => {
    const value = pieceOnLine(statement, extent);
    if (value === undefined) return [];
    const endsStatement = extents.length === 1 && extent.end === shape.length;
    const assigned = { target: { text: target.text, start: target.start - statement.lineStart }, targetName, operator: target.operator, value: value.piece };
    return [{ ...assigned, isComplete: value.isWhole, isOnlyValue, endsStatement }];
  });
}

/** Every value that a statement with its `;` assigns and that starts on 1-based `line`. */
export function assignedValuesOn(lines: readonly string[], line: number): AssignedValue[] {
  return closedStatements(lines, line).flatMap(valuesOf);
}

/** The value on 1-based `line` that the 0-based `caret` is in. */
export function assignedValueAt(lines: readonly string[], line: number, caret: number): AssignedValue | undefined {
  return assignedValuesOn(lines, line).find(({ value }) => value.start <= caret && caret < value.end);
}
