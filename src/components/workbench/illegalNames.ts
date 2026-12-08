// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Names a VHDL file writes that are not legal VHDL identifiers: a name starts
 * with a letter, then has letters, digits and single underscores, and does not
 * end with an underscore. GHDL's words for these mislead (`1KHz` gives "an
 * identifier is expected instead of '<integer>'", `2y` "space is required
 * between number and unit name") and set off a cascade of errors; the advice
 * (diagnosticAdvice.ts) says the rule instead. Read from the source only, so a
 * name is found wherever GHDL's caret lands. Pure.
 *
 * Skipped, because they are not names: comments (`--` and `/* … *\/`), strings
 * and bit strings (`x"FF"`, `8ux"FF"`), character literals, extended
 * identifiers (`\any text\`), numbers (`1_000`, `16#FF#`, `1.5e-3`) and a
 * physical value written without its space (`10ns`, or a unit the file declares
 * in `units … end units`), which GHDL's own message explains — unless a `:`
 * follows it, as in `signal 1ns : bit;`, which declares an illegal name.
 */

import { splitLines } from './textLines';

/** What is wrong with the name, in the order the advice checks it. */
export type IllegalNameProblem =
  | { readonly kind: 'notAscii'; readonly char: string }
  | { readonly kind: 'startsWithDigit' }
  | { readonly kind: 'startsWithUnderscore' }
  | { readonly kind: 'doubleUnderscore' }
  | { readonly kind: 'endsWithUnderscore' };

export interface IllegalName {
  /** 1-based line. */
  readonly line: number;
  /** 0-based character offsets in the line, end exclusive. */
  readonly start: number;
  readonly end: number;
  /** The name as written. */
  readonly text: string;
  readonly problem: IllegalNameProblem;
}

/** A character that belongs to a word: what a student would read as part of one name (an accent included). */
const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u;
const WORD_RUN = /[\p{L}\p{M}\p{N}_]*/uy;
/** A decimal or based literal, with its exponent (LRM 15.5). */
const NUMBER = /\d(?:_?\d)*(?:#[0-9a-zA-Z_.]*#|\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?/y;
/** A bit string's base, as written after its length: `8x"FF"`, `12ub"…"` (VHDL-2008). */
const BIT_STRING_BASE = /^[us]?[box]$|^d$/i;
/** Units of `time`: `10ns` is a time without its space, not a name. */
const TIME_UNITS: readonly string[] = ['fs', 'ps', 'ns', 'us', 'ms', 'sec', 'min', 'hr'];
/** A physical type's units, between `units` and `end units` (in `codeOnly` text). */
const UNITS_BLOCK = /\bunits\b([\s\S]*?)\bend\s+units\b/gi;
/** Each unit's name: the word that starts each `;`-ended part of a units block. */
const UNIT_NAME = /^\s*([a-z]\w*)/i;
/** Before a word: the keyword of a declaration and the names before it in its list (`signal a, `). */
const DECLARATION_BEFORE = /\b(?:signal|variable|constant|file|alias)\s+(?:[\p{L}\p{M}\p{N}_]+\s*,\s*)*$/iu;
/** After a word: the rest of a list of names, then `:` (not `:=`), as in a port or a declaration. */
const NAME_LIST_AFTER = /^\s*(?:,\s*[\p{L}\p{M}\p{N}_]+\s*)*:(?!=)/u;
const LEGAL_ASCII_NAME = /^[A-Za-z](?:_?[A-Za-z0-9])*$/;
const NOT_ASCII = /[^\x00-\x7f]/u;

function problemOf(name: string): IllegalNameProblem | undefined {
  if (LEGAL_ASCII_NAME.test(name)) return undefined;
  const char = NOT_ASCII.exec(name)?.[0];
  if (char !== undefined) return { kind: 'notAscii', char };
  if (/^\d/.test(name)) return { kind: 'startsWithDigit' };
  if (name.startsWith('_')) return { kind: 'startsWithUnderscore' };
  if (name.includes('__')) return { kind: 'doubleUnderscore' };
  if (name.endsWith('_')) return { kind: 'endsWithUnderscore' };
  return undefined;
}

function runAt(line: string, at: number): string {
  WORD_RUN.lastIndex = at;
  return WORD_RUN.exec(line)?.[0] ?? '';
}

/** The word from `start` to `end` stands where a declaration names what it declares (`signal 1ns, b : bit;`). */
function isDeclaredName(line: string, start: number, end: number): boolean {
  return DECLARATION_BEFORE.test(line.slice(0, start)) || NAME_LIST_AFTER.test(line.slice(end));
}

/**
 * A word starting with a digit at `at`: the number, then the letters written
 * against it. No name when it is a number, a bit string's length and base, or
 * a physical value without its space — unless it stands where a declaration
 * names what it declares: there even `1e3` is meant as a name.
 */
function numberWordAt(line: string, at: number, units: ReadonlySet<string>): { readonly end: number; readonly name?: string } {
  NUMBER.lastIndex = at;
  const number = NUMBER.exec(line)?.[0] ?? line[at];
  const tail = runAt(line, at + number.length);
  const end = at + number.length + tail.length;
  const isBitString = line[end] === '"' && BIT_STRING_BASE.test(tail);
  const isNumber = !/\p{L}/u.test(tail) || isBitString || units.has(tail.toLowerCase());
  return isNumber && !isDeclaredName(line, at, end) ? { end } : { end, name: line.slice(at, end) };
}

/**
 * What is not code: comments, character literals, strings and extended
 * identifiers. One pass, left to right, so `"/*"` is a string and `-- "` a comment.
 */
const NOT_CODE = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'[^\n]'|"(?:[^"\n]|"")*"?|\\[^\\\n]*\\?/g;

/** The file with everything but code blanked out, so `units` in a comment or a string counts for nothing. */
function codeOnly(content: string): string {
  return content.replace(NOT_CODE, (text) => text.replace(/[^\n]/g, ' '));
}

/**
 * The units of `time` and of every physical type the files declare, lower
 * case: a package in one file can declare the unit another file writes.
 */
export function unitsIn(contents: readonly string[]): ReadonlySet<string> {
  const units = new Set(TIME_UNITS);
  for (const [, block] of contents.flatMap((content) => [...codeOnly(content).matchAll(UNITS_BLOCK)])) {
    for (const part of block.split(';')) {
      const name = UNIT_NAME.exec(part)?.[1];
      if (name !== undefined) units.add(name.toLowerCase());
    }
  }
  return units;
}

/** Where the quoted text that starts at `at` ends (after its closing quote, or the line's end). */
function stringEnd(line: string, at: number): number {
  for (let i = at + 1; i < line.length; i++) {
    if (line[i] !== '"') continue;
    if (line[i + 1] === '"') i++;
    else return i + 1;
  }
  return line.length;
}

/** Scans one line; `inBlockComment` says whether it starts inside a `/* … *\/` comment, and the result whether it ends in one. */
function scanLine(
  line: string,
  lineNumber: number,
  inBlockComment: boolean,
  units: ReadonlySet<string>,
  found: IllegalName[],
): boolean {
  let i = 0;
  let inComment = inBlockComment;
  while (i < line.length) {
    if (inComment) {
      const close = line.indexOf('*/', i);
      if (close < 0) return true;
      inComment = false;
      i = close + 2;
      continue;
    }
    // A whole code point: a letter outside the BMP is two UTF-16 units.
    const char = String.fromCodePoint(line.codePointAt(i) ?? 0);
    if (char === '-' && line[i + 1] === '-') return false;
    if (char === '/' && line[i + 1] === '*') {
      inComment = true;
      i += 2;
    } else if (char === '"') {
      i = stringEnd(line, i);
    } else if (char === '\\') {
      const close = line.indexOf('\\', i + 1);
      i = close < 0 ? line.length : close + 1;
    } else if (char === "'" && line[i + 2] === "'") {
      i += 3;
    } else if (/\d/.test(char)) {
      const word = numberWordAt(line, i, units);
      if (word.name !== undefined) found.push({ line: lineNumber, start: i, end: word.end, text: word.name, problem: { kind: 'startsWithDigit' } });
      i = word.end;
    } else if (WORD_CHAR.test(char)) {
      const text = runAt(line, i);
      const problem = problemOf(text);
      if (problem !== undefined) found.push({ line: lineNumber, start: i, end: i + text.length, text, problem });
      i += text.length;
    } else {
      i += char.length;
    }
  }
  return inComment;
}

/**
 * Every illegal name in a VHDL file, in the order written. `units`: the
 * physical units the project declares (`unitsIn`), by default the file's own.
 */
export function illegalNames(content: string, units: ReadonlySet<string> = unitsIn([content])): IllegalName[] {
  const found: IllegalName[] = [];
  let inBlockComment = false;
  splitLines(content).forEach((line, i) => {
    inBlockComment = scanLine(line, i + 1, inBlockComment, units, found);
  });
  return found;
}

/**
 * Where the next code after `index` on 1-based `line` starts: past spaces,
 * tabs, `--` comments and empty lines. GHDL often reports a mistake just
 * before the word it lies in (`missing ";"` at the end of the line above).
 */
export function nextCodeAfter(lines: readonly string[], line: number, index: number): { line: number; index: number } | undefined {
  let at = index;
  for (let current = line; current <= lines.length; current++, at = 0) {
    const text = lines[current - 1];
    while (at < text.length && (text[at] === ' ' || text[at] === '\t')) at++;
    if (at < text.length && !text.startsWith('--', at)) return { line: current, index: at };
  }
  return undefined;
}
