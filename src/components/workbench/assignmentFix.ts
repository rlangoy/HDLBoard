// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix that writes a new value in place of an assigned one, or of an argument,
 * with the `use` clause it needs: shared by the advice on type errors (typeAdvice.ts),
 * on failed range checks (rangeAdvice.ts) and on arguments (argumentAdvice.ts). The `use` clause check is shared with
 * the Quick Fix that converts one side of an operator (operandAdvice.ts). Pure.
 */

import type { ValueConversion } from './conversionFix';
import type { QuickFix } from './diagnosticAdvice';
import { canBe, mayHaveSameBits, typeOfValue } from './operationTypes';
import type { Family } from './typeFamilies';
import { lacksUseClause, mayUseName } from './useClauseFix';
import type { VhdlDeclarations } from './vhdlDeclarations';
import { namedParts, widthOf, type Piece, type ValueAssignment } from './vhdlExpression';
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

/** A value that can be written anew: an assigned one, or an argument. */
export interface ValueSlot {
  readonly value: Piece;
  /** All of the value is on this line. */
  readonly isComplete: boolean;
  /** The number of bits that is needed, when known. */
  readonly bits?: number;
  readonly fixOf: (conversion: ValueConversion) => QuickFix;
}

export function assignedSlot({ target, value, isComplete }: ValueAssignment, { line, declarations }: AssignmentPlace): ValueSlot {
  const bits = widthOf(target.text, line, declarations);
  return { value, isComplete, bits, fixOf: (conversion) => ({ kind: 'convertValue', target: target.text, ...conversion }) };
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

/**
 * The Quick Fix that writes `rewritten.text` in `slot`, with the `use` clause it needs.
 * Only when the new value has no other number of bits than is needed when both are
 * known, and `retypedSlotFix` can write it.
 */
export function slotFix(rewritten: Rewritten, slot: ValueSlot, place: AssignmentPlace): QuickFix | undefined {
  const bits = typeOfValue(rewritten.text, place)?.bits;
  return mayHaveSameBits(bits, slot.bits) ? retypedSlotFix(rewritten, slot, place) : undefined;
}

/**
 * As `slotFix`, whatever the number of bits. Only when all of the old value is on this
 * line, and the new one has the type `wanted` and calls no function the file's `use`
 * clauses rule out.
 */
function retypedSlotFix({ text, wanted }: Rewritten, { value, isComplete, fixOf }: ValueSlot, place: AssignmentPlace): QuickFix | undefined {
  const hasType = canBe(typeOfValue(text, place), wanted);
  const use = isComplete && hasType ? libraryUseOf(text, place) : undefined;
  return use && fixOf({ written: value.text, start: value.start, conversion: text, ...use });
}

/** `slotFix` for an assigned value. */
export function rewriteFix(rewritten: Rewritten, assignment: ValueAssignment, place: AssignmentPlace): QuickFix | undefined {
  return slotFix(rewritten, assignedSlot(assignment, place), place);
}

/** As `rewriteFix`, whatever the number of bits: the advice on the next run is about those (vectorFit.ts). */
export function retypeFix(rewritten: Rewritten, assignment: ValueAssignment, place: AssignmentPlace): QuickFix | undefined {
  return retypedSlotFix(rewritten, assignedSlot(assignment, place), place);
}
