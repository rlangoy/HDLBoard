// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on an argument with another number of bits than its parameter or port, as in
 * `l3 <= f(l10);`: what both have, and a Quick Fix that makes the argument fit
 * (docs/editor_diagnostics_range_and_type_advice.md § 1.11). Pure.
 */

import type { Advice } from './diagnosticAdvice';
import { rangeText } from './diagnosticText';
import { argumentAround, argumentSlot, knownArguments, shownArgument, type CallPlace, type KnownArgument } from './knownArgument';
import { bitsOfValue, fitSlot, type FittedVector } from './vectorFit';

/** An argument that is certain to have other bits than its parameter. */
interface WrongArgument extends KnownArgument {
  readonly bits: number;
  readonly formalBits: number;
}

/** Advice without a way to fit the argument, and with one when there is. */
export interface ArgumentAdvice {
  readonly plain: Advice;
  readonly fitted?: Advice;
}

function checked(known: KnownArgument, place: CallPlace): WrongArgument[] {
  const formalBits = known.formal.bits;
  const bits = formalBits === undefined ? undefined : bitsOfValue(known.argument.value.text, place);
  return formalBits === undefined || bits === undefined || bits === formalBits ? [] : [{ ...known, bits, formalBits }];
}

/** The argument made to fit. One that has to stay a name can only be a slice of itself. */
function fittedTo(wrong: WrongArgument, place: CallPlace): FittedVector | undefined {
  const { argument, formal } = wrong;
  const fitted = fitSlot({ text: argument.value.text, wanted: formal.family }, argumentSlot(wrong), place);
  const isSlice = fitted?.kind === 'lowestBits' && fitted.vector === argument.value.text;
  return isSlice || formal.takesOnly === undefined ? fitted : undefined;
}

function adviceOn(wrong: WrongArgument, place: CallPlace): ArgumentAdvice {
  const { argument, formal, bits, formalBits } = wrong;
  const shown = shownArgument(wrong, place);
  const words = { value: argument.value.text, valueBits: bits, formal: formal.name, callee: argument.callee, formalBits };
  const fitted = fittedTo(wrong, place);
  return {
    plain: { headline: rangeText.argumentLength(words), ...shown },
    ...(fitted && { fitted: { headline: rangeText.fittedArgument(words, fitted), ...shown, fix: fitted.fix } }),
  };
}

/** The advice on the argument at `caret`, or, for a failed run, whose error has no column, on the first that is wrong. */
export function adviseArgumentLength(place: CallPlace, caret: number | undefined): ArgumentAdvice | undefined {
  const around = caret === undefined ? undefined : argumentAround(place, caret);
  const candidates = caret === undefined ? knownArguments(place) : around ? [around] : [];
  const [wrong] = candidates.flatMap((known) => checked(known, place));
  return wrong && adviceOn(wrong, place);
}
