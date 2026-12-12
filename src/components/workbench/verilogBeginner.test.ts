// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, revealTarget } from './diagnosticAdvice';
import { locateDiagnostics } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';

const demo = [
  'module demo (',
  '    input wire [9:0] SW,',
  '    output wire [9:0] LEDR',
  ');',
  '    assign LEDR = SW;',
  'endmodule',
].join('\n');

/** Replay Icarus 13.0 messages through the same path as the editor. */
function diagnostics(content: string, output: string) {
  const snapshot = { files: [{ id: 'demo', name: 'demo.v', content }] };
  const located = locateDiagnostics(parseDiagnostics(output), snapshot, snapshot.files);
  return adviseDiagnostics(located, snapshot);
}

function statement(code: string, message = 'syntax error') {
  return diagnostics(demo.replace('assign LEDR = SW;', code), 'demo.v:5: ' + message)[0].advice;
}

describe('separators and the insertion point', () => {
  const missingComma = diagnostics(demo.replace('SW,', 'SW  // switches'), 'demo.v:3: syntax error');

  test('a port list needs a comma', () => {
    expect(missingComma[0].advice?.headline).toContain('comma');
  });

  test('the comma goes before the trailing comment', () => {
    expect(revealTarget(missingComma)).toEqual({ fileId: 'demo', line: 2, index: '    input wire [9:0] SW'.length });
  });

  test('a closed port list still needs a semicolon', () => {
    expect(diagnostics(demo.replace(');', ')'), 'demo.v:5: syntax error')[0].advice?.headline).toContain('missing `;`');
  });

  test('a final assignment puts the caret after the last token', () => {
    const broken = demo.replace('SW;', 'SW // missing');
    expect(revealTarget(diagnostics(broken, 'demo.v:6: syntax error'))?.index).toBe('    assign LEDR = SW'.length);
  });

  test('Icarus can report the following assignment first', () => {
    const broken = demo.replace('SW;', 'SW\n    assign LEDR = 0;');
    const log = 'demo.v:6: syntax error\ndemo.v:5: error: Syntax error in left side of continuous assignment.';
    expect(revealTarget(diagnostics(broken, log))).toEqual({ fileId: 'demo', line: 5, index: '    assign LEDR = SW'.length });
  });
});

describe('continuous assignments', () => {
  test.each(['=<', '<=', '=='])('uses one equals sign in place of %s', (operator) => {
    expect(statement(`assign LEDR ${operator} SW;`)?.headline).toContain('`assign LEDR = SW;`');
  });

  test('a comparison in the expression is not the assignment operator', () => {
    expect(statement('assign LEDR = SW == 0;')?.headline).toBeUndefined();
  });

  test('suggests assign at module level', () => {
    expect(statement('LEDR = SW;')?.headline).toContain('`assign LEDR = SW;`');
  });

  test('does not suggest assign in a procedure', () => {
    const code = demo.replace('assign LEDR = SW;', 'always @(*) begin\n    LEDR = SW;\n    end');
    expect(diagnostics(code, 'demo.v:6: syntax error')[0].advice?.headline).toBeUndefined();
  });
});

describe('names and bit selection', () => {
  test.each(['sw', "SWW['sd0]", "sw['sd1]"])('matches the source identifier in %s', (name) => {
    const source = name.replace("'sd", '');
    const error = "error: Unable to bind wire/reg/memory `" + name + "' in `demo'";
    expect(statement('assign LEDR = ' + source + ';', error)?.headline).toContain('mean `SW`');
  });

  test('distinguishes a port from a function', () => {
    const advice = statement('assign LEDR[0] = SW(0);', 'error: Object SW in demo is not a function.');
    expect(advice?.headline).toContain('`SW[0]`');
  });

  test('recognizes a parenthesized target on a syntax error', () => {
    expect(statement('assign LEDR(0) = SW(0);')?.headline).toContain('`LEDR[0]`');
  });
});
