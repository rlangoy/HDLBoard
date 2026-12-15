// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A VHDL value as a tree of operators (`(a and b) ror 1`), with VHDL's precedence
 * (IEEE 1076-2008 § 9.2). `**`, `?=`, attributes, aggregates and anything else not
 * read here give `undefined` for the whole value. Pure.
 */

import { closingParenthesis, codeShape } from './vhdlExpression';
import { isReservedWord } from './vhdlWords';

/** 0-based offsets in the text, end exclusive; parentheses around the node are included. */
interface Place {
  readonly start: number;
  readonly end: number;
}

/** A name, an index, a slice, a call or a literal. */
export interface Operand extends Place {
  readonly kind: 'operand';
}

/** `not a` has one operand, `a ror 1` two. */
export interface Operation extends Place {
  readonly kind: 'operation';
  /** In lower case. */
  readonly operator: string;
  readonly operands: readonly Expression[];
}

export type Expression = Operand | Operation;

export const LOGICAL_OPERATORS: ReadonlySet<string> = new Set(['and', 'or', 'nand', 'nor', 'xor', 'xnor']);
export const RELATIONAL_OPERATORS: ReadonlySet<string> = new Set(['=', '/=', '<', '<=', '>', '>=']);
export const SHIFT_OPERATORS: ReadonlySet<string> = new Set(['sll', 'srl', 'sla', 'sra', 'rol', 'ror']);
export const MULTIPLYING_OPERATORS: ReadonlySet<string> = new Set(['*', '/', 'mod', 'rem']);
const ADDING_OPERATORS: ReadonlySet<string> = new Set(['+', '-', '&']);
/** The operators that calculate with numbers: `-` also in front of one. */
export const ARITHMETIC_OPERATORS: ReadonlySet<string> = new Set(['+', '-', ...MULTIPLYING_OPERATORS]);

/** The binary operators; those that bind loosest come first. */
const PRECEDENCE: readonly ReadonlySet<string>[] = [
  LOGICAL_OPERATORS,
  RELATIONAL_OPERATORS,
  SHIFT_OPERATORS,
  ADDING_OPERATORS,
  MULTIPLYING_OPERATORS,
];
/** A sign goes in front of a whole term: `-a * b` is `-(a * b)`. */
const SIGNS: ReadonlySet<string> = new Set(['-']);
const TIGHT_UNARY_OPERATORS: ReadonlySet<string> = new Set(['not', 'abs']);

/** Two-character comparisons first: `/=` is not `/`. */
const OPERATOR = /\s*(?<operator>[A-Za-z]\w*|\/=|<=|>=|[-+&*/=<>])/y;
/** A bit string (`x"AB"`), a string, a character, a whole number or a name, in a code shape. */
const OPERAND = /\s*(?<operand>[A-Za-z]*"[^"]*"|'.'|\d\w*|[A-Za-z]\w*)/y;
const NAME = /^[A-Za-z]\w*$/;
/** More of an operand than is read here: `rec.field`, `a'length`, `mem(i)(j)`, `1.5`, `16#FF#`. */
const OPERAND_GOES_ON = /\s*[.'(#]/y;
const SPACES = /\s*/y;

class OperationParser {
  private readonly shape: string;
  private position = 0;

  constructor(text: string) {
    this.shape = codeShape(text);
  }

  parse(): Expression | undefined {
    const expression = this.binary(0);
    return this.nextStart() === this.shape.length ? expression : undefined;
  }

  /** Operands joined by the operators of `PRECEDENCE[level]` and those that bind tighter. */
  private binary(level: number): Expression | undefined {
    const operators = PRECEDENCE[level];
    if (operators === undefined) return this.factor();
    let left = operators === ADDING_OPERATORS ? this.signedTerm(level + 1) : this.binary(level + 1);
    while (left !== undefined) {
      const operator = this.take(operators);
      if (operator === undefined) return left;
      const right = this.binary(level + 1);
      left = right && { kind: 'operation', operator, operands: [left, right], start: left.start, end: right.end };
      // A relation has one comparison: `a = b = c` is no VHDL.
      if (operators === RELATIONAL_OPERATORS) return left;
    }
    return undefined;
  }

  private signedTerm(level: number): Expression | undefined {
    return this.unary(SIGNS, () => this.binary(level));
  }

  private factor(): Expression | undefined {
    return this.unary(TIGHT_UNARY_OPERATORS, () => this.primary());
  }

  /** What `read` reads, with one of `operators` in front of it or not. */
  private unary(operators: ReadonlySet<string>, read: () => Expression | undefined): Expression | undefined {
    const start = this.nextStart();
    const operator = this.take(operators);
    const operand = read();
    if (operator === undefined || operand === undefined) return operand;
    return { kind: 'operation', operator, operands: [operand], start, end: operand.end };
  }

  private primary(): Expression | undefined {
    const start = this.nextStart();
    if (this.shape[start] !== '(') return this.operand();
    this.position = start + 1;
    const inside = this.binary(0);
    const close = this.nextStart();
    if (inside === undefined || this.shape[close] !== ')') return undefined;
    this.position = close + 1;
    return { ...inside, start, end: this.position };
  }

  private operand(): Operand | undefined {
    const start = this.nextStart();
    const text = this.match(OPERAND)?.groups?.operand;
    if (text === undefined || isReservedWord(text)) return undefined;
    this.position = start + text.length;
    if (NAME.test(text)) this.skipParentheses();
    const end = this.position;
    return this.match(OPERAND_GOES_ON) === null ? { kind: 'operand', start, end } : undefined;
  }

  /** Past the `(…)` of an index, a slice or a call. One that never closes is left, and ends the operand wrongly. */
  private skipParentheses(): void {
    const open = this.nextStart();
    const close = this.shape[open] === '(' ? closingParenthesis(this.shape, open) : undefined;
    if (close !== undefined) this.position = close + 1;
  }

  private nextStart(): number {
    return this.position + (this.match(SPACES)?.[0].length ?? 0);
  }

  private match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.position;
    return pattern.exec(this.shape);
  }

  /** The next operator, read only when it is one of `operators`. */
  private take(operators: ReadonlySet<string>): string | undefined {
    const found = this.match(OPERATOR);
    const operator = found?.groups?.operator.toLowerCase();
    if (found === null || operator === undefined || !operators.has(operator)) return undefined;
    this.position += found[0].length;
    return operator;
  }
}

/**
 * Longer values are not read: each operator is a step deeper in the tree, and in every
 * rule that walks it; 2000 operands overflowed the stack. No student writes one so long.
 */
const MOST_READ_LENGTH = 1000;

export function parseOperations(text: string): Expression | undefined {
  return text.length > MOST_READ_LENGTH ? undefined : new OperationParser(text).parse();
}
