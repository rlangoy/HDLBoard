// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * GHDL's errors about an argument that does not fit its parameter or port: up to four for
 * one mistake, on two or three lines. The advice (argumentTypeAdvice.ts) is about one of
 * them, and the others then say nothing more. Pure.
 */

import type { AdvisedDiagnostic } from './diagnosticAdvice';

const CANT_ASSOCIATE = /^can't associate (?<actual>.+) with (?:(?:constant|signal|variable) interface|port) "(?<formal>\w+)"$/;
/** Before it, about a function: at the `(` of the call. */
const CANNOT_MATCH = /^cannot match function "\w+" with actuals$/;
/** After it, when the parameter is declared in another file; in the same one it is a detail. */
const FORMAL_TYPE = /^\(type of (?:(?:constant|signal|variable) interface|port) "\w+" is .+\)$/;
const NO_OPERATOR = /^(?:no function declarations for operator|operator) "/;
const ACTUAL_TYPE = /^\(type of .+ is (?:a subtype of )?"?(?<type>\w+)"?\)$/;

/** The parameter or port that GHDL says the argument does not fit. */
export function unfitFormal(message: string): string | undefined {
  return CANT_ASSOCIATE.exec(message)?.groups?.formal;
}

/** GHDL's name of the argument's type, in the first line after the message. */
export function ghdlTypeOfActual([first = '']: readonly string[]): string | undefined {
  return FORMAL_TYPE.test(first) ? undefined : ACTUAL_TYPE.exec(first)?.groups?.type;
}

function hasHeadline(diagnostic: AdvisedDiagnostic | undefined): boolean {
  return diagnostic?.advice?.headline !== undefined;
}

/** `l3 + 1` has no type, as the error before it says: that it fits no parameter only follows from that. */
function followsFromOperator({ message, details }: AdvisedDiagnostic, before: AdvisedDiagnostic | undefined): boolean {
  const isOperator = CANT_ASSOCIATE.exec(message)?.groups?.actual.startsWith('operator ') === true;
  return isOperator && ghdlTypeOfActual(details) === undefined && hasHeadline(ifSays(NO_OPERATOR, before));
}

/** `diagnostic` when its message is of the kind `pattern` is for. */
function ifSays(pattern: RegExp, diagnostic: AdvisedDiagnostic | undefined): AdvisedDiagnostic | undefined {
  return diagnostic !== undefined && pattern.test(diagnostic.message) ? diagnostic : undefined;
}

/** The errors around the one at `index` that the student need not read; none when no advice says what is wrong. */
function repeatsAround(advised: readonly AdvisedDiagnostic[], index: number): AdvisedDiagnostic[] {
  const error = advised[index];
  const header = ifSays(CANNOT_MATCH, advised[index - 1]);
  const cause = advised[header === undefined ? index - 1 : index - 2];
  const group = [header, error, ifSays(FORMAL_TYPE, advised[index + 1])].filter((member) => member !== undefined);
  if (followsFromOperator(error, cause)) return group;
  const told = [error, header].find(hasHeadline);
  return told === undefined ? [] : group.filter((member) => member !== told);
}

/** `advised` with one message for each argument that does not fit, when there is advice on it; the rest only in the tooltip. */
export function withOneMessageAnArgument(advised: readonly AdvisedDiagnostic[]): AdvisedDiagnostic[] {
  const repeats = new Set(advised.flatMap(({ message }, i) => (unfitFormal(message) === undefined ? [] : repeatsAround(advised, i))));
  return advised.map((diagnostic) => (repeats.has(diagnostic) ? { ...diagnostic, quiet: true } : diagnostic));
}
