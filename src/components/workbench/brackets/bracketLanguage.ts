// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the bracket pairing must know of a language beyond its tokens
 * (docs/impl_bracket_matching.md § 4.1). Pure.
 *
 * - Barrier words can never stand inside brackets. Meeting one, the pairing leaves
 *   every open bracket unclosed: a `(` left open is then found at its own
 *   statement, not at the end of the file.
 * - A quote opens text that is not code, up to the same quote on its line: VHDL's
 *   extended identifier (`\end\`, `\a(b\`), which the VHDL tokenizer splits, and a
 *   string still being typed (`report("hello )`), whose `"` it leaves on its own.
 */

import type { Language } from '../fileKinds';
import type { Token } from '../vhdlHighlight';

/** A word the tokenizer reads as a name or a keyword. */
const WORD_TYPES: ReadonlySet<Token['type']> = new Set(['keyword', 'type', 'identifier']);

interface BracketRules {
  readonly barriers: ReadonlySet<string>;
  /** The form a word is compared in: lower case where the language ignores case. */
  readonly keyOf: (word: string) => string;
  /** Characters that open quoted text the tokenizer splits, closed by the same character. */
  readonly quotes: string;
}

export class BracketLanguage {
  constructor(private readonly rules: BracketRules) {}

  isBarrier(token: Token): boolean {
    return WORD_TYPES.has(token.type) && this.rules.barriers.has(this.rules.keyOf(token.text));
  }

  /** Whether `char`, in code, opens quoted text. */
  isQuote(char: string): boolean {
    return this.rules.quotes.includes(char);
  }
}

/** VHDL: statement and design-unit words, in any case; `\…\` quotes a name, `"` a string. */
const VHDL = new BracketLanguage({
  barriers: new Set(['begin', 'end', 'then', 'loop', 'elsif', 'process', 'architecture', 'entity', 'wait']),
  keyOf: (word) => word.toLowerCase(),
  quotes: '\\"',
});

/** Verilog: block and module words, case-sensitive; its tokenizer keeps strings, comments and `\escaped` names whole. */
const VERILOG = new BracketLanguage({
  barriers: new Set(['begin', 'end', 'module', 'endmodule', 'always', 'initial', 'assign', 'endcase', 'endfunction', 'endtask']),
  keyOf: (word) => word,
  quotes: '',
});

export function bracketLanguageOf(language: Language | undefined): BracketLanguage {
  return language === 'verilog' ? VERILOG : VHDL;
}
