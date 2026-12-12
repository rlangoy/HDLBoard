// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { Advice } from './diagnosticAdvice';
import type { LocatedDiagnostic } from './diagnosticLocation';
import { adviceText, verilogAdviceText as text } from './diagnosticText';
import type { SourceToken } from './symbols/sourceTokens';
import { declaredNameIndices } from './verilogDeclaredNames';
import { needsPreprocessing } from './verilogDirectives';
import { portAt, type ModulePorts } from './verilogPorts';

interface AssignmentPlace {
  readonly diagnostic: LocatedDiagnostic;
  readonly file: {
    readonly lines: readonly string[];
    readonly ports: readonly ModulePorts[];
    readonly significant: readonly SourceToken[];
  };
  readonly tokens: readonly Omit<SourceToken, 'line'>[];
}

const NOT_FUNCTION = /^Object (\w+) in .+ is not a function\.$/;

/** Restrict examples to a single complete statement, excluding comments and trailing code. */
const SIMPLE_ASSIGNMENT = /^(assign\s+)?([a-zA-Z_][\w$]*(?:\s*\[[\w$ :]+\])?)\s*(=<|<=|===?|=)\s*([^\s;=<>][^;]*;)$/;

export function functionCallAdvice(place: AssignmentPlace): Advice | undefined {
  const { diagnostic } = place;
  const name = NOT_FUNCTION.exec(diagnostic.message)?.[1];
  if (!name || needsPreprocessing(place.file.significant)) return undefined;
  return portSelection(place, name);
}

export function assignmentAdvice(place: AssignmentPlace): Advice | undefined {
  const { file, diagnostic, tokens } = place;
  if (!tokens.length || needsPreprocessing(file.significant)) return undefined;
  const bit = portSelection(place);
  if (bit) return bit;
  const start = tokens[0].start;
  const statement = file.lines[diagnostic.line - 1].slice(start, tokens[tokens.length - 1].end);
  const match = SIMPLE_ASSIGNMENT.exec(statement);
  if (!match) return undefined;
  const [, assign, target, operator, expression] = match;
  const corrected = `assign ${target} = ${expression}`;
  if (!assign) return /^<?=$/.test(operator) ? assignmentOutsideAlways(place, corrected) : undefined;
  if (operator === '=') return undefined;
  const index = start + statement.indexOf(operator);
  return { headline: text.assignOperator(operator, corrected), span: { start: index, end: index + operator.length } };
}

/** A statement of its own in the module: a wire lacks `assign`, a `reg` belongs in `always`. */
function assignmentOutsideAlways(place: AssignmentPlace, corrected: string): Advice | undefined {
  const before = moduleTokensBefore(place);
  if (before.at(-1)?.text !== ';' || before.some((token) => PROCEDURAL.has(token.text))) return undefined;
  const target = place.tokens[0];
  if (declares(before, VARIABLE_TYPES, target.text)) {
    return { headline: adviceText.regDrivenByAssign(target.text), span: { start: target.start, end: target.end } };
  }
  if (!declares(before, NET_TYPES, target.text)) return undefined;
  return { headline: text.missingAssign(corrected), insertionIndex: target.start };
}

/** After one of these, a bare assignment can be correct, so nothing is said about it. */
const PROCEDURAL: ReadonlySet<string> = new Set(['always', 'always_ff', 'always_comb', 'always_latch', 'initial', 'function', 'task', 'begin', '@']);
const VARIABLE_TYPES: ReadonlySet<string> = new Set(['reg', 'integer', 'logic']);
const NET_TYPES: ReadonlySet<string> = new Set(['wire', 'output']);

/** The tokens of the module around the reported line, down to the line before it. */
function moduleTokensBefore({ diagnostic, file }: AssignmentPlace): readonly SourceToken[] {
  const module = file.ports.find((m) => m.firstLine <= diagnostic.line && diagnostic.line <= m.lastLine);
  if (!module) return [];
  return file.significant.filter((token) => token.line >= module.firstLine - 1 && token.line < diagnostic.line - 1);
}

function declares(tokens: readonly SourceToken[], types: ReadonlySet<string>, name: string): boolean {
  return tokens.some((token, i) => types.has(token.text) && declaredNameIndices(tokens, i).some((j) => tokens[j].text === name));
}

function portSelection({ diagnostic, tokens, file }: AssignmentPlace, name?: string): Advice | undefined {
  if (!name && tokens[0].text !== 'assign' && tokens[1]?.text !== '(') return undefined;
  for (const [i, token] of tokens.entries()) {
    if (name && token.text !== name) continue;
    if (tokens[i + 1]?.text !== '(' || tokens[i + 3]?.text !== ')') continue;
    if (!['number', 'identifier'].includes(tokens[i + 2].type)) continue;
    if (!portAt(file.ports, diagnostic.line, token.text)) continue;
    const selection = `${token.text}[${tokens[i + 2].text}]`;
    return { headline: text.portIndex(selection), span: { start: token.start, end: tokens[i + 3].end } };
  }
  return undefined;
}
