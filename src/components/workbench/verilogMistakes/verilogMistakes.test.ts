// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Beginners' mistakes, replayed: the source, what the backend sent about it (real Icarus
 * 13.0 output), and what the student reads. `expected` lists every message shown on a
 * line, muted ones left out; `caret` is where the editor goes, `line:index`.
 */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, adviseLogDiagnostics, revealTarget, type AdvisedDiagnostic } from '../diagnosticAdvice';
import { locateDiagnostics } from '../diagnosticLocation';
import { parseDiagnostics } from '../diagnostics';
import cases from '../fixtures/verilog-mistakes.json';

type MistakeCase = (typeof cases)[number];

function advise({ source, output, runs }: Pick<MistakeCase, 'source' | 'output' | 'runs'>): AdvisedDiagnostic[] {
  const snapshot = { files: [{ id: 'f', name: 'demo.v', content: source }] };
  const located = locateDiagnostics(parseDiagnostics(output), snapshot, snapshot.files);
  return (runs ? adviseLogDiagnostics : adviseDiagnostics)(located, snapshot);
}

const shown = (advised: readonly AdvisedDiagnostic[]): string[] =>
  advised.filter((d) => d.advice?.followOnOf === undefined).map((d) => `${d.line}: ${d.advice?.headline ?? d.message}`);

function caretOf(advised: readonly AdvisedDiagnostic[]): string | undefined {
  const target = revealTarget(advised);
  if (target === undefined) return undefined;
  return target.index === undefined ? `${target.line}` : `${target.line}:${target.index}`;
}

const named = cases.map((item) => [item.name, item] as const);
const failing = named.filter(([, item]) => !item.runs);

describe('a beginner\'s mistake', () => {
  test.each(named)('%s: the message', (_name, item) => {
    expect(shown(advise(item))).toEqual(item.expected);
  });

  test.each(failing)('%s: the caret', (_name, item) => {
    expect(caretOf(advise(item))).toBe(item.caret);
  });

  test.each(named)('%s: never only compiler jargon', (_name, item) => {
    expect(shown(advise(item)).filter((text) => /: (?:syntax error|Syntax error|Invalid module)/.test(text))).toEqual([]);
  });
});

/** A line Icarus rejected for another reason than the word on it. */
const headlineOn = (source: string, line: number): string | undefined =>
  advise({ source, output: `demo.v:${line}: syntax error`, runs: false })[0].advice?.headline;

const inModule = (line: string): string => `module demo (input [9:0] SW);\n${line}\nendmodule\n`;

describe('words that are right in Verilog, on a line with another mistake', () => {
  test.each([
    ['`or` in an event control', '  always @(posedge a or negedge b) q <= @;'],
    ['a gate called `and`', '  and g (y, a, b) @;'],
    ['a time', '  #10ns @;'],
    ['a sized number', "  wire [3:0] y = 4'hA @;"],
  ])('%s is left alone', (_what, line) => {
    expect(headlineOn(inModule(line), 2)).toBeUndefined();
  });

  test('a signal the student named `signal` is left alone', () => {
    expect(headlineOn(inModule('  wire signal;\n  assign signal = @;'), 3)).toBeUndefined();
  });
});

describe('a line whose neighbours look like a mistake', () => {
  test('the first statement after a case value needs no `begin`', () => {
    const source = inModule("  always @(*)\n    case (SW[0])\n      1'b0:\n        y = a @ b;");
    expect(headlineOn(source, 5)).toBeUndefined();
  });

  test('a wire in a generate block is allowed', () => {
    expect(headlineOn(inModule('  generate if (1) begin\n    wire t @;'), 3)).toBeUndefined();
  });

  test('`else` may belong to an `if` inside the open `begin`', () => {
    const source = inModule('  always @(*) if (SW[0]) begin\n    if (SW[1])\n      y = 1;\n    else');
    expect(headlineOn(source, 5)).toBeUndefined();
  });
});

describe('text that is not code', () => {
  test('a VHDL word in a comment is not a mistake', () => {
    expect(headlineOn(inModule('  wire y @; // signal a : std_logic; then'), 2)).toBeUndefined();
  });

  test('a VHDL word in a string is not a mistake', () => {
    expect(headlineOn(inModule('  initial $display("if a then b") @;'), 2)).toBeUndefined();
  });

  test('`/*` after `//` opens no comment', () => {
    expect(headlineOn(inModule('  // see a/*\n  wire y @;'), 3)).toBeUndefined();
  });
});

const EXAMPLES = import.meta.glob<string>('../boardExamples/**/*.v', { query: '?raw', import: 'default', eager: true });

/** The advice on a file's lines, as if Icarus had rejected each of them in turn. */
const adviceOnEveryLine = (source: string): string[] =>
  source.split('\n').flatMap((_, i) => headlineOn(source, i + 1) ?? []);

describe('valid code has no mistake to explain', () => {
  test.each(Object.entries(EXAMPLES))('%s', (_path, source) => {
    expect(adviceOnEveryLine(source.replace(/\r\n/g, '\n'))).toEqual([]);
  });
});
