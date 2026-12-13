// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on an argument with another number of bits than its parameter or port, as in
 * `l3 <= f(l10);`: what both have, and a Quick Fix that makes the argument fit
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.11). Pure.
 */

import type { ValueSlot } from './assignmentFix';
import { argumentsOn, type CallArgument } from './callArguments';
import type { Advice } from './diagnosticAdvice';
import { rangeText } from './diagnosticText';
import type { FormalLookup, KnownFormal } from './formalLookup';
import { bitsOfValue, fitSlot, type FittedVector } from './vectorFit';
import type { VhdlDeclarations } from './vhdlDeclarations';

/** A line of a file, and the parameters and ports its calls can have. */
export interface CallPlace {
  readonly lines: readonly string[];
  readonly declarations: VhdlDeclarations;
  /** 1-based. */
  readonly line: number;
  readonly formals: FormalLookup;
}

/** An argument that is certain to have other bits than its parameter. */
interface WrongArgument {
  readonly argument: CallArgument;
  readonly formal: KnownFormal;
  readonly bits: number;
}

/** Advice without a way to fit the argument, and with one when there is. */
export interface ArgumentAdvice {
  readonly plain: Advice;
  readonly fitted?: Advice;
}

function checked(argument: CallArgument, place: CallPlace): WrongArgument | undefined {
  const { callee, value, isComplete } = argument;
  // An object by that name is an array, and this one index or slice of it.
  const isArray = callee.kind === 'subprogram' && place.declarations.objectAt(callee.name, place.line) !== undefined;
  if (isArray || !isComplete) return undefined;
  const formal = place.formals(callee, argument.formal, place.declarations);
  const bits = formal && bitsOfValue(value.text, place);
  return formal !== undefined && bits !== undefined && bits !== formal.bits ? { argument, formal, bits } : undefined;
}

function slotOf({ argument, formal }: WrongArgument): ValueSlot {
  const { callee, value, isComplete } = argument;
  return { value, isComplete, bits: formal.bits, fixOf: (conversion) => ({ kind: 'convertArgument', callee, formal: argument.formal, ...conversion }) };
}

/** The argument made to fit. One that has to stay a name can only be a slice of itself. */
function fittedTo(wrong: WrongArgument, place: CallPlace): FittedVector | undefined {
  const { argument, formal } = wrong;
  const fitted = fitSlot({ text: argument.value.text, wanted: formal.family }, slotOf(wrong), place);
  const isSlice = fitted?.kind === 'lowestBits' && fitted.vector === argument.value.text;
  return isSlice || !formal.needsName ? fitted : undefined;
}

function adviceOn(wrong: WrongArgument, place: CallPlace): ArgumentAdvice {
  const { argument, formal, bits } = wrong;
  const { callee, value } = argument;
  const { declaration } = formal;
  const isElsewhere = declaration !== undefined && declaration.line !== place.line;
  const shown = {
    span: { start: value.start, end: value.end },
    ...(isElsewhere && { relatedLine: declaration.line, relatedNote: rangeText.declaredHere(formal.name, declaration.typeText) }),
  };
  const words = { value: value.text, valueBits: bits, formal: formal.name, callee, formalBits: formal.bits };
  const fitted = fittedTo(wrong, place);
  return {
    plain: { headline: rangeText.argumentLength(words), ...shown },
    ...(fitted && { fitted: { headline: rangeText.fittedArgument(words, fitted), ...shown, fix: fitted.fix } }),
  };
}

/** The advice on the argument at `caret`, or, for a failed run, whose error has no column, on the first that is wrong. */
export function adviseArgumentLength(place: CallPlace, caret: number | undefined): ArgumentAdvice | undefined {
  const isMeant = ({ value }: CallArgument) => caret === undefined || (value.start <= caret && caret < value.end);
  const meant = argumentsOn(place.lines, place.line).filter(isMeant);
  // GHDL's column is in the argument itself: of `f(g(a))` at `a`, that of `g`, the last.
  const candidates = caret === undefined ? meant : meant.slice(-1);
  const [wrong] = candidates.flatMap((argument) => checked(argument, place) ?? []);
  return wrong && adviceOn(wrong, place);
}
