// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The VHDL constructs that only work in simulation (docs/impl_sim_only_warnings.md
 * § 3.1), with the exceptions of § 3.3. Each matches *operations*, never a bare
 * import (S10), but `vhdl-quartus-package`: a package Quartus Prime Lite lacks stops it
 * at the `use` clause itself (§ 3.6). Pure.
 */

import { withoutUseClauses, type UnitText } from '../tbDetect/rules';
import { bracketed, topLevel, unwrapped } from './brackets';
import { blockAt, inside, linesOf, matchesIn, statementFrom } from './constructText';
import { construct, fromRule, type Found, type SimOnlyConstruct } from './constructs';
import { QUARTUS_LACKS } from './quartusLacks';
import type { NamedQuartusPackage, QuartusPackage } from './types';
import { blankSource } from '../tbDetect/blank';
import { keepRanges } from '../tbDetect/lines';
import { conjuncts, EVENT_OPERAND, testsLevelOf } from './vhdlEdges';
import { elaborationFunctions, uncalledSubprograms } from './vhdlElaboration';
import { vhdlEdgeTemplate } from './vhdlRegisters';
import { isHidden } from './scan';

const WAIT_UNTIL = /\bwait\s+(?:until|on)\b/gi;
const ANY_WAIT = /\bwait\b/gi;
/** `rising_edge(`, `falling_edge(` or `'event`. */
const CLOCK_EDGE = /\b(?:rising_edge|falling_edge)\s*\(|'\s*event\b/i;
/** A whole operand that is one edge call: `rising_edge(clk)`, `falling_edge(k(0))`. */
const EDGE_CALL_OPERAND = /^(?:rising_edge|falling_edge)\s*\((?:[^()]|\([^()]*\))*\)$/i;
/** A whole operand that is one clock edge: an edge call, or `clk'event`. */
const isEdgeOperand = (operand: string): boolean => EDGE_CALL_OPERAND.test(operand) || EVENT_OPERAND.test(operand);
/** Outside parentheses, what would wake the process at other times too: a timeout, an `or` condition, a sensitivity clause. */
const OTHER_WAKE_UP = /\b(?:for|or|on)\b/i;

/** `clk'event` says only that the clock changed: it is an edge with a level test of the same signal beside it (`clk = '1'`). */
function hasDirection(edge: string, operands: readonly string[]): boolean {
  const signal = EVENT_OPERAND.exec(edge)?.[1];
  return signal === undefined || operands.some((operand) => testsLevelOf(signal, operand));
}

/**
 * A wait a synthesis tool takes as a clock: `wait until` one clock edge, as an operand of
 * the condition's `and`s (in parentheses or not, nested too), the other operands a level
 * enable: `wait until rising_edge(clk) and (a = '1' or b = '1')`, `wait until clk'event and
 * clk = '1'`. Not with `for`, `or` or `on` at the top level, not `not rising_edge(clk)`,
 * and not `clk'event` without a level test of `clk`: those resume the process at other
 * times too, or on either edge.
 */
function isClockEdgeWait(statement: string): boolean {
  const until = /^wait\s+until\b/i.exec(statement.trim());
  if (!until) return false;
  const condition = unwrapped(statement.trim().slice(until[0].length));
  if (OTHER_WAKE_UP.test(topLevel(condition))) return false;
  const operands = conjuncts(condition);
  const edges = operands.filter(isEdgeOperand);
  return edges.length === 1 && hasDirection(edges[0], operands) && operands.every((o) => isEdgeOperand(o) || !CLOCK_EDGE.test(o));
}

/** How many waits each process has that synthesis sees (not inside translate_off); counted once per unit. */
function synthesizedWaitsPerBlock(t: UnitText): Map<number, number> {
  const counts = new Map<number, number>();
  for (const [at] of matchesIn(t, ANY_WAIT)) {
    const block = blockAt(t, at);
    if (block && !isHidden(t.lineOf(at), t.simOnlyRegions)) counts.set(block.from, (counts.get(block.from) ?? 0) + 1);
  }
  return counts;
}

/**
 * `wait until rising_edge(clk);` as the only wait of its process: a clocked process
 * (§ 3.3), an enable joined by `and` included. Waits inside translate_off are not
 * synthesized, so they don't count; `rising_edge(a) or rising_edge(b)`, a timeout or an
 * `or` condition wakes the process at other times too.
 */
function waitUntilLines(t: UnitText): number[] {
  const waits = synthesizedWaitsPerBlock(t);
  const isClockedProcess = (at: number) => {
    const block = blockAt(t, at);
    return block !== undefined && waits.get(block.from) === 1 && isClockEdgeWait(statementFrom(t, at));
  };
  return linesOf(t, WAIT_UNTIL, (at) => !isClockedProcess(at));
}

const FILE_DECLARATION = /\bfile\s+\w+(?:\s*,\s*\w+)*\s*:/gi;
const FILE_CALL = /\b(?:readline|file_open|file_close|endfile)\s*\(/gi;
/** Text built in a `line` and printed: harmless where synthesis only evaluates it once. */
const TEXT_OUTPUT = [/\bvariable\s+\w+(?:\s*,\s*\w+)*\s*:\s*line\b/gi, /\bwriteline\s*\(/gi];

/**
 * Files, and text built in a `line` variable. A function evaluated only at elaboration
 * (a constant's value) may build and print text: Quartus and GHDL both synthesize it,
 * and the text never reaches the hardware (§ 3.3). Reading a file there still counts:
 * Quartus builds the constant without the file's contents.
 */
function fileOperations(t: UnitText): number[] {
  const files = [FILE_DECLARATION, FILE_CALL].flatMap((p) => matchesIn(t, p));
  const output = TEXT_OUTPUT.flatMap((p) => matchesIn(t, p));
  if (files.length === 0 && output.length === 0) return [];
  // A subprogram nothing calls runs nowhere; a function only constants call may print, not read files.
  const uncalled = uncalledSubprograms(t);
  const once = output.length === 0 ? [] : elaborationFunctions(t);
  const kept = [...files.filter(([at]) => !inside(at, uncalled)), ...output.filter(([at]) => !inside(at, uncalled) && !inside(at, once))];
  return kept.map(([at]) => t.lineOf(at));
}

const ENV_CALL = /\bstd\.env\.(?:stop|finish)\b/gi;
const USES_ENV = /\buse\s+std\.env\b/i;
const BARE_END_CALL = /(?:^|;|\bbegin\b|\bthen\b|\belse\b)\s*(stop|finish)\s*[;(]/gim;

/** `std.env.finish`, or `finish;` once `std.env` is used; never the `use` clause alone (S10). */
function endOfSimulation(t: UnitText): number[] {
  const calls = { ...t, code: withoutUseClauses(t.code) };
  const qualified = linesOf(calls, ENV_CALL);
  if (!USES_ENV.test(t.code)) return qualified;
  // The match may start at the `;` that ends the line before: the call's line is that of the match's end.
  const bare = matchesIn(calls, BARE_END_CALL).map(([at, m]) => t.lineOf(at + m[0].length - 1));
  return [...qualified, ...bare];
}

const PROTECTED_TYPE = /\btype\s+(\w+)\s+is\s+protected\b/gi;
const SHARED_VARIABLE = /\bshared\s+variable\s+\w+\s*:\s*(\w+)/gi;

/** A protected type, and every shared variable of one; a shared variable of an array type is a RAM (§ 3.3). */
function protectedTypes(t: UnitText): number[] {
  const declared = linesOf(t, PROTECTED_TYPE);
  const names = new Set([...t.code.matchAll(PROTECTED_TYPE)].map((m) => m[1].toLowerCase()));
  const shared = linesOf(t, SHARED_VARIABLE, (_at, m) => names.has(m[1].toLowerCase()));
  return [...declared, ...shared];
}

const REAL_SIGNAL = /\bsignal\s+\w+(?:\s*,\s*\w+)*\s*:\s*real\b/gi;
const REAL_PORT = /:\s*(?:(?:in|out|inout|buffer)\s+)?real\b/gi;

function realPorts(t: UnitText): number[] {
  return matchesIn(t, /\bport\s*\(/gi).flatMap(([at, match]) => {
    const open = at + match[0].length - 1;
    const ports = bracketed(t.code, open - t.base);
    return linesOf({ ...t, code: ports, base: open + 1 }, REAL_PORT);
  });
}

const QUARTUS_LACKS_NAMES: ReadonlySet<string> = new Set(QUARTUS_LACKS);
const isQuartusLacks = (name: string): name is QuartusPackage => QUARTUS_LACKS_NAMES.has(name);

/** `ieee.numeric_std_unsigned` as code names it, `ieee` first: not `work.ieee.fixed_pkg`. */
const QUARTUS_LACKS_NAME = new RegExp(String.raw`(?<!\.\s*)\bieee\s*\.\s*(${QUARTUS_LACKS.join('|')})\b`, 'gi');

/**
 * A signal, variable, constant or alias of the unit named `ieee`: then `ieee.fixed_pkg`
 * in the code is its field. Not a record's field named `ieee`, which hides nothing.
 */
const IEEE_OBJECT = /\b(?:signal|variable|constant|alias)\s+(?:\w+\s*,\s*)*ieee\b/i;

/** An extended identifier, `\debug ieee.fixed_pkg\` (a `\` in it doubled): one name, whatever it holds. */
const EXTENDED_IDENTIFIER = /\\(?:\\\\|[^\\\n])*\\/g;

/** The last source this check blanked, and its code: the check reads each unit of a file. */
let lastBlanked: { readonly source: string; readonly code: string } | undefined;

/**
 * The source blanked for this check: every extended identifier made spaces before the
 * comments and strings are, so a `--` in one (`\debug--old\`) is no comment here.
 * Offsets and lines are kept. Other constructs read the shared scan's code.
 */
function blankedForPackages(source: string): string {
  if (lastBlanked?.source !== source) {
    const masked = source.replace(EXTENDED_IDENTIFIER, (name) => ' '.repeat(name.length));
    lastBlanked = { source, code: blankSource('vhdl', masked, 'synthesis').code };
  }
  return lastBlanked.code;
}

/** The unit's code as this check reads it: from `blankedForPackages`, the gaps between its ranges blanked as in `unitText`. */
function packageText(unit: UnitText): UnitText {
  if (unit.source === undefined) return unit;
  const slice = blankedForPackages(unit.source).slice(unit.base, unit.base + unit.code.length);
  const local = unit.unit.ranges.map((r) => ({ from: r.from - unit.base, to: r.to - unit.base }));
  return { ...unit, code: local.length === 1 ? slice : keepRanges(slice, local) };
}

/** Whether `at` (in the unit's code) is in a `use` clause: `use` since the last `;`. */
function isInUseClause(code: string, at: number): boolean {
  const before = code.slice(0, at);
  return /\buse\b/i.test(before.slice(before.lastIndexOf(';') + 1));
}

/**
 * A package Quartus Prime Lite does not have, in a `use` clause or a name in the code
 * (`ieee.numeric_std_unsigned.to_integer(x)`): it stops there, with VHDL-2008 on too,
 * while GHDL simulates it. The name itself is the problem, so the one construct that
 * matches a name rather than an operation (S10's exception). On the line of the
 * package's name, every one of the line in one finding. A name in the code is no
 * package when the unit has an object named `ieee` (`ieee.fixed_pkg` is its field).
 */
function quartusPackages(unit: UnitText): Found[] {
  const t = packageText(unit);
  const byLine = new Map<number, NamedQuartusPackage[]>();
  const hasIeeeObject = IEEE_OBJECT.test(t.code);
  for (const [at, match] of matchesIn(t, QUARTUS_LACKS_NAME)) {
    if (hasIeeeObject && !isInUseClause(t.code, at - t.base)) continue;
    const name = (match[1] ?? '').toLowerCase();
    const line = t.lineOf(at + match[0].length - name.length);
    const named = byLine.get(line) ?? [];
    if (isQuartusLacks(name) && !named.some((each) => each.name === name)) byLine.set(line, [...named, { name, at: at + match[0].length - name.length }]);
  }
  return [...byLine].map(([line, quartusPackages]) => ({ line, quartusPackages }));
}

export const VHDL_CONSTRUCTS: readonly SimOnlyConstruct[] = [
  fromRule('vhdl-wait-for', 'never'),
  fromRule('vhdl-wait-forever', 'never'),
  construct('vhdl-wait-until', 'never', waitUntilLines),
  fromRule('vhdl-clock-gen', 'never'),
  construct('vhdl-file-io', 'never', fileOperations),
  construct('vhdl-end-sim', 'never', endOfSimulation),
  construct('vhdl-now', 'never', (t) => linesOf(t, /\bnow\b/gi)),
  construct('vhdl-access', 'never', (t) => linesOf(t, /\baccess\b|\bnew\b|\bdeallocate\s*\(/gi)),
  construct('vhdl-protected', 'never', protectedTypes),
  construct('vhdl-random', 'never', (t) => linesOf(t, /\buniform\s*\(/gi)),
  construct('vhdl-real-signal', 'never', (t) => [...linesOf(t, REAL_SIGNAL), ...realPorts(t)]),
  construct('vhdl-edge-template', 'never', vhdlEdgeTemplate),
  fromRule('vhdl-after', 'ignored'),
  fromRule('vhdl-assert', 'quiet', 'vhdl-report'),
  { ...construct('vhdl-quartus-package', 'warning', quartusPackages), readsOwnContext: true },
];
