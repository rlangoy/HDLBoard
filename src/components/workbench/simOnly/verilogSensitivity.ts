// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * `always @(a)` whose block also uses `b` (docs/impl_sim_only_warnings.md § 3.4): the
 * simulator runs the block when `a` changes, and synthesis builds logic that follows `b`
 * too. Says only what is sure to be a signal of the module that something else drives:
 * a value the block computes itself, a loop variable, a parameter, a signal that never
 * changes, an array of words (no event control may list one) and what a task is called with
 * are left out. Pure.
 */

import type { UnitText } from '../tbDetect/rules';
import { closingBracket, topLevelItems } from './brackets';
import { escapeRegExp } from './constructText';
import type { Found } from './constructs';
import { verilogConstants, verilogElaborationNames, verilogSignalNames, verilogWordArrays, declaredRanges } from './verilogDeclarations';
import { statementEnd } from './verilogStatements';
import { alwaysBlocks, feedbackTargets, listedClock, type AlwaysBlock } from './verilogRegisters';

/** Where a statement may start: after another one, a condition, a case label, a delay, `else`, or a `begin` or `end`, named or not. */
const STATEMENT_START = String.raw`(?:^|[;):]|\belse\b|\bendcase\b|\b(?:begin|end)\b(?:\s*:\s*\w+)?|#\s*\w+)\s*`;
/** `x = `, `x[3:0] <= `, `x += ` and `x++` as a statement. */
const ASSIGNED_NAME = new RegExp(String.raw`${STATEMENT_START}([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)*(?:<?=(?!=)|[-+*/%&|^]=|\+\+|--)`, 'g');
/** `{carry, sum} = ` as a statement. */
const ASSIGNED_CONCATENATION = new RegExp(String.raw`${STATEMENT_START}\{([^{}]*)\}\s*<?=(?!=)`, 'g');
/** The variable a `for` counts with. */
const LOOP_VARIABLE = /\bfor\s*\(\s*(?:(?:integer|int)\s+)?([A-Za-z_]\w*)\s*=/g;
/** `show(a);`, `$display("%b", a);`: a task called as a statement. */
const TASK_CALL = new RegExp(String.raw`${STATEMENT_START}(?!(?:if|case|casex|casez|for|while|repeat|wait)\b)\$?[A-Za-z_][\w$]*\s*\(`, 'g');
/** A name of its own: not a member (`.x`), a macro (`` `X ``), a function that is called or the digits of `4'b10`. */
const NAME = /(?<![\w.$`'])[A-Za-z_]\w*\b(?!\s*\()/g;
/** A number with a base: `8'hFF`, `4'sb10`. */
const BASED_NUMBER = /\d*\s*'[sS]?[bBoOdDhH]\s*[0-9a-fA-FxXzZ?_]+/g;

const namesIn = (text: string): string[] => [...text.replace(BASED_NUMBER, ' ').matchAll(NAME)].map((m) => m[0]);

/** Every name the block gives a value, in order. */
function assignedNames(body: string): string[] {
  const parts = [...body.matchAll(ASSIGNED_CONCATENATION)].flatMap((m) => topLevelItems(m[1]));
  const names = [...body.matchAll(ASSIGNED_NAME), ...body.matchAll(LOOP_VARIABLE)].map((m) => m[1]);
  return [...new Set([...names, ...parts.flatMap((part) => namesIn(part).slice(0, 1))])];
}

/** The body without the arguments of its task calls: a task may write them, and a printed value is no logic. */
function withoutTaskCalls(body: string): string {
  let out = body;
  for (const call of body.matchAll(TASK_CALL)) {
    const open = call.index + call[0].length - 1;
    const close = closingBracket(body, open);
    if (close > open) out = out.slice(0, open) + ' '.repeat(close - open) + out.slice(close);
  }
  return out;
}

/** The module's code outside its `initial` blocks, and in them. */
function splitInitial(t: UnitText): { readonly running: string; readonly initial: string } {
  let running = t.code;
  let initial = '';
  for (const block of t.unit.blocks.filter((b) => b.kind === 'initial')) {
    const [from, to] = [block.from - t.base, block.to - t.base];
    initial += `;${t.code.slice(from, to).replace(/^\s*initial\b/, '')}`;
    running = running.slice(0, from) + ' '.repeat(to - from) + running.slice(to);
  }
  return { running, initial };
}

/** The values an `assign` or a declaration gives the signal: `assign k = 5;`, `wire [3:0] k = 5;`. */
function continuousValues(code: string, name: string): string[] {
  const given = new RegExp(String.raw`(?<![\w.$])${escapeRegExp(name)}\s*(?:\[[^\]]*\]\s*)*=(?!=)([^;]*)`, 'g');
  return [...code.matchAll(given)].map((m) => topLevelItems(m[1])[0]);
}

/**
 * Whether a signal surely keeps one value while the simulation runs: it is given constants
 * only (`assign k = 4'd5;`), or a value in an `initial` block alone.
 */
function neverChanges(t: UnitText, signals: ReadonlySet<string>): (name: string) => boolean {
  const { running, initial } = splitInitial(t);
  const changing = new Set(assignedNames(running));
  const started = new Set(assignedNames(initial));
  return (name) => {
    if (changing.has(name)) return false;
    const values = continuousValues(running, name);
    return values.length > 0 ? values.every((value) => !namesIn(value).some((read) => signals.has(read))) : started.has(name);
  };
}

/** What the module declares, as far as a missing signal is concerned. */
interface ModuleSignals {
  /** The names an event control can list and something can change. */
  readonly listable: ReadonlySet<string>;
  readonly neverChanges: (name: string) => boolean;
  readonly feedsBack: (body: string) => boolean;
}

function moduleSignals(t: UnitText): ModuleSignals {
  const { code } = t;
  const signals = verilogSignalNames(code);
  const arrays = verilogWordArrays(code);
  const fixed = verilogElaborationNames(code);
  const constants = verilogConstants(code);
  const declarations = { constants, rangeOf: declaredRanges(code, constants) };
  return {
    listable: new Set([...signals].filter((name) => !arrays.has(name) && !fixed.has(name))),
    neverChanges: neverChanges(t, signals),
    feedsBack: (body) => feedbackTargets(body, declarations).length > 0,
  };
}

/** Whether the block has a list of plain signals: no edge, no `*`, and no clock, which needs its `posedge` first. */
const listsSignals = ({ control, edges, latch, levels }: AlwaysBlock): boolean =>
  namesIn(control).length > 0 && edges.length === 0 && !latch && listedClock(levels) === undefined;

/** The signals the block reads and does not list, in the order it reads them. */
function missingSignals({ control, body }: AlwaysBlock, { listable, neverChanges: isFixed }: ModuleSignals): string[] {
  const known = new Set([...namesIn(control), ...assignedNames(body)]);
  return [...new Set(namesIn(withoutTaskCalls(body)))].filter((name) => listable.has(name) && !known.has(name) && !isFixed(name));
}

/** The block with its own statement only: a generate `else always …` after it is another block. */
const ownStatement = (always: AlwaysBlock): AlwaysBlock => ({ ...always, body: always.body.slice(0, statementEnd(always.body, 0)) });

export function verilogSensitivityList(t: UnitText): Found[] {
  const blocks = alwaysBlocks(t).filter(listsSignals).map(ownStatement);
  if (blocks.length === 0) return [];
  const module = moduleSignals(t);
  return blocks.flatMap((always): Found[] => {
    const assigned = assignedNames(always.body);
    const missing = missingSignals(always, module);
    // A block that computes a value from itself needs a clock, not a longer list.
    if (missing.length === 0 || assigned.length === 0 || module.feedsBack(always.body)) return [];
    return [{ line: always.block.span.start, sensitivity: { missing, assigned } }];
  });
}
