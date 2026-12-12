// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, diagnosticTarget, revealTarget } from './diagnosticAdvice';
import type { LocatedDiagnostic } from './diagnosticLocation';
import { indexToGhdlColumn } from './ghdlColumn';
import { quickFixEdit } from './quickFixEdit';

const header = [
  'library ieee;',
  'use ieee.std_logic_1164.all;',
  'entity demo is',
  '  port (SW : in std_logic_vector(9 downto 0);',
  '        LEDR : out std_logic_vector(9 downto 0));',
  'end entity;',
  'architecture rtl of demo is',
  'begin',
];

function error(line: number, message: string, column?: number): LocatedDiagnostic {
  return { fileId: 'demo', severity: 'error', details: [], line, message, column };
}

function advise(lines: string[], errors: LocatedDiagnostic[]) {
  const file = { id: 'demo', name: 'demo.vhdl', content: lines.join('\n') };
  return adviseDiagnostics(errors, { files: [file] });
}

function statement(text: string, message: string, caret?: number) {
  const column = caret === undefined ? undefined : indexToGhdlColumn(text, caret);
  return advise([...header, text, 'end architecture;'], [error(header.length + 1, message, column)])[0];
}

describe('two indexed ports with the same range', () => {
  const bounds = 'index (10) out of bounds (9 downto 0)';

  test.each([
    ['\tLEDR(0) <= SW(10);', 'SW'],
    ['LEDR(10) <= SW(0);', 'LEDR'],
  ])('marks the offending operand in %s', (text, name) => {
    const { advice } = statement(text, bounds, text.indexOf('10'));
    expect(text.slice(advice?.span?.start, advice?.span?.end)).toBe(name + '(10)');
  });

  test('a runtime check with no column can identify a unique literal', () => {
    expect(statement('LEDR(0) <= SW(10);', bounds).advice?.headline).toContain('outside `SW`');
  });

  test('a runtime check with two possible signals avoids guessing', () => {
    expect(statement('LEDR(i) <= SW(j);', bounds).advice?.headline).toContain('array on this line');
  });

  test('the compiler column distinguishes two identical literals', () => {
    const text = 'LEDR(10) <= SW(10);';
    expect(statement(text, bounds, text.lastIndexOf('10')).advice?.headline).toContain('outside `SW`');
  });

  test('does not blame the left side when the right side has an unknown range', () => {
    const text = 'LEDR(0) <= external_bus(10);';
    expect(statement(text, bounds, text.indexOf('10')).advice?.headline).toContain('array on this line');
  });

  test('a valid literal cannot explain a runtime index failure', () => {
    expect(statement('LEDR(i) <= SW(3);', bounds).advice?.headline).toContain('outside `LEDR`');
  });
});

describe('missing IEEE library', () => {
  const lines = header.slice(1);
  const missing = error(1, 'no declaration for "ieee"', 5);
  const dependent = error(3, 'no declaration for "std_logic_vector"', 17);

  test('offers to put the library before the use clause', () => {
    const fix = advise(lines, [missing])[0].advice?.fix;
    expect(fix && quickFixEdit(lines.join('\r\n'), fix, 1)).toMatchObject({ offset: 0, text: 'library ieee;\r\n' });
  });

  test('groups dependent types under the failed use clause regardless of error order', () => {
    expect(advise(lines, [dependent, missing])[0].advice?.followOnOf).toBe(1);
  });

  test('still suggests a correction for an unrelated misspelling', () => {
    const typo = error(8, 'no declaration for "sww"', 9);
    expect(advise([...lines, 'LEDR <= SWW;'], [missing, typo])[1].advice?.headline).toContain('mean `SW`');
  });

  test('two imports get one fix before the first use clause', () => {
    const imports = ['use ieee.std_logic_1164.all;', 'use ieee.numeric_std.all;'];
    const [first, second] = advise(imports, [missing, { ...missing, line: 2 }]);
    expect([first.advice?.fix?.kind, second.advice?.followOnOf]).toEqual(['addIeeeLibrary', 1]);
  });

  test('an edit that added the library makes the old fix unnecessary', () => {
    expect(quickFixEdit(header.join('\n'), { kind: 'addIeeeLibrary' }, 2)).toBeUndefined();
  });

  test('handles a use clause after a different library on the same line', () => {
    const text = 'library work; use ieee.std_logic_1164.all;';
    expect(quickFixEdit(text, { kind: 'addIeeeLibrary' }, 1)).toMatchObject({ offset: 0, text: 'library ieee;\n' });
  });

  test('the next entity has its own context', () => {
    const next = [...lines, 'end architecture;', 'entity another is', 'port (a : in std_logic_vector);'];
    const result = advise(next, [missing, { ...dependent, line: next.length, column: 14 }]);
    expect(result[1].advice?.fix?.kind).toBe('addUseClause');
  });
});

describe('starter syntax', () => {
  test('typing a missing semicolon at the revealed caret completes the assignment', () => {
    const text = '\tLEDR <= SW';
    const diagnostic = statement(text, "';' expected at end of signal assignment", text.length);
    expect(revealTarget([diagnostic])?.index).toBe(text.length);
  });

  test('the console link points before a trailing comment', () => {
    const text = 'LEDR <= SW--comment';
    const diagnostic = statement(text, "';' expected at end of signal assignment", text.indexOf('--'));
    expect(diagnosticTarget(diagnostic).index).toBe(text.indexOf('--'));
  });

  test('explains double quotes on a bit with the GHDL 6 library location', () => {
    const message = "can't match string literal with type anonymous enumeration subtype defined at ../../src/ieee2008/std_logic_1164.vhdl:92:32";
    expect(statement('LEDR(0) <= "1";', message, 11).advice?.headline).toContain("single quotes");
  });

  test('shows how to index with parentheses', () => {
    expect(statement('LEDR[0] <= SW[0];', "']' is expected instead of '<integer>'", 5).advice?.headline).toContain('LEDR(0)');
  });

  test('avoids suggesting an invalid bit literal for a two-state bit', () => {
    const diagnostic = statement('flag <= "Z";', 'can\'t match string literal with type BIT', 8);
    expect(diagnostic.advice?.headline).not.toContain("'Z'");
  });

  test('finds then on the following line', () => {
    const lines = [...header, "if SW(0) = '1' and", "   SW(1) = '1' then"];
    const diagnostic = error(header.length + 1, 'a generate statement must have a label', 1);
    expect(advise(lines, [diagnostic])[0].advice?.headline).toContain('process');
  });

  test('explains where a sequential if belongs', () => {
    expect(statement("if SW(0) = '1' then", 'a generate statement must have a label', 0).advice?.headline).toContain('process');
  });

  test('leaves the original label diagnostic for a real generate', () => {
    expect(statement('if ENABLED generate', 'a generate statement must have a label', 0).advice?.headline).toBeUndefined();
  });
});
