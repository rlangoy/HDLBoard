// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which bracket closes which, in one file (docs/impl_bracket_matching.md § 4.1). Pure.
 *
 * Positions follow the editor's convention: a 0-based line and a 0-based offset in it.
 */

import type { Token } from '../vhdlHighlight';
import type { BracketLanguage } from './bracketLanguage';

/** A character of the file. */
export interface Cell {
  readonly line: number;
  readonly offset: number;
}

/** One bracket of the code: `(` `)` `[` `]` `{` `}` outside comments and strings. */
export interface Bracket extends Cell {
  readonly char: string;
}

export interface BracketPair {
  readonly open: Bracket;
  readonly close: Bracket;
}

/** Each closing bracket's opening bracket. */
const OPENER_OF: ReadonlyMap<string, string> = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
]);

const OPENERS: ReadonlySet<string> = new Set(OPENER_OF.values());

export function isOpener(char: string): boolean {
  return OPENERS.has(char);
}

export function openerOf(closer: string): string | undefined {
  return OPENER_OF.get(closer);
}

function isBracketChar(char: string): boolean {
  return isOpener(char) || OPENER_OF.has(char);
}

/** -1 when `a` comes first, 1 when `b` does, 0 on the same character. */
export function compareCells(a: Cell, b: Cell): number {
  return Math.sign(a.line - b.line || a.offset - b.offset);
}

/** Every bracket and barrier word of the file, in order. */
type Mark = { readonly kind: 'bracket'; readonly bracket: Bracket } | { readonly kind: 'barrier' };

const BARRIER: Mark = { kind: 'barrier' };

/**
 * The marks of one line, token by token in order. What a quote encloses
 * (`\end\`, `\a(b\`) is not code; quoted text never spans lines.
 */
class LineScan {
  /** The quote of the text being read, or '' in code. */
  private openQuote = '';

  constructor(
    private readonly line: number,
    private readonly language: BracketLanguage,
  ) {}

  /** The marks of `token`, which starts at `offset`. */
  marksOf(token: Token, offset: number): Mark[] {
    if (token.type === 'punctuation') return this.textMarks(token.text, offset);
    return !this.openQuote && this.language.isBarrier(token) ? [BARRIER] : [];
  }

  /** By UTF-16 index, the textarea's offsets (`("😊")`). */
  private textMarks(text: string, offset: number): Mark[] {
    const marks: Mark[] = [];
    for (let i = 0; i < text.length; i++) marks.push(...this.charMarks(text[i], offset + i));
    return marks;
  }

  private charMarks(char: string, offset: number): Mark[] {
    if (this.openQuote) {
      if (char === this.openQuote) this.openQuote = '';
      return [];
    }
    if (this.language.isQuote(char)) {
      this.openQuote = char;
      return [];
    }
    return isBracketChar(char) ? [{ kind: 'bracket', bracket: { line: this.line, offset, char } }] : [];
  }
}

function marksOf(tokenLines: readonly (readonly Token[])[], language: BracketLanguage): Mark[] {
  return tokenLines.flatMap((tokens, line) => {
    const scan = new LineScan(line, language);
    let start = 0;
    return tokens.flatMap((token) => {
      const marks = scan.marksOf(token, start);
      start += token.text.length;
      return marks;
    });
  });
}

/**
 * The stack walk, as VS Code pairs brackets: a closer pairs with the nearest open
 * bracket of its kind, leaving any open brackets above it unclosed; a closer
 * with none of its kind open is unexpected. A barrier word leaves every open
 * bracket unclosed.
 */
class Pairing {
  readonly pairs: BracketPair[] = [];
  readonly unmatched: Bracket[] = [];
  private readonly open: Bracket[] = [];

  add(mark: Mark): void {
    if (mark.kind === 'barrier') this.leaveOpenFrom(0);
    else if (isOpener(mark.bracket.char)) this.open.push(mark.bracket);
    else this.close(mark.bracket);
  }

  finish(): void {
    this.leaveOpenFrom(0);
  }

  private close(closer: Bracket): void {
    const wanted = openerOf(closer.char);
    const at = this.open.map((bracket) => bracket.char).lastIndexOf(wanted ?? '');
    if (at < 0) {
      this.unmatched.push(closer);
      return;
    }
    this.pairs.push({ open: this.open[at], close: closer });
    this.leaveOpenFrom(at + 1);
    this.open.length = at;
  }

  private leaveOpenFrom(index: number): void {
    this.unmatched.push(...this.open.splice(index));
  }
}

/** The pairs and the unmatched brackets of one file. */
export class BracketMap {
  private readonly pairByCell = new Map<string, BracketPair>();
  private readonly unmatchedByCell = new Map<string, Bracket>();
  /** Every bracket without a partner, in file order. */
  readonly unmatched: readonly Bracket[];

  constructor(
    private readonly pairs: readonly BracketPair[],
    unmatched: readonly Bracket[],
  ) {
    this.unmatched = [...unmatched].sort(compareCells);
    for (const pair of pairs) {
      this.pairByCell.set(keyOf(pair.open), pair);
      this.pairByCell.set(keyOf(pair.close), pair);
    }
    for (const bracket of unmatched) this.unmatchedByCell.set(keyOf(bracket), bracket);
  }

  /** The closing brackets with nothing to close: never a moment's state while typing. */
  get unexpectedClosers(): readonly Bracket[] {
    return this.unmatched.filter((bracket) => !isOpener(bracket.char));
  }

  /** The pair the bracket on `cell` belongs to. */
  pairAt(cell: Cell): BracketPair | undefined {
    return this.pairByCell.get(keyOf(cell));
  }

  /** The bracket on `cell` when it has no partner. */
  unmatchedAt(cell: Cell): Bracket | undefined {
    return this.unmatchedByCell.get(keyOf(cell));
  }

  /** The innermost pair around a caret placed before the character `caret`. */
  enclosing(caret: Cell): BracketPair | undefined {
    const around = this.pairs.filter((pair) => compareCells(pair.open, caret) < 0 && compareCells(caret, pair.close) <= 0);
    return around.reduce<BracketPair | undefined>(
      (inner, pair) => (inner === undefined || compareCells(pair.open, inner.open) > 0 ? pair : inner),
      undefined,
    );
  }
}

function keyOf({ line, offset }: Cell): string {
  return `${line}:${offset}`;
}

/** Pairs the brackets of a file's tokens (`tokenizeSource`). */
export function pairBrackets(tokenLines: readonly (readonly Token[])[], language: BracketLanguage): BracketMap {
  const pairing = new Pairing();
  for (const mark of marksOf(tokenLines, language)) pairing.add(mark);
  pairing.finish();
  return new BracketMap(pairing.pairs, pairing.unmatched);
}
