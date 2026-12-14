// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a missing package: where `use ieee.numeric_std.all;` goes in
 * a VHDL file, and whether the file can take it. Pure: it reads the source text
 * and returns an insertion; applying it is the editor's job.
 */

import { offsetOfLine } from './diagnosticLocation';
import { indentOf, lineEnding, splitLines, type TextEdit } from './textLines';
import { tokenizeVhdlLine } from './vhdlHighlight';
import {
  isSamePackage,
  libraryClauseText,
  needsLibraryClause,
  packageDeclaring,
  packagePath,
  packagesClashingWith,
  useClauseText,
  type VhdlPackage,
} from './vhdlPackages';

/** One `library` or `use` clause: `use ieee.numeric_std.all, work.defs.all;` has two names. */
interface ContextClause {
  readonly keyword: 'library' | 'use';
  /** 1-based. */
  readonly line: number;
  /** As written, lower case: `ieee`, or `ieee.numeric_std.all`. */
  readonly names: readonly string[];
}

const CLAUSE = /^(?<keyword>library|use)\s+(?<names>.+)$/i;
/** The words that start a primary design unit: each gets the context clauses written just before it. */
const PRIMARY_UNIT = /^\s*(?:entity|package|configuration)\b/i;
const ARCHITECTURE = /^\s*architecture\b/i;
/** `entity work.sub` on a line of its own, after its label: an instance, and no unit. */
const INSTANCE_OF_UNIT = /^\s*\w+\s+\w+\s*\./;

function codeOf(line: string): string {
  return tokenizeVhdlLine(line)
    .filter((token) => token.type !== 'comment')
    .map((token) => token.text)
    .join('');
}

/** The clauses of one line; a line may hold several (`library ieee; use ieee.std_logic_1164.all;`). */
function clausesOnLine(text: string, line: number): ContextClause[] {
  return codeOf(text)
    .split(';')
    .flatMap((statement) => {
      const groups = CLAUSE.exec(statement.trim())?.groups;
      if (groups === undefined) return [];
      const keyword = groups.keyword.toLowerCase() as ContextClause['keyword'];
      const names = groups.names.split(',').map((name) => name.replace(/\s+/g, '').toLowerCase());
      return [{ keyword, line, names }];
    });
}

/** The 1-based lines that start a design unit, one that begins as `start`, up to `last`. */
function unitStarts(lines: readonly string[], last: number, start: RegExp): number[] {
  const startsUnit = (text: string) => start.test(text) && !INSTANCE_OF_UNIT.test(codeOf(text));
  return lines.slice(0, last).flatMap((text, i) => (startsUnit(text) ? [i + 1] : []));
}

/** The clauses right above the unit that starts on line `start`, with only empty lines and comments between them. */
function clausesAbove(lines: readonly string[], start: number): ContextClause[] {
  const clauses: ContextClause[] = [];
  for (let line = start - 1; line >= 1; line--) {
    const onLine = clausesOnLine(lines[line - 1], line);
    if (onLine.length === 0 && codeOf(lines[line - 1]).trim() !== '') break;
    clauses.unshift(...onLine);
  }
  return clauses;
}

/** The context of the code on a line: the clauses that apply to it, and where its design unit starts. */
interface Context {
  readonly clauses: readonly ContextClause[];
  /** The first line of the primary unit the line belongs to; undefined when none is above it. */
  readonly unitStart?: number;
}

/**
 * A context clause applies to the next design unit only (and that unit's architecture or
 * body), so the clauses that apply to `line` are those between the unit before its own
 * and its own, and those right above its architecture. With no unit above the
 * line, every clause above it counts.
 */
function contextOf(lines: readonly string[], line: number): Context {
  const starts = unitStarts(lines, line, PRIMARY_UNIT);
  const unitStart = starts[starts.length - 1];
  const after = starts[starts.length - 2] ?? 0;
  const end = unitStart ?? line;
  const clauses = lines.slice(after, end - 1).flatMap((text, i) => clausesOnLine(text, after + i + 1));
  const architecture = unitStarts(lines, line, ARCHITECTURE).at(-1);
  const hasOwnClauses = unitStart !== undefined && architecture !== undefined && architecture > unitStart;
  return { clauses: hasOwnClauses ? [...clauses, ...clausesAbove(lines, architecture)] : clauses, unitStart };
}

function usesPackage(clauses: readonly ContextClause[], pkg: VhdlPackage): boolean {
  return clauses.some(
    (clause) =>
      clause.keyword === 'use' &&
      clause.names.some((name) => {
        const [library = '', packageName = ''] = name.split('.');
        return isSamePackage({ library, name: packageName }, pkg);
      }),
  );
}

/** What the `use` clauses that apply to `line` name, in lower case: `work.parts.all`. */
export function usedNames(lines: readonly string[], line: number): string[] {
  return contextOf(lines, line).clauses.flatMap(({ keyword, names }) => (keyword === 'use' ? names : []));
}

/**
 * False when the `use` clauses above `line` name parts of `pkg` (`use
 * ieee.std_logic_1164.std_logic;`) and `name` is not among them, or use a package
 * that clashes with it, whose `name` is another one. With no clause for either,
 * the context may be in the entity's own file.
 */
export function mayUseName(lines: readonly string[], line: number, { pkg, name }: { readonly pkg: VhdlPackage; readonly name: string }): boolean {
  const { clauses } = contextOf(lines, line);
  if (packagesClashingWith(pkg).some((other) => usesPackage(clauses, other))) return false;
  const parts = clauses
    .filter((clause) => clause.keyword === 'use')
    .flatMap((clause) => clause.names.map((used) => used.split('.')))
    .filter(([library = '', packageName = '']) => isSamePackage({ library, name: packageName }, pkg))
    .map(([, , part]) => part);
  return parts.length === 0 || parts.includes('all') || parts.includes(name.toLowerCase());
}

/**
 * Whether the code on `line` needs a new `use` clause for `pkg`. Never with no
 * entity or package above it: its clauses may be in the entity's own file.
 */
export function lacksUseClause(lines: readonly string[], line: number, pkg: VhdlPackage): boolean {
  const { clauses, unitStart } = contextOf(lines, line);
  return unitStart !== undefined && !usesPackage(clauses, pkg);
}

function declaresLibrary(clauses: readonly ContextClause[], library: string): boolean {
  const wanted = library.toLowerCase();
  return clauses.some((clause) => clause.keyword === 'library' && clause.names.includes(wanted));
}

/** A failed use clause explains missing names only within its own design unit. */
export function failedImportLine(
  source: { readonly lines: readonly string[]; readonly failedIeeeUses: ReadonlySet<number> },
  line: number,
  name: string,
): number | undefined {
  const pkg = packageDeclaring(name);
  if (pkg?.library !== 'ieee') return undefined;
  const prefix = packagePath(pkg) + '.';
  return contextOf(source.lines, line).clauses.find((clause) =>
    source.failedIeeeUses.has(clause.line) && clause.keyword === 'use' &&
    clause.names.some((used) => used === prefix + 'all' || used === prefix + name.toLowerCase()),
  )?.line;
}

/** One library clause covers all consecutive IEEE imports before the same unit. */
export function ieeeLibraryLine(lines: readonly string[], line: number): number | undefined {
  const use = lines[line - 1];
  if (!use) return undefined;
  const current = clausesOnLine(use, line);
  if (!current.some(usesIeee) || declaresLibrary(current, 'ieee')) return undefined;
  const preceding = clausesAbove(lines, line);
  if (declaresLibrary(preceding, 'ieee')) return undefined;
  return preceding.find(usesIeee)?.line ?? line;
}

function usesIeee(clause: ContextClause): boolean {
  return clause.keyword === 'use' && clause.names.some((name) => name.startsWith('ieee.'));
}

/** Recheck the current source so a Quick Fix left open during editing cannot add the library twice. */
export function addIeeeLibrary(content: string, line: number): TextEdit | undefined {
  const lines = splitLines(content);
  const anchor = ieeeLibraryLine(lines, line);
  if (anchor === undefined) return undefined;
  const offset = offsetOfLine(content, anchor);
  const clause = `${indentOf(lines[anchor - 1])}library ieee;`;
  return { offset, removed: 0, text: clause + lineEnding(content), caret: offset + clause.length };
}

/** The package already used above `line` that cannot be used together with `pkg` (`std_logic_arith` for `numeric_std`). */
export function clashingPackageInUse(content: string, pkg: VhdlPackage, line: number): VhdlPackage | undefined {
  const { clauses } = contextOf(splitLines(content), line);
  return packagesClashingWith(pkg).find((other) => usesPackage(clauses, other));
}

/** The first line that holds code, or line 1: a new context clause goes after a file's header comment. */
function firstCodeLine(lines: readonly string[]): number {
  const index = lines.findIndex((text) => codeOf(text).trim().length > 0);
  return index < 0 ? 1 : index + 1;
}

/** The new clauses, in order: `library ieee;` only when no clause above declares it. */
function newClauses(clauses: readonly ContextClause[], pkg: VhdlPackage): string[] {
  const library = needsLibraryClause(pkg) && !declaresLibrary(clauses, pkg.library);
  return library ? [libraryClauseText(pkg), useClauseText(pkg)] : [useClauseText(pkg)];
}

/** The file being edited: its text, its lines without line endings, and the line ending it uses. */
interface Source {
  readonly content: string;
  readonly lines: readonly string[];
  readonly eol: string;
}

function sourceOf(content: string): Source {
  return { content, lines: splitLines(content), eol: lineEnding(content) };
}

/** Under the last clause above the error, indented like it. */
function insertBelow({ content, lines, eol }: Source, anchor: number, added: readonly string[]): TextEdit {
  const indent = indentOf(lines[anchor - 1]);
  const block = added.map((clause) => `${indent}${clause}`).join(eol);
  if (anchor === lines.length) {
    return { offset: content.length, removed: 0, text: `${eol}${block}`, caret: content.length + eol.length + block.length };
  }
  const offset = offsetOfLine(content, anchor + 1);
  return { offset, removed: 0, text: `${block}${eol}`, caret: offset + block.length };
}

/** A unit with no clauses yet: the new ones go before it (or the file's first code), with a blank line after them. */
function insertBefore({ content, lines, eol }: Source, unitStart: number | undefined, added: readonly string[]): TextEdit {
  const offset = offsetOfLine(content, unitStart ?? firstCodeLine(lines));
  const block = added.join(eol);
  return { offset, removed: 0, text: `${block}${eol}${eol}`, caret: offset + block.length };
}

/**
 * Where `use <pkg>.all;` goes so that the code on `line` sees it: right below the
 * last `library`/`use` clause in front of that line's design unit (adding
 * `library ieee;` when it is missing), else just before the unit. `undefined` when
 * the package is already used there, or a package that clashes with it is.
 */
export function addUseClause(content: string, pkg: VhdlPackage, line: number): TextEdit | undefined {
  const source = sourceOf(content);
  const { clauses, unitStart } = contextOf(source.lines, line);
  if (usesPackage(clauses, pkg) || clashingPackageInUse(content, pkg, line)) return undefined;
  const added = newClauses(clauses, pkg);
  const anchor = clauses[clauses.length - 1]?.line;
  return anchor === undefined ? insertBefore(source, unitStart, added) : insertBelow(source, anchor, added);
}

