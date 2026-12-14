// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An argument of a call or a port map together with the parameter or port it goes to: what
 * the advice on its length (argumentAdvice.ts) and on its type (argumentTypeAdvice.ts)
 * share. Pure.
 */

import type { ValueSlot } from './assignmentFix';
import { argumentsOn, type CallArgument } from './callArguments';
import type { Advice } from './diagnosticAdvice';
import { rangeText } from './diagnosticText';
import type { FormalLookup, KnownFormal } from './formalLookup';
import type { VhdlDeclarations } from './vhdlDeclarations';

/** A line of a file, and the parameters and ports its calls can have. */
export interface CallPlace {
  readonly lines: readonly string[];
  readonly declarations: VhdlDeclarations;
  /** 1-based. */
  readonly line: number;
  readonly formals: FormalLookup;
}

export interface KnownArgument {
  readonly argument: CallArgument;
  readonly formal: KnownFormal;
}

function known(argument: CallArgument, place: CallPlace): KnownArgument[] {
  const { callee, isComplete } = argument;
  // An object by that name is an array, and this one index or slice of it.
  const isArray = callee.kind === 'subprogram' && place.declarations.objectAt(callee.name, place.line) !== undefined;
  const formal = isArray || !isComplete ? undefined : place.formals(callee, argument.formal, place.declarations);
  return formal === undefined ? [] : [{ argument, formal }];
}

/** The arguments on the line that are all on it and whose parameter is known, an outer call's before an inner one's. */
export function knownArguments(place: CallPlace): KnownArgument[] {
  return argumentsOn(place.lines, place.line).flatMap((argument) => known(argument, place));
}

/** The innermost argument that `caret` is in: of `f(g(a))` at `a`, that of `g`. */
export function argumentAround(place: CallPlace, caret: number): KnownArgument | undefined {
  const around = argumentsOn(place.lines, place.line).filter(({ value }) => value.start <= caret && caret < value.end);
  const [found] = around.slice(-1).flatMap((argument) => known(argument, place));
  return found;
}

export function argumentSlot({ argument, formal }: KnownArgument): ValueSlot {
  const { callee, value, isComplete } = argument;
  return { value, isComplete, bits: formal.bits, fixOf: (conversion) => ({ kind: 'convertArgument', callee, formal: argument.formal, ...conversion }) };
}

/** What every advice on an argument shows: the argument underlined, and the declaration it has to fit. */
export function shownArgument({ argument, formal }: KnownArgument, { line }: CallPlace): Advice {
  const { value } = argument;
  const { declaration } = formal;
  const isElsewhere = declaration !== undefined && declaration.line !== line;
  return {
    span: { start: value.start, end: value.end },
    ...(isElsewhere && { relatedLine: declaration.line, relatedNote: rangeText.declaredHere(formal.name, declaration.typeText) }),
  };
}
