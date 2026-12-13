// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix that writes a new value in place of an assigned one, with the
 * `use` clause it needs: shared by the advice on type errors (typeAdvice.ts) and
 * on failed range checks (rangeAdvice.ts). The `use` clause check is shared with
 * the Quick Fix that converts one side of an operator (operandAdvice.ts). Pure.
 */

import type { QuickFix } from './diagnosticAdvice';
import { canBe, mayHaveSameBits, typeOfValue } from './operationTypes';
import type { Family } from './typeFamilies';
import { lacksUseClause, mayUseName } from './useClauseFix';
import type { VhdlDeclarations } from './vhdlDeclarations';
import { codeShape, namedParts, widthOf, type Assignment } from './vhdlExpression';
import { isSamePackage, packageDeclaring, type VhdlPackage } from './vhdlPackages';

/** A line, in its file. */
export interface AssignmentPlace {
  readonly lines: readonly string[];
  readonly declarations: VhdlDeclarations;
  /** 1-based. */
  readonly line: number;
}

/** The value to write, and the type it must have: that of the target. */
export interface Rewritten {
  readonly text: string;
  readonly wanted: Family;
}

/** The library functions `value` calls, each with its package. */
function libraryCallsIn(value: string): { readonly pkg: VhdlPackage; readonly name: string }[] {
  return namedParts(value).flatMap(({ name }) => {
    const pkg = packageDeclaring(name.text);
    return pkg === undefined ? [] : [{ pkg, name: name.text }];
  });
}

/** The package whose `use` clause new code needs, if any. */
export interface LibraryUse {
  readonly pkg?: VhdlPackage;
}

/**
 * What `code` needs to call its library functions on `place`'s line: the `use`
 * clause the file lacks. Undefined when the file's `use` clauses rule a call out,
 * or when it lacks two: a Quick Fix adds one.
 */
export function libraryUseOf(code: string, { lines, line }: AssignmentPlace): LibraryUse | undefined {
  const calls = libraryCallsIn(code);
  if (!calls.every((call) => mayUseName(lines, line, call))) return undefined;
  const missing = calls.filter((call) => lacksUseClause(lines, line, call.pkg)).map((call) => call.pkg);
  const [pkg] = missing;
  if (pkg === undefined) return {};
  return missing.every((other) => isSamePackage(other, pkg)) ? { pkg } : undefined;
}

const ENDS_STATEMENT = /^\s*;\s*$/;

/**
 * Whether the value is all the statement assigns: a run's failed check names only
 * the line, so in `LEDR <= a when s = '1' else b;` it may have been `b` that failed.
 */
export function isOnlyValue({ value }: Assignment, { lines, line }: AssignmentPlace): boolean {
  return ENDS_STATEMENT.test(codeShape(lines[line - 1] ?? '').slice(value.end));
}

/**
 * The Quick Fix that writes `rewritten.text` as the assigned value, with the `use` clause
 * it needs. Only when the new value has no other number of bits than the target when
 * both are known, and `retypeFix` can write it.
 */
export function rewriteFix(rewritten: Rewritten, assignment: Assignment, place: AssignmentPlace): QuickFix | undefined {
  const bits = typeOfValue(rewritten.text, place)?.bits;
  const targetBits = widthOf(assignment.target.text, place.line, place.declarations);
  return mayHaveSameBits(bits, targetBits) ? retypeFix(rewritten, assignment, place) : undefined;
}

/**
 * As `rewriteFix`, whatever the number of bits: the advice on the next run is about those
 * (convertedBitsFix.ts). Only when all of the old value is on this line, and the new one
 * has the type `wanted` and calls no function the file's `use` clauses rule out.
 */
export function retypeFix({ text: rewritten, wanted }: Rewritten, assignment: Assignment, place: AssignmentPlace): QuickFix | undefined {
  const { value, isComplete } = assignment;
  const hasType = canBe(typeOfValue(rewritten, place), wanted);
  const use = isComplete && hasType ? libraryUseOf(rewritten, place) : undefined;
  return use && { kind: 'convertValue', written: value.text, start: value.start, conversion: rewritten, ...use };
}
