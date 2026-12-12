// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** One statement on one line with a part missing: a bracket, an operator, a `;` or a value. Pure. */

import type { Advice } from '../diagnosticAdvice';
import { isVerilogReservedWord } from '../verilogWords';
import { statementText } from './mistakeText';
import { codeAt, endOfCode, firstAdvice, type MistakePlace, type MistakeRule } from './sourceView';

/** A statement that starts and ends on its line, so its brackets must match there. */
const WHOLE_STATEMENT = /^\s*(?:(?:assign|if|else|case[xz]?|for|while|end)\b|[A-Za-z_][\w$]*\s*(?:\[|<?=)).*(?:;|\bbegin)\s*$/;
/** A header whose statement is on the next line. One that ends in an operator or a comma goes on there itself. */
const WHOLE_HEADER = /^\s*(?:always|(?:else\s+)?if|case[xz]?|for|while)\b.*[\w$\])}](?<!\bor)\s*$/;
const BRACKET_PAIRS: readonly (readonly [opening: string, closing: string])[] = [['(', ')'], ['[', ']'], ['{', '}']];

const countOf = (text: string, character: string): number => text.split(character).length - 1;

const unbalancedBrackets: MistakeRule = ({ view, line }) => {
  const text = codeAt(view, line);
  if (!WHOLE_STATEMENT.test(text) && !WHOLE_HEADER.test(text)) return undefined;
  for (const [opening, closing] of BRACKET_PAIRS) {
    const missing = countOf(text, opening) - countOf(text, closing);
    if (missing > 0) return { headline: statementText.missingBracket(opening, closing), insertionIndex: endOfStatement(text) };
    if (missing < 0) return { headline: statementText.extraBracket(opening, closing), insertionIndex: text.lastIndexOf(closing) };
  }
  return undefined;
};

/** Before the `;` or `begin` that ends the line, when one does. */
const endOfStatement = (text: string): number => text.search(/\s*(?:;|\bbegin|$)\s*$/);

/** `assign LEDR SW;` */
const missingEquals: MistakeRule = ({ view, line }) => {
  const found = /(?<=\b(?:assign|localparam|parameter)\s+)[A-Za-z_]\w*(?:\s*\[[^\]]*\])?(?=\s+[\w(~{])(?!\s+\[)/.exec(codeAt(view, line));
  if (found === null || isVerilogReservedWord(found[0].replace(/\W.*/, ''))) return undefined;
  return { headline: statementText.missingEquals(found[0]), insertionIndex: found.index + found[0].length };
};

/** `if (a) x = 1 else x = 0;` */
const missingSemicolon: MistakeRule = ({ view, line }) => {
  const found = /(?<=[\w\]]\s*<?=(?!=)[^;]*[\w\])}])(?<!\bbegin)\s+(?<word>end|else)\b/.exec(codeAt(view, line));
  return found?.groups && { headline: statementText.missingSemicolonBefore(found.groups.word), insertionIndex: found.index };
};

/** `SW[0] ? 1;` */
const missingElseValue: MistakeRule = ({ view, line }) => {
  const found = /\?[^:;]*(?=;)/.exec(codeAt(view, line));
  return found === null ? undefined : { headline: statementText.missingElseValue(), insertionIndex: found.index + found[0].trimEnd().length };
};

const OPERAND = String.raw`(?:\d+\s*)?'[bodh][\da-f_xz]+|[\w$]+(?:\[[^\]]*\])?`;
const TWO_OPERANDS = new RegExp(String.raw`(?<=[=(,{][^;]*?)(?<![\w$'\]])(?<left>${OPERAND})\s+(?<right>${OPERAND})`, 'gi');

/** `{SW[4:0] SW[9:5]}`: two values with nothing between them. */
const missingOperator: MistakeRule = ({ view, line }) => {
  for (const { index, groups } of codeAt(view, line).matchAll(TWO_OPERANDS)) {
    if (groups === undefined || [groups.left, groups.right].some(isVerilogReservedWord)) continue;
    return { headline: statementText.missingOperator(groups.left, groups.right), insertionIndex: index + groups.left.length };
  }
  return undefined;
};

/** `SW + ;` */
const missingValue: MistakeRule = ({ view, line }) => {
  const found = /(?<operator>&&|\|\||<<|>>|[=!<>]=|[-+*/%&|^~!<>=])\s*;/.exec(codeAt(view, line));
  return found?.groups && { headline: statementText.missingValue(found.groups.operator), insertionIndex: found.index + found.groups.operator.length };
};

const wordAfterCase: MistakeRule = ({ view, line }) => {
  const found = /(?<=^\s*case[xz]?\s*\(.*\)\s*)(?:;|begin\b)(?=\s*$)/.exec(codeAt(view, line));
  return found === null ? undefined : { headline: statementText.afterCaseHeader(found[0]), span: { start: found.index, end: endOfCode(view, line).index } };
};

const RULES: readonly MistakeRule[] = [wordAfterCase, missingEquals, missingSemicolon, unbalancedBrackets, missingElseValue, missingValue, missingOperator];

export function statementAdvice(place: MistakePlace): Advice | undefined {
  return firstAdvice(RULES, place);
}
