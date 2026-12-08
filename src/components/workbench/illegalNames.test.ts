// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, revealTarget, type AdvisedDiagnostic } from './diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from './diagnosticLocation';
import { parseDiagnostics } from './diagnostics';
import { isMuted } from './diagnosticStore';
import { EXAMPLE_FILES } from './files';
import { ILLEGAL_NAME_CAPTURES } from './illegalNames.captures';
import { illegalNames, nextCodeAfter, unitsIn } from './illegalNames';

function namesIn(code: string): string[] {
  return illegalNames(code).map((name) => `${name.text}:${name.problem.kind}`);
}

describe('illegalNames', () => {
  test.each([
    ['signal 1KHz : std_logic;', '1KHz:startsWithDigit'],
    ['x <= not _1KHz;', '_1KHz:startsWithUnderscore'],
    ['signal x_ : bit;', 'x_:endsWithUnderscore'],
    ['signal a__b : bit;', 'a__b:doubleUnderscore'],
    ['signal tellerø : bit;', 'tellerø:notAscii'],
    ['signal ærfugl : bit;', 'ærfugl:notAscii'],
    ['q <= 2y;', '2y:startsWithDigit'],
    ['signal 1e3x : bit;', '1e3x:startsWithDigit'],
    ['signal x, 9b : bit;', '9b:startsWithDigit'],
    ['signal _ : bit;', '_:startsWithUnderscore'],
    // A time unit after the digits, but declared: an illegal name, not a time.
    ['signal 1ns : bit;', '1ns:startsWithDigit'],
    ['signal a, 2sec: bit;', '2sec:startsWithDigit'],
    ['signal 1ns, other : bit;', '1ns:startsWithDigit'],
    ['port (a, 3ms, b : in bit);', '3ms:startsWithDigit'],
    // Where a declaration names what it declares, even a number is meant as a name.
    ['signal 1e3 : bit;', '1e3:startsWithDigit'],
    ['variable 42, v : integer;', '42:startsWithDigit'],
    // Outside the BMP, and an accent written as its own character.
    ['signal a𝒳b : bit;', 'a𝒳b:notAscii'],
    ['signal café : bit;', 'café:notAscii'],
  ])('%s', (code, expected) => {
    expect(namesIn(code)).toEqual([expected]);
  });

  test('the place of each name, on its own line', () => {
    expect(illegalNames('-- top\n    x <= 1KHz and _y;')).toEqual([
      { line: 2, start: 9, end: 13, text: '1KHz', problem: { kind: 'startsWithDigit' } },
      { line: 2, start: 18, end: 20, text: '_y', problem: { kind: 'startsWithUnderscore' } },
    ]);
  });

  test('the character that is not allowed is named', () => {
    expect(illegalNames('signal høyde_ø : bit;')[0].problem).toEqual({ kind: 'notAscii', char: 'ø' });
  });

  test.each([
    ['numbers', 'x := 1_000 + 16#FF_FF# + 2#1010# + 1.5e-3 + 2.0E+6 + 3e2 + 8#17#e1;'],
    ['bit strings', 'x <= x"FF" & X"0F" & b"01" & 8x"FF" & 12UX"ABC" & 7d"12" & 4sb"1010" & o"7";'],
    ['a time without its space (GHDL explains it)', 'constant d : time := 10ns + 5 us + 2ms + 1sec;'],
    ['strings', 'report "a__b _x 1KHz y_ ø" & "say ""_x""";'],
    ['character literals', "x <= '_'; y <= 'ø'; z <= std_logic'('1');"],
    ['comments', "x <= '0'; -- 1KHz _x a__b ø"],
    ['block comments over lines', '/* 1KHz\n _x a__b */ x <= y; /* ø */'],
    ['extended identifiers', 'signal \\1KHz bus\\ : bit;'],
    ['attributes', "if clk'event and x'length = 8 and v'high > 0 then"],
    ['legal names', 'signal clk_50, a1_b2, X, CLOCK_50, HEX0_N : std_logic;'],
    ['numbers in declarations', 'signal c : integer range 0 to 7 := 3; constant t : time := 5ns; variable v : bit_vector(3 downto 0);'],
    ['a time in a statement', 'q <= 1ns; wait for 10ns; x := (1ns, 2ns);'],
  ])('no name in %s', (_what, code) => {
    expect(namesIn(code)).toEqual([]);
  });

  test('a unit the file declares is a value without its space, not a name', () => {
    const units = 'type distance is range 0 to 1000\n  units\n    mm;\n    cm = 10 mm; -- km\n  end units;\n';
    expect(namesIn(`${units}constant w : distance := 2cm + 3mm + 4km;`)).toEqual(['4km:startsWithDigit']);
  });

  test('a unit declared in another file (a package) counts too', () => {
    const units = unitsIn(['package p is type d is range 0 to 9 units mm; cm = 10 mm; end units; end;', 'q <= 2cm;']);
    expect(illegalNames('q <= 2cm;', units)).toEqual([]);
    expect(illegalNames('q <= 2cm;')).toHaveLength(1);
  });

  test('a comment marker inside a string does not hide a later units block', () => {
    const code = 'report "/*";\ntype d is range 0 to 9 units mm; cm = 10 mm; end units;\nq <= 2cm;';
    expect(namesIn(code)).toEqual([]);
  });

  test('a units block inside a string declares no unit', () => {
    expect(namesIn('report "units y; end units";\nq <= 2y;')).toEqual(['2y:startsWithDigit']);
  });

  test('a commented-out units block declares no unit', () => {
    expect(namesIn('-- units y; end units;\nq <= 2y;')).toEqual(['2y:startsWithDigit']);
  });

  test('the letter outside the BMP is named whole', () => {
    expect(illegalNames('signal a𝒳 : bit;')[0].problem).toEqual({ kind: 'notAscii', char: '𝒳' });
  });

  test('a block comment ends where it is closed', () => {
    expect(namesIn('/* a */ _x; /* b\n c */ y_;')).toEqual(['_x:startsWithUnderscore', 'y_:endsWithUnderscore']);
  });

  /** The project's own VHDL: starter designs, fixtures, book chapters. None is illegal. */
  function vhdlFilesUnder(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return vhdlFilesUnder(path);
      return /\.vhdl?$/i.test(entry.name) ? [path] : [];
    });
  }

  test('no false positive in any VHDL file of the project', () => {
    const files = [...vhdlFilesUnder('tests'), ...vhdlFilesUnder('public'), ...vhdlFilesUnder('demo')];
    const found = files.flatMap((file) => illegalNames(readFileSync(file, 'utf8')).map((n) => `${file}:${n.line}: ${n.text}`));
    const examples = EXAMPLE_FILES.filter((file) => file.folder === 'vhdl').flatMap((file) => illegalNames(file.content));
    expect(files.length).toBeGreaterThan(10);
    expect(found).toEqual([]);
    expect(examples).toEqual([]);
  });
});

describe('nextCodeAfter', () => {
  const lines = ['    a <= 0;   ', '', '  -- note', '\t  1KHz <= x;'];

  test('past spaces, empty lines and comments', () => {
    expect(nextCodeAfter(lines, 1, 11)).toEqual({ line: 4, index: 3 });
  });

  test('on code, the place itself', () => {
    expect(nextCodeAfter(lines, 1, 4)).toEqual({ line: 1, index: 4 });
  });

  test('nothing after the end', () => {
    expect(nextCodeAfter(['x;  '], 1, 2)).toBeUndefined();
  });
});

describe('advice on illegal names (measured GHDL output)', () => {
  function advised(id: string): { advised: AdvisedDiagnostic[]; lines: string[] } {
    const capture = ILLEGAL_NAME_CAPTURES.find((c) => c.id === id);
    if (capture === undefined) throw new Error(`no capture ${id}`);
    const snapshot: RunSnapshot = { files: [{ id: 'f', name: 't.vhdl', content: capture.content }] };
    const located = locateDiagnostics(parseDiagnostics(capture.output), snapshot, snapshot.files);
    return { advised: adviseDiagnostics(located, snapshot), lines: capture.content.split('\n') };
  }

  /** The errors left in view: line, underlined text and headline. */
  function shown(id: string): string[] {
    const { advised: all, lines } = advised(id);
    return all
      .filter((d) => d.severity === 'error' && !isMuted(d))
      .map((d) => {
        const span = d.advice?.span;
        const word = span ? lines[d.line - 1].slice(span.start, span.end) : '';
        return `${d.line} ${word}: ${d.advice?.headline ?? d.message}`;
      });
  }

  test("the user's file: both names explained, every other error muted", () => {
    expect(shown('pwm-1khz')).toEqual([
      '14 1KHz: `1KHz` is not a valid VHDL name: a name must start with a letter, not a digit.',
      '21 1KHz: `1KHz` is not a valid VHDL name: a name must start with a letter, not a digit.',
      '21 _1KHz: `_1KHz` is not a valid VHDL name: a name must start with a letter, not `_`.',
    ]);
  });

  test("the user's file: the muted errors name the line of the illegal name", () => {
    const muted = advised('pwm-1khz').advised.filter(isMuted);
    const byLine = new Map(muted.map((d) => [`${d.line}:${d.column}`, d.advice?.followOnOf]));
    expect(byLine.get('14:11')).toBe(14);
    expect(byLine.get('20:29')).toBe(21);
    expect(byLine.get('25:13')).toBe(21);
    expect(byLine.get('30:1')).toBe(21);
  });

  test("the user's file: the editor goes to the first name", () => {
    const target = revealTarget(advised('pwm-1khz').advised);
    expect(target).toMatchObject({ line: 14, index: 11 });
  });

  test.each([
    ['starts-with-digit', '9 1KHz: `1KHz` is not a valid VHDL name: a name must start with a letter, not a digit.'],
    ['starts-with-underscore', '9 _x: `_x` is not a valid VHDL name: a name must start with a letter, not `_`.'],
    ['ends-with-underscore', '9 x_: `x_` is not a valid VHDL name: a name cannot end with `_`.'],
    ['double-underscore', '9 a__b: `a__b` is not a valid VHDL name: two `_` in a row are not allowed — use a single `_`.'],
    [
      'not-ascii',
      '9 tellerø: `tellerø` is not a valid VHDL name: `ø` is not allowed — use only the letters a–z, digits and `_`.',
    ],
    ['used-starts-with-digit', '11 2y: `2y` is not a valid VHDL name: a name must start with a letter, not a digit.'],
    ['second-in-list', '9 9b: `9b` is not a valid VHDL name: a name must start with a letter, not a digit.'],
  ])('%s: one error, saying the rule', (id, expected) => {
    expect(shown(id)).toEqual([expected]);
  });

  test('a time without its space keeps GHDL’s own message', () => {
    expect(shown('time-without-space')).toEqual(['9 ns: space is required between number and unit name']);
  });

  test('a unit the file declares keeps GHDL’s own message too', () => {
    expect(shown('custom-unit-without-space')).toEqual(['7 cm: space is required between number and unit name']);
  });

  test('a unit from a package in another file keeps GHDL’s own message', () => {
    const declaring = [
      'package p is',
      '    type distance is range 0 to 1000000',
      '        units',
      '            mm;',
      '            cm = 10 mm;',
      '    end units;',
      'end package;',
    ].join('\n');
    const using = ['use work.p.all;', 'package q is', '    constant width : distance := 2cm;', 'end package;'].join('\n');
    const snapshot: RunSnapshot = {
      files: [
        { id: 'p', name: 'p.vhdl', content: declaring },
        { id: 'q', name: 'q.vhdl', content: using },
      ],
    };
    // Measured: `ghdl -a --std=08 p.vhdl`, then the same for q.vhdl.
    const output = 'q.vhdl:3:35:error: space is required between number and unit name';
    const located = locateDiagnostics(parseDiagnostics(output), snapshot, snapshot.files);
    expect(adviseDiagnostics(located, snapshot)[0].advice?.headline).toBeUndefined();
  });

  test('a real missing `;` on the line before the name stays shown', () => {
    expect(shown('missing-semicolon-before-name')).toEqual([
      '13 _x: `_x` is not a valid VHDL name: a name must start with a letter, not `_`.',
      '12 r: missing ";" at end of statement',
    ]);
  });
});
