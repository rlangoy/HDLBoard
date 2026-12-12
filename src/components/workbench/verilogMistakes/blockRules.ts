// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Statements and blocks that do not fit together: a `;` after a header, a missing
 * `begin`, an `end` too many, an `if` outside `always`. Icarus reports these a line or
 * more after the cause, so the rules walk up from the reported line. Pure.
 */

import type { Advice } from '../diagnosticAdvice';
import { blockText, nameText } from './mistakeText';
import {
  adviceOn, adviceToInsert, codeAt, codeLineAbove, codeLineBelow, endOfCode, firstAdvice, isInModule, moduleCodeBefore, moduleStart,
  type MistakePlace, type MistakeRule, type SourceView,
} from './sourceView';

/** `LEDR[0] <= SW[0];` or `{c, s} = a + b;` alone on its line. */
const ASSIGNMENT = /^\s*(?:[A-Za-z_][\w$]*(?:\s*\[[^\]]*\])*|\{[^}]*\})\s*<?=(?!=)[^;]*;\s*$/;
const IF_HEADER = /^\s*(?:end\s+)?(?:else\s+)?if\s*\(.*\)\s*$/;
const ELSE = /^\s*else\b/;
const BEGIN = /^\s*begin\b/;
/** `always @(posedge clk)` or `initial`, without `begin` or a statement. */
const PROCEDURE_HEADER = /^\s*(?:(?<always>always)\s*@\s*(?:\*|\(.*\))|(?<initial>initial))\s*$/;
/** `2'b00: LEDR = 1;` or `2'b00:`, a complete line without `begin`. */
const CASE_ITEM = /^\s*[\w$'\s,]+:\s*(?!begin\b)(?:[^?;]*;)?\s*$/;
/** A header that its own `;` ends. Its parentheses may hold one more pair inside, so that `if (a) f(b);` does not fit. */
const ENDED_HEADER = /^\s*(?:(?:end\s+)?(?:else\s+)?(?<loop>if|for|while)\s*\((?:[^()]|\([^()]*\))*\)|(?<always>always)\s*@\s*(?:\*|\(.*\))|(?<else>else))\s*;\s*$/;
/** `always @(posedge clk); begin`, on one line. */
const ENDED_BEFORE_BLOCK = /(?<=\b(?<word>always|if)\s*(?:@\s*)?\([^()]*\)\s*);(?=\s*begin\b)/;
const BARE_STATEMENT = /(?<=^\s*)(?:if|case[xz]?|for|while)(?=\s*\()/;
/** Where such a statement is allowed, or means something else. */
const OTHER_CONTEXT = /\b(?:always\w*|initial|function|task|generate|genvar)\b|@/;

/** How far above a stray `else` its `if (...);` is looked for. */
const MAX_LINES_TO_IF = 5;

const countOf = (text: string, word: RegExp): number => [...text.matchAll(word)].length;

interface HeaderAbove {
  readonly line: number;
  /** The assignments between the header and the reported line. */
  readonly assignments: number;
}

/** The first line above `line` that is not an assignment. */
function headerAbove(view: SourceView, line: number): HeaderAbove | undefined {
  let assignments = 0;
  for (let above = codeLineAbove(view, line); above !== undefined; above = codeLineAbove(view, above)) {
    if (!ASSIGNMENT.test(codeAt(view, above))) return { line: above, assignments };
    assignments++;
  }
  return undefined;
}

/** The header word of a line like `always @(posedge clk);`. */
function endedHeader(text: string): string | undefined {
  const groups = ENDED_HEADER.exec(text)?.groups;
  return groups && (groups.loop ?? groups.always ?? groups.else);
}

/** The nearest line above, within `reach` lines of code, that its own `;` ends. */
function endedHeaderAbove(view: SourceView, line: number, reach: number): number | undefined {
  let above = codeLineAbove(view, line);
  for (let step = 0; above !== undefined && step < reach; step++) {
    if (endedHeader(codeAt(view, above)) !== undefined) return above;
    if (IF_HEADER.test(codeAt(view, above))) return undefined;
    above = codeLineAbove(view, above);
  }
  return undefined;
}

/** `always @(posedge clk);` followed by its block, or `if (a);` followed by its `else`. */
const semicolonAfterHeader: MistakeRule = (place) => {
  const { view, line } = place;
  const text = codeAt(view, line);
  if (!ELSE.test(text) && !BEGIN.test(text)) return undefined;
  const header = endedHeaderAbove(view, line, ELSE.test(text) ? MAX_LINES_TO_IF : 1);
  if (header === undefined) return undefined;
  const word = endedHeader(codeAt(view, header)) ?? 'if';
  return adviceToInsert(place, endOfCode(view, header), blockText.semicolonAfterHeader(word, header));
};

const semicolonBeforeBlock: MistakeRule = ({ view, line }) => {
  const found = ENDED_BEFORE_BLOCK.exec(codeAt(view, line));
  if (found?.groups === undefined) return undefined;
  return { headline: blockText.semicolonInHeader(found.groups.word), span: { start: found.index, end: found.index + 1 } };
};

/** `end;` and then `else`. */
const semicolonAfterEnd: MistakeRule = (place) => {
  const { view, line } = place;
  const above = codeLineAbove(view, line);
  if (above === undefined || !ELSE.test(codeAt(view, line)) || !/\bend\s*;\s*$/.test(codeAt(view, above))) return undefined;
  return adviceToInsert(place, endOfCode(view, above), blockText.semicolonAfterEnd(above));
};

/** The line of the innermost `begin` still open at `line`. */
function openBeginAbove(view: SourceView, line: number): number | undefined {
  let closed = 0;
  for (let above = line - 1; above >= moduleStart(view, line - 1); above--) {
    const text = codeAt(view, above);
    closed += countOf(text, /\bend\b/g) - countOf(text, /\bbegin\b/g);
    if (closed < 0) return above;
  }
  return undefined;
}

const IF_WORD = /\bif\b/;

/** `else` while the `begin` of its `if` is still open. */
const endMissingBeforeElse: MistakeRule = (place) => {
  const { view, line } = place;
  const begin = ELSE.test(codeAt(view, line)) ? openBeginAbove(view, line) : undefined;
  if (begin === undefined || !IF_WORD.test(codeAt(view, begin))) return undefined;
  // An `if` after that `begin` may be the one this `else` belongs to.
  if (view.code.slice(begin, line - 1).some((text) => IF_WORD.test(text))) return undefined;
  const index = codeAt(view, line).search(/\S/);
  return { headline: blockText.endBeforeElse(begin), insertionIndex: index };
};

const severalStatementsBeforeElse: MistakeRule = (place) => {
  const { view, line } = place;
  if (!ELSE.test(codeAt(view, line))) return undefined;
  const header = headerAbove(view, line);
  if (header === undefined || header.assignments < 2 || !IF_HEADER.test(codeAt(view, header.line))) return undefined;
  return adviceToInsert(place, endOfCode(view, header.line), blockText.elseNeedsBlock(header.line));
};

/** The word of a header that only one statement can follow. */
function openHeader(text: string): string | undefined {
  if (IF_HEADER.test(text)) return 'if';
  const groups = PROCEDURE_HEADER.exec(text)?.groups;
  return groups && (groups.always ?? groups.initial);
}

/** The second statement after an `always` or an `if` that has no `begin`. */
const secondStatement: MistakeRule = (place) => {
  const { view, line } = place;
  const header = ASSIGNMENT.test(codeAt(view, line)) ? headerAbove(view, line) : undefined;
  if (header === undefined || header.assignments === 0) return undefined;
  const word = openHeader(codeAt(view, header.line));
  if (word === undefined) return undefined;
  return adviceToInsert(place, endOfCode(view, header.line), blockText.headerNeedsBlock(word, header.line));
};

/** The second statement after a case value that has no `begin`. */
const secondCaseStatement: MistakeRule = (place) => {
  const { view, line } = place;
  const header = ASSIGNMENT.test(codeAt(view, line)) ? headerAbove(view, line) : undefined;
  if (header === undefined) return undefined;
  const text = codeAt(view, header.line);
  const isFirstStatement = header.assignments === 0 && !text.includes(';');
  if (isFirstStatement || !CASE_ITEM.test(text) || !/\bcase[xz]?\b/.test(moduleCodeBefore(view, header.line))) return undefined;
  return adviceToInsert(place, { line: header.line, index: text.indexOf(':') + 1 }, blockText.caseNeedsBlock(header.line));
};

/**
 * `if`, `case` or a loop straight in the module. Icarus takes it for a `generate` and
 * rejects the first assignment or case value in it, so that line must be one of those.
 */
const outsideAlways: MistakeRule = (place) => {
  const { view, line } = place;
  if (!isInModule(view, line) || OTHER_CONTEXT.test(moduleCodeBefore(view, line + 1))) return undefined;
  const text = codeAt(view, line);
  if (![ASSIGNMENT, CASE_ITEM, BARE_STATEMENT].some((shape) => shape.test(text))) return undefined;
  for (let at = moduleStart(view, line); at <= line; at++) {
    const found = BARE_STATEMENT.exec(codeAt(view, at));
    if (found !== null) return adviceOn(place, at, { headline: blockText.outsideAlways(found[0]), span: { start: found.index, end: found.index + found[0].length } });
  }
  return undefined;
};

const isInsideBlock = (view: SourceView, line: number): boolean => {
  const before = moduleCodeBefore(view, line);
  return countOf(before, /\bbegin\b/g) > countOf(before, /\bend\b/g);
};

/** `wire t;` after `begin`; in a `generate` block that is allowed. */
const netInBlock: MistakeRule = ({ view, line }) => {
  if (!/^\s*wire\b/.test(codeAt(view, line)) || !isInsideBlock(view, line)) return undefined;
  return /\bgenerate\b/.test(moduleCodeBefore(view, line)) ? undefined : { headline: nameText.declarationInBlock() };
};

/** An `end` when every `begin` is closed already. */
const strayEnd: MistakeRule = ({ view, line }) => {
  const found = /(?<=^\s*)end\b/.exec(codeAt(view, line));
  if (found === null || !isInModule(view, line) || isInsideBlock(view, line)) return undefined;
  const endsTheFile = codeLineBelow(view, line) === undefined;
  return { headline: endsTheFile ? blockText.moduleEnd() : blockText.extraEnd(), span: { start: found.index, end: found.index + 'end'.length } };
};

/** The rest of the file is inside a comment, so nothing else about it can be right. */
export const openCommentAdvice: MistakeRule = ({ view, line }) => {
  const { openComment } = view;
  if (openComment === undefined || line <= openComment) return undefined;
  return { headline: blockText.openComment(openComment), relatedLine: openComment };
};

const RULES: readonly MistakeRule[] = [
  semicolonBeforeBlock, semicolonAfterHeader, semicolonAfterEnd, severalStatementsBeforeElse, endMissingBeforeElse,
  secondStatement, secondCaseStatement, outsideAlways, netInBlock, strayEnd,
];

export function blockAdvice(place: MistakePlace): Advice | undefined {
  return firstAdvice(RULES, place);
}
