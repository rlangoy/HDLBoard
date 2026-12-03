// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The concurrent statements of a VHDL file's architectures, generates and blocks,
 * with their labels and places — enough to follow GHDL's `instance:` path
 * (`/de1_soc/u1/P0`) back to a statement. Read by pattern from the file with its
 * comments and strings blanked; anything not understood ends the list it is in,
 * so a path through it finds nothing rather than the wrong statement. Pure.
 */

import { codeShape } from './vhdlExpression';

/** A concurrent statement: offsets into the file's text, end exclusive. */
export interface ConcurrentStatement {
  /** In lower case; absent for an unlabeled one, which GHDL calls `P0`, `P1`, … */
  readonly label?: string;
  readonly kind: 'process' | 'generate' | 'block' | 'instance' | 'other';
  readonly start: number;
  readonly end: number;
  /** A generate's or block's statements: one list per branch of an if- or case-generate. */
  readonly bodies: readonly (readonly ConcurrentStatement[])[];
  /** What an instance instantiates, in lower case: an entity's or a component's name. */
  readonly unit?: string;
  /** An instance's architecture, when it names one: `entity work.leaf(rtl)`. */
  readonly architecture?: string;
}

export interface ArchitectureBody {
  /** In lower case. */
  readonly name: string;
  /** The entity it is `of`, in lower case. */
  readonly entity: string;
  readonly statements: readonly ConcurrentStatement[];
}

interface Token {
  /** Words in lower case. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const TOKEN = /[A-Za-z]\w*|\d[\w.#]*|"[^"\n]*"|'.'(?=[^\w']|$)|:=|<=|=>|\?\/=|\?<=|\?>=|\?=|\?<|\?>|\/=|>=|\*\*|\S/g;

/** The words a generate or block body's declarations start with, before its `begin`. */
const DECLARATION_START: ReadonlySet<string> = new Set([
  'signal', 'constant', 'type', 'subtype', 'component', 'function', 'procedure', 'impure', 'pure',
  'attribute', 'alias', 'shared', 'variable', 'file', 'use', 'disconnect', 'package', 'group', 'begin',
]);

/** What an `end` closes inside a subprogram's body without closing the body. */
const STATEMENT_ENDS: ReadonlySet<string> = new Set(['if', 'case', 'loop', 'record', 'units', 'protected', 'block', 'generate', 'process']);

function tokensOf(content: string): Token[] {
  const shape = content.split('\n').map(codeShape).join('\n');
  return [...shape.matchAll(TOKEN)].map((match) => ({ text: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));
}

const isWord = (token: Token | undefined): boolean => token !== undefined && /^[a-z]/.test(token.text);

/** Reads one file's tokens; every method returns the index after what it read, or undefined when lost. */
class ConcurrentReader {
  constructor(private readonly tokens: readonly Token[]) {}

  architectures(): ArchitectureBody[] {
    const found: ArchitectureBody[] = [];
    const t = this.tokens;
    for (let i = 0; i < t.length; i++) {
      if (t[i].text !== 'architecture' || t[i - 1]?.text === 'end') continue;
      const [name, of, entity, is] = [t[i + 1], t[i + 2], t[i + 3], t[i + 4]];
      if (!isWord(name) || of?.text !== 'of' || !isWord(entity) || is?.text !== 'is') continue;
      const begin = this.declarationsEnd(i + 5);
      if (begin === undefined) continue;
      const list = this.statementList(begin + 1);
      found.push({ name: name.text, entity: entity.text, statements: list.statements });
    }
    return found;
  }

  /** The index of the `begin` that ends a declarative part starting at `from`. */
  private declarationsEnd(from: number): number | undefined {
    const t = this.tokens;
    for (let i = from; i < t.length; i++) {
      const word = t[i].text;
      if (word === 'begin') return i;
      if (word === 'end') return undefined;
      if (word === 'function' || word === 'procedure') {
        const after = this.subprogram(i + 1);
        if (after === undefined) return undefined;
        i = after - 1;
      }
    }
    return undefined;
  }

  /** Past a subprogram's declaration or body, from its name on. */
  private subprogram(from: number): number | undefined {
    const t = this.tokens;
    let depth = 0;
    for (let i = from; i < t.length; i++) {
      const word = t[i].text;
      if (word === '(') depth++;
      else if (word === ')') depth--;
      else if (depth === 0 && word === ';') return i + 1;
      else if (depth === 0 && word === 'is') return t[i + 1]?.text === 'new' ? this.statementEnd(i) : this.subprogramBody(i + 1);
    }
    return undefined;
  }

  /** Past a subprogram's body, from after its `is`: its own `end`, past the `end if`s in it and the bodies nested in it. */
  private subprogramBody(from: number): number | undefined {
    const t = this.tokens;
    for (let i = from; i < t.length; i++) {
      const word = t[i].text;
      if (word === 'function' || word === 'procedure') {
        if (t[i - 1]?.text === 'end') continue;
        const after = this.subprogram(i + 1);
        if (after === undefined) return undefined;
        i = after - 1;
      } else if (word === 'end' && !STATEMENT_ENDS.has(t[i + 1]?.text ?? '')) {
        return this.statementEnd(i);
      }
    }
    return undefined;
  }

  /** After the `;` that ends the statement at `from`, outside parentheses. */
  private statementEnd(from: number): number | undefined {
    const t = this.tokens;
    let depth = 0;
    for (let i = from; i < t.length; i++) {
      if (t[i].text === '(') depth++;
      else if (t[i].text === ')') depth--;
      else if (depth === 0 && t[i].text === ';') return i + 1;
    }
    return undefined;
  }

  /** The statements from `from` up to the `end`, `elsif`, `else` or `when` that closes their list. */
  private statementList(from: number): { readonly statements: ConcurrentStatement[]; readonly next: number } {
    const statements: ConcurrentStatement[] = [];
    let i = from;
    while (i < this.tokens.length) {
      const word = this.tokens[i].text;
      if (word === 'end' || word === 'elsif' || word === 'else' || word === 'when') break;
      const read = this.statement(i);
      if (read === undefined) break;
      statements.push(read.statement);
      i = read.next;
    }
    return { statements, next: i };
  }

  private statement(from: number): { readonly statement: ConcurrentStatement; readonly next: number } | undefined {
    const t = this.tokens;
    const labeled = isWord(t[from]) && t[from + 1]?.text === ':';
    const label = labeled ? t[from].text : undefined;
    let head = labeled ? from + 2 : from;
    if (t[head]?.text === 'postponed') head++;
    const word = t[head]?.text;
    const start = t[from].start;
    const done = (kind: ConcurrentStatement['kind'], next: number | undefined, more: Partial<ConcurrentStatement> = {}) =>
      next === undefined ? undefined : { statement: { ...(label && { label }), kind, start, end: t[next - 1].end, bodies: [], ...more }, next };

    if (word === 'process') return done('process', this.closedBy(head + 1, 'process'));
    if (label !== undefined && (word === 'for' || word === 'if' || word === 'case')) return this.generate(head, done);
    if (label !== undefined && word === 'block') return this.block(head + 1, done);
    if (label !== undefined) {
      const instance = this.instanceUnit(head);
      if (instance !== undefined) return done('instance', this.statementEnd(head), instance);
    }
    return done('other', this.statementEnd(head));
  }

  /** `entity work.leaf(rtl)`, `component leaf`, or a component's bare name followed by its maps or `;`. */
  private instanceUnit(head: number): Pick<ConcurrentStatement, 'unit' | 'architecture'> | undefined {
    const t = this.tokens;
    if (t[head]?.text === 'entity') {
      let i = head + 1;
      if (isWord(t[i]) && t[i + 1]?.text === '.') i += 2;
      if (!isWord(t[i])) return undefined;
      const architecture = t[i + 1]?.text === '(' && isWord(t[i + 2]) && t[i + 3]?.text === ')' ? t[i + 2].text : undefined;
      return { unit: t[i].text, ...(architecture && { architecture }) };
    }
    const named = t[head]?.text === 'component' ? head + 1 : head;
    const after = t[named + 1]?.text;
    if (isWord(t[named]) && (after === 'port' || after === 'generic' || after === ';')) return { unit: t[named].text };
    return undefined;
  }

  /** Past `end <word> … ;` from `from`, the first `end` that names `word`. */
  private closedBy(from: number, word: string): number | undefined {
    const t = this.tokens;
    for (let i = from; i < t.length; i++) {
      const next = t[i + 1]?.text === 'postponed' ? t[i + 2]?.text : t[i + 1]?.text;
      if (t[i].text === 'end' && next === word) return this.statementEnd(i);
    }
    return undefined;
  }

  private block(from: number, done: Done) {
    const t = this.tokens;
    const begin = this.declarationsEnd(from);
    if (begin === undefined) return undefined;
    const list = this.statementList(begin + 1);
    if (t[list.next]?.text !== 'end' || t[list.next + 1]?.text !== 'block') return undefined;
    return done('block', this.statementEnd(list.next), { bodies: [list.statements] });
  }

  /** A for-, if- or case-generate: each branch's statements, after the declarations it may have. */
  private generate(head: number, done: Done) {
    const t = this.tokens;
    const kind = t[head].text;
    let i = this.wordAtDepth0(head, 'generate');
    const bodies: ConcurrentStatement[][] = [];
    while (i !== undefined) {
      i++;
      if (kind === 'case') {
        if (t[i]?.text !== 'when') break;
        i = this.wordAtDepth0(i, '=>');
        if (i === undefined) return undefined;
        i++;
      }
      const body = this.generateBody(i);
      if (body === undefined) return undefined;
      bodies.push(body.statements);
      i = body.next;
      const word = t[i]?.text;
      if (word === 'end' && t[i + 1]?.text === 'generate') return done('generate', this.statementEnd(i), { bodies });
      if (kind === 'case' && word === 'when') i--;
      else if (kind === 'if' && (word === 'elsif' || word === 'else')) i = this.wordAtDepth0(i, 'generate');
      else return undefined;
    }
    return undefined;
  }

  /** One branch: `[declarations begin] statements [end [label];]`. */
  private generateBody(from: number): { readonly statements: ConcurrentStatement[]; readonly next: number } | undefined {
    const t = this.tokens;
    let i = from;
    const declares = DECLARATION_START.has(t[i]?.text ?? '') && t[i + 1]?.text !== ':';
    if (declares) {
      const begin = this.declarationsEnd(i);
      if (begin === undefined) return undefined;
      i = begin + 1;
    }
    const list = this.statementList(i);
    i = list.next;
    // VHDL-2008 lets a branch close itself (`end;` or `end alt_label;`) before the next one.
    const closesBranch = t[i]?.text === 'end' && t[i + 1]?.text !== 'generate';
    if (closesBranch) i = this.statementEnd(i) ?? i;
    return { statements: list.statements, next: i };
  }

  private wordAtDepth0(from: number, word: string): number | undefined {
    const t = this.tokens;
    let depth = 0;
    for (let i = from; i < t.length; i++) {
      if (t[i].text === '(') depth++;
      else if (t[i].text === ')') depth--;
      else if (depth === 0 && t[i].text === word) return i;
      else if (depth === 0 && t[i].text === ';') return undefined;
    }
    return undefined;
  }
}

type Done = (
  kind: ConcurrentStatement['kind'],
  next: number | undefined,
  more?: Partial<ConcurrentStatement>,
) => { readonly statement: ConcurrentStatement; readonly next: number } | undefined;

/** Every architecture in `content`, with its concurrent statements. */
export function architectureBodies(content: string): ArchitectureBody[] {
  return new ConcurrentReader(tokensOf(content)).architectures();
}

/** GHDL's name of an unlabeled statement: `P` and its place among the unlabeled ones of its list. */
const UNLABELED = /^p(?<index>\d+)$/;

/**
 * The statements in `lists` that one step of an instance path names: the labeled one,
 * or for `p3` the fourth unlabeled one. A for-generate's index (`g(0)`) is dropped.
 */
export function statementsNamed(lists: readonly (readonly ConcurrentStatement[])[], step: string): ConcurrentStatement[] {
  const name = step.toLowerCase().replace(/\(.*\)$/, '');
  const labeled = lists.flatMap((list) => list.filter((statement) => statement.label === name));
  if (labeled.length > 0) return labeled;
  const index = UNLABELED.exec(name)?.groups?.index;
  if (index === undefined) return [];
  return lists.flatMap((list) => {
    const unlabeled = list.filter((statement) => statement.label === undefined);
    const found = unlabeled[Number(index)];
    return found === undefined ? [] : [found];
  });
}
