// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on an operator whose two sides have different numbers of bits, which the
 * IEEE library checks only at run time: `SW(6 downto 0) and SW(9 downto 5)` is analysed
 * without a word, and the run stops in std_logic_1164 with `arguments of overloaded
 * 'and' operator are not of the same length`. GHDL names the library's line and the
 * statement that ran it (libraryCheck.ts places the message); this reads the
 * operator and its two sides from the line. Measured on GHDL 6.0.0
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.7). Pure.
 */

import type { Advice } from './diagnosticAdvice';
import { libraryText } from './diagnosticText';
import { typeOfExpression, typeOfValue, type ValuePlace } from './operationTypes';
import type { CheckedFile } from './rangeAdvice';
import { closingParenthesis, codeShape, withoutOuterParentheses } from './vhdlExpression';
import { tokenizeVhdlLine } from './vhdlHighlight';
import { lengthCheckOperator, MATCHING_OPERATORS } from './libraryMessages';
import { LOGICAL_OPERATORS, parseOperations, type Expression } from './vhdlOperations';

/** One use of the operator on a line whose two sides certainly differ in width; offsets into the line. */
export interface LengthMismatch {
  readonly left: string;
  readonly leftBits: number;
  readonly right: string;
  readonly rightBits: number;
  readonly start: number;
  readonly end: number;
}

/**
 * Where a line's values are cut apart: an assignment, a condition, a choice, an
 * argument. A matching operator is a cut too, and kept, so its two sides are read.
 */
const VALUE_BOUNDARY = /\?\/=|\?<=|\?>=|\?=|\?<|\?>|<=|:=|=>|;|,|\b(?:when|else|elsif|if|then|select|with|return|until|report|severity|assert|while|case|is)\b/gi;

interface Piece {
  readonly text: string;
  readonly start: number;
}

/** The line cut at every boundary outside parentheses, each piece with the boundary after it. */
function valuePieces(shape: string, text: string, offset: number): { readonly piece: Piece; readonly cut: string }[] {
  const pieces: { piece: Piece; cut: string }[] = [];
  let depth = 0;
  let start = 0;
  const depthAt = [...shape].map((char) => {
    if (char === ')') depth--;
    const here = depth;
    if (char === '(') depth++;
    return here;
  });
  for (const match of shape.matchAll(VALUE_BOUNDARY)) {
    if (depthAt[match.index] !== 0) continue;
    pieces.push({ piece: { text: text.slice(start, match.index), start: offset + start }, cut: match[0].toLowerCase() });
    start = match.index + match[0].length;
  }
  pieces.push({ piece: { text: text.slice(start), start: offset + start }, cut: '' });
  return pieces;
}

function bitsOf(text: string, place: ValuePlace): number | undefined {
  return typeOfValue(text.trim(), place)?.bits;
}

/** `piece` without the spaces around it, its offset moved past those in front. */
function trimmed(piece: Piece): Piece {
  const leading = piece.text.length - piece.text.trimStart().length;
  return { text: piece.text.trim(), start: piece.start + leading };
}

/** Each use of `operator` in `text` (part of a line at `offset`) whose sides differ, inside calls' arguments too. */
function mismatchesIn(text: string, offset: number, operator: string, place: ValuePlace): LengthMismatch[] {
  const shape = codeShape(text);
  const found: LengthMismatch[] = [];
  const pieces = valuePieces(shape, text, offset);
  pieces.forEach(({ piece, cut }, i) => {
    const next = pieces[i + 1]?.piece;
    if (cut === operator && MATCHING_OPERATORS.has(operator) && next !== undefined) {
      const [left, right] = [trimmed(piece), trimmed(next)];
      const [leftBits, rightBits] = [bitsOf(left.text, place), bitsOf(right.text, place)];
      if (leftBits !== undefined && rightBits !== undefined && leftBits !== rightBits) {
        found.push({ left: withoutOuterParentheses(left.text), leftBits, right: withoutOuterParentheses(right.text), rightBits, start: left.start, end: right.start + right.text.length });
      }
    }
    if (LOGICAL_OPERATORS.has(operator)) found.push(...logicalMismatches(trimmed(piece), operator, place));
  });
  return found.concat(insideParentheses(text, shape, offset, operator, place));
}

/** The operations of one value, read as a tree. */
function logicalMismatches(piece: Piece, operator: string, place: ValuePlace): LengthMismatch[] {
  const tree = piece.text === '' ? undefined : parseOperations(piece.text);
  if (tree === undefined) return [];
  const found: LengthMismatch[] = [];
  const visit = (node: Expression): void => {
    if (node.kind !== 'operation') return;
    node.operands.forEach(visit);
    if (node.operator !== operator || node.operands.length !== 2) return;
    const [left, right] = node.operands;
    const leftBits = typeOfExpression(left, piece.text, place)?.bits;
    const rightBits = typeOfExpression(right, piece.text, place)?.bits;
    if (leftBits === undefined || rightBits === undefined || leftBits === rightBits) return;
    found.push({
      left: withoutOuterParentheses(piece.text.slice(left.start, left.end)),
      leftBits,
      right: withoutOuterParentheses(piece.text.slice(right.start, right.end)),
      rightBits,
      // From its left side to its right, without parentheses around it: the same
      // operation read again inside them (insideParentheses) is then the same one.
      start: piece.start + left.start,
      end: piece.start + right.end,
    });
  };
  visit(tree);
  return found;
}

/** What is between the outermost parentheses: a call's arguments, a condition in brackets. */
function insideParentheses(text: string, shape: string, offset: number, operator: string, place: ValuePlace): LengthMismatch[] {
  const found: LengthMismatch[] = [];
  for (let open = shape.indexOf('('); open >= 0; open = shape.indexOf('(', open + 1)) {
    const close = closingParenthesis(shape, open);
    if (close === undefined) break;
    found.push(...mismatchesIn(text.slice(open + 1, close), offset + open + 1, operator, place));
    open = close;
  }
  return found;
}

/**
 * Every use of `operator` on the line whose two sides certainly have different
 * numbers of bits. One found twice (a value in parentheses is read whole and inside)
 * counts once.
 */
export function lengthMismatchesOn(text: string, operator: string, place: ValuePlace): LengthMismatch[] {
  const unique = new Map<string, LengthMismatch>();
  for (const mismatch of mismatchesIn(text, 0, operator, place)) unique.set(`${mismatch.start}:${mismatch.end}`, mismatch);
  return [...unique.values()].sort((a, b) => a.start - b.start);
}

const PROCESS = /\bprocess\b/i;

/** The advice on a library length check placed on `line` of `file`. */
export function adviseLengthCheck(message: string, line: number, file: CheckedFile, atStatement = false): Advice | undefined {
  const operator = lengthCheckOperator(message);
  const text = file.lines[line - 1];
  if (operator === undefined || text === undefined) return undefined;
  // Placed at the statement's first line: an operator written there need not be the one that ran.
  if (atStatement) return { headline: libraryText.operandLengthsSomewhere(operator, PROCESS.test(codeShape(text)) ? 'process' : 'statement') };
  const mismatches = lengthMismatchesOn(text, operator, { line, declarations: file.declarations });
  if (mismatches.length === 1) {
    const [{ left, leftBits, right, rightBits, start, end }] = mismatches;
    return { headline: libraryText.operandLengths(operator, left, leftBits, right, rightBits), span: { start, end } };
  }
  const uses = operatorOffsets(text, operator);
  const where = uses.length > 0 ? 'line' : PROCESS.test(codeShape(text)) ? 'process' : 'statement';
  const span = uses.length === 1 ? { start: uses[0], end: uses[0] + operator.length } : undefined;
  return { headline: libraryText.operandLengthsSomewhere(operator, where), ...(span && { span }) };
}

/** Where `operator` is written on the line, outside comments and strings. */
export function operatorOffsets(text: string, operator: string): number[] {
  const shape = codeShape(text).toLowerCase();
  const escaped = operator.replace(/[?/<>=]/g, '\\$&');
  const pattern = /^\w/.test(operator) ? new RegExp(`\\b${escaped}\\b`, 'g') : new RegExp(`${escaped}(?![=<>])`, 'g');
  const written = [...shape.matchAll(pattern)].map((match) => match.index);
  return [...written, ...calledByName(text, operator)].sort((a, b) => a - b);
}

/** The operator called as a function, by its name in quotes: `"and"(a, b)`. */
function calledByName(text: string, operator: string): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const token of tokenizeVhdlLine(text)) {
    // The name inside the quotes, as an underline of the operator shows it.
    if (token.type === 'string' && token.text.toLowerCase() === `"${operator}"`) offsets.push(offset + 1);
    offset += token.text.length;
  }
  return offsets;
}
