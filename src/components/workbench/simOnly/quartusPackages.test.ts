// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { findingDiagnostics } from './findingDiagnostics';
import { BOARD_PORTS, checkOf, source, viewOf, vhdlDesign } from './simOnly.testSupport';
import { EMPTY_OVERRIDES } from '../tbDetect/types';

/** docs/impl_sim_only_warnings.md § 3.6: a package Quartus Prime Lite does not have. */

const DESIGN = vhdlDesign('top', BOARD_PORTS, 'LEDR <= SW;');

/** The design `top.vhd` with `clause` after `library ieee;`, line 2. */
const designWith = (clause: string): string => DESIGN.replace('library ieee;', `library ieee;\n${clause}`);

/** The design with `clause` right before `architecture`, on line 6. */
const architectureWith = (clause: string): string => DESIGN.replace('architecture rtl', `${clause}\narchitecture rtl`);

/** The design with `declarations` before `begin` and `body` as its statements. */
const designOf = (declarations: string, body: string): string => vhdlDesign('top', BOARD_PORTS, body).replace('\nbegin\n', `\n${declarations}\nbegin\n`);

/** The design with `declarations`, on one line, in its architecture's declarative part: signals and `use` clauses are legal there. */
const declaredWith = (declarations: string): string => designOf(`  ${declarations}`, '  LEDR <= SW;');

const HEADLINE = 'Quartus Prime Lite has no `numeric_std_unsigned`: it stops at this line.';

type Files = readonly { readonly name: string; readonly content: string }[];

function warningsIn(files: Files) {
  const sources = files.map(({ name, content }) => source(name, content));
  const check = checkOf(sources);
  const live = { analysis: viewOf(sources).raw, overrides: EMPTY_OVERRIDES, files: files.map(({ name, content }) => ({ id: name, content })) };
  return { check, diagnostics: findingDiagnostics(check.findings, live) };
}

const warningsOf = (content: string) => warningsIn([{ name: 'top.vhd', content }]);

/** Each warning of `top.vhd` as [line, severity, headline]. */
const shownOf = (content: string) => warningsOf(content).diagnostics.map((d) => [d.line, d.severity, d.advice?.headline]);

/** The headline of each warning of `top.vhd`. */
const headlinesOf = (content: string) => shownOf(content).map(([, , headline]) => headline);

/** Each warning as [file, line, headline]. */
const shownIn = (files: Files) => warningsIn(files).diagnostics.map((d) => [d.fileId, d.line, d.advice?.headline]);

/** Each finding as [construct, tier, line]. */
const findingsOf = (content: string) => warningsOf(content).check.findings.map(({ construct, tier, line }) => [construct, tier, line]);

describe('a package Quartus Prime Lite does not have', () => {
  test('use ieee.numeric_std_unsigned.all; is a finding of tier warning on its line', () => {
    expect(findingsOf(designWith('use ieee.numeric_std_unsigned.all;'))).toEqual([['vhdl-quartus-package', 'warning', 2]]);
  });

  test('the warning names the package', () => {
    expect(shownOf(designWith('use ieee.numeric_std_unsigned.all;'))).toEqual([[2, 'warning', HEADLINE]]);
  });

  test('the tooltip says what Quartus does and what to write instead', () => {
    expect(warningsOf(designWith('use ieee.numeric_std_unsigned.all;')).diagnostics[0]?.message).toBe(
      [
        "The simulator has this VHDL-2008 package, but Quartus Prime Lite 25.1, the DE1-SoC's tool, does not: it stopped here with Error 10481, even in VHDL-2008 mode.",
        'Use `ieee.numeric_std` instead (`use ieee.numeric_std.all;`), and calculate with `unsigned`, the result converted to the type it is assigned to:' +
          ' `std_logic_vector(unsigned(A) + unsigned(B))` into a `std_logic_vector`,' +
          ' `std_ulogic_vector(unsigned(A) + unsigned(B))` into a `std_ulogic_vector`,' +
          ' `to_integer(unsigned(A))` for a number.' +
          ' Beside `ieee.std_logic_arith` or `ieee.numeric_bit`, whose `unsigned` and `signed` have the same names, neither is seen:' +
          ' write `ieee.numeric_std.unsigned(A)`, or remove that `use` clause if nothing else needs it.',
      ].join('\n'),
    );
  });

  test('the design stays on the board: Quartus Prime Lite is one tool of several', () => {
    expect(warningsOf(designWith('use ieee.numeric_std_unsigned.all;')).check.groups.byFile.get('top.vhd')).toBe('rtl');
  });

  test.each(['numeric_bit_unsigned', 'fixed_pkg', 'float_pkg', 'fixed_float_types'])('use ieee.%s.all; warns too', (pkg) => {
    expect(shownOf(designWith(`use ieee.${pkg}.all;`))).toEqual([[2, 'warning', `Quartus Prime Lite has no \`${pkg}\`: it stops at this line.`]]);
  });

  test.each(['USE IEEE.NUMERIC_STD_UNSIGNED.ALL;', 'use ieee . numeric_std_unsigned . all;', 'use ieee.numeric_std_unsigned.to_integer;'])('`%s` is found', (clause) => {
    expect(findingsOf(designWith(clause))).toEqual([['vhdl-quartus-package', 'warning', 2]]);
  });

  test.each([
    ['numeric_std', designWith('use ieee.numeric_std.all;')],
    ['a comment', designWith('-- use ieee.numeric_std_unsigned.all;')],
    ['a package of the project named ieee', designWith('use work.ieee.fixed_pkg;')],
    [
      'a field of a record signal named ieee',
      designOf('  type bus_t is record\n    fixed_pkg : std_logic_vector(9 downto 0);\n  end record;\n  signal ieee : bus_t;', '  ieee.fixed_pkg <= SW;\n  LEDR <= ieee.fixed_pkg;'),
    ],
  ])('%s is no finding', (_, content) => {
    expect(findingsOf(content)).toEqual([]);
  });

  test('a testbench is no finding', () => {
    const testbench = 'library ieee;\nuse ieee.numeric_std_unsigned.all;\nentity top_tb is\nend entity;\narchitecture sim of top_tb is\nbegin\n  process begin wait for 10 ns; wait; end process;\nend architecture;\n';
    expect(checkOf([source('top_tb.vhd', testbench)]).findings).toEqual([]);
  });
});

describe('review round 1 of the Quartus package warning', () => {
  test("a clause right before the architecture, in the entity's file, warns on its line", () => {
    expect(shownOf(architectureWith('use ieee.numeric_std_unsigned.all;'))).toEqual([[6, 'warning', HEADLINE]]);
  });

  test('a clause before an architecture in its own file warns in that file', () => {
    const [entity, architecture] = DESIGN.split(/(?=architecture rtl)/);
    const files = [
      { name: 'top.vhd', content: entity ?? '' },
      { name: 'top_rtl.vhd', content: `library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std_unsigned.all;\n${architecture ?? ''}` },
    ];
    expect(shownIn(files)).toEqual([['top_rtl.vhd', 3, HEADLINE]]);
  });

  test('a name in the code with the package warns on its line', () => {
    expect(shownOf(designOf('  signal n : integer;', '  n <= ieee.numeric_std_unsigned.to_integer(SW);\n  LEDR <= SW;'))).toEqual([[10, 'warning', HEADLINE]]);
  });

  test('the tooltip fits a name in the code too', () => {
    const content = designOf('  signal n : integer;', '  n <= ieee.numeric_std_unsigned.to_integer(SW);\n  LEDR <= SW;');
    expect(warningsOf(content).diagnostics[0]?.message).toContain('`to_integer(unsigned(A))`');
  });

  test('two packages on one line are one warning naming both', () => {
    expect(shownOf(designWith('use ieee.fixed_pkg.all, ieee.float_pkg.all;'))).toEqual([[2, 'warning', 'Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']]);
  });

  test('the tooltip of two packages says what to write instead of each', () => {
    expect(warningsOf(designWith('use ieee.fixed_pkg.all, ieee.float_pkg.all;')).diagnostics[0]?.message.split('\n')).toHaveLength(3);
  });

  test('a clause over several lines warns on the line of the package', () => {
    expect(findingsOf(designWith('use\n  ieee.\n  numeric_std_unsigned.all;'))).toEqual([['vhdl-quartus-package', 'warning', 4]]);
  });

  test('fixed_pkg is not said to be all of fixed point', () => {
    expect(warningsOf(designWith('use ieee.fixed_pkg.all;')).diagnostics[0]?.message).not.toContain('no fixed-point types');
  });
});

describe('review round 2 of the Quartus package warning', () => {
  test('a clause before the architecture is read by this check only: use std.standard.now; is no finding', () => {
    expect(findingsOf(architectureWith('use std.standard.now;'))).toEqual([]);
  });

  test('a clause before the architecture leaves the design on the board', () => {
    expect(warningsOf(architectureWith('use std.standard.now;')).check.groups.byFile.get('top.vhd')).toBe('rtl');
  });

  test('two units sharing a line give one warning naming both packages', () => {
    const content = [
      'library ieee;',
      'use ieee.std_logic_1164.all;',
      'entity top is',
      `  port (${BOARD_PORTS});`,
      'end entity;',
      'library ieee; use ieee.fixed_pkg.all; architecture rtl of top is begin LEDR <= SW; end architecture; library ieee; use ieee.float_pkg.all; use ieee.std_logic_1164.all;',
      'entity other is',
      '  port (SW : in std_logic);',
      'end entity;',
      'architecture rtl of other is',
      'begin',
      'end architecture;',
      '',
    ].join('\n');
    expect(shownOf(content)).toEqual([[6, 'warning', 'Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']]);
  });
});

describe('review round 3 of the Quartus package warning', () => {
  test("a record's field named ieee hides no package", () => {
    const content = designOf('  type meta is record\n    ieee : bit;\n  end record;\n  signal n : integer;', '  n <= ieee.numeric_std_unsigned.to_integer(SW);\n  LEDR <= SW;');
    expect(findingsOf(content).map(([construct]) => construct)).toEqual(['vhdl-quartus-package']);
  });

  test('an extended identifier is no package', () => {
    expect(findingsOf(designOf(String.raw`  signal \ieee.fixed_pkg\ : std_logic_vector(9 downto 0);`, String.raw`  \ieee.fixed_pkg\ <= SW;` + '\n' + String.raw`  LEDR <= \ieee.fixed_pkg\;`))).toEqual([]);
  });
});

describe('review round 4 of the Quartus package warning', () => {
  test('a package name inside an extended identifier is no package', () => {
    const content = designOf(String.raw`  signal \debug ieee.fixed_pkg\ : std_logic;`, String.raw`  \debug ieee.fixed_pkg\ <= SW(0);` + '\n' + String.raw`  LEDR(0) <= \debug ieee.fixed_pkg\;`);
    expect(findingsOf(content)).toEqual([]);
  });

  test('an extended identifier holding "signal ieee" hides no package', () => {
    const content = designOf(String.raw`  signal \signal ieee\ : bit;` + '\n  signal n : integer;', '  n <= ieee.numeric_std_unsigned.to_integer(SW);\n  LEDR <= SW;');
    expect(findingsOf(content).map(([construct]) => construct)).toEqual(['vhdl-quartus-package']);
  });

  test('packages of two units on one line are named in the order they are written', () => {
    const content = [
      'library ieee;',
      'use ieee.std_logic_1164.all;',
      'entity a is',
      `  port (${BOARD_PORTS});`,
      'end entity;',
      'library ieee; use ieee.std_logic_1164.all; entity b is',
      `  port (${BOARD_PORTS});`,
      'end entity;',
      'library ieee; use ieee.fixed_pkg.all; architecture rtl of b is begin LEDR <= SW; end architecture; library ieee; use ieee.float_pkg.all; architecture rtl of a is begin LEDR <= SW; end architecture;',
      '',
    ].join('\n');
    expect(shownOf(content)).toEqual([[9, 'warning', 'Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']]);
  });
});

describe('review round 5 of the Quartus package warning', () => {
  test('an extended identifier with -- in it is no package', () => {
    expect(findingsOf(designOf(String.raw`  signal \debug ieee.fixed_pkg--old\ : bit;`, '  LEDR <= SW;'))).toEqual([]);
  });

  test.each([
    ['a comment', '/* float_pkg */ use ieee.fixed_pkg.all, ieee.float_pkg.all;'],
  ])('the order of the packages is not that of %s', (_, clause) => {
    expect(shownOf(designWith(clause)).map(([, , headline]) => headline)).toEqual(['Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']);
  });

  test('the order of the packages is not that of a name like it', () => {
    expect(headlinesOf(declaredWith('signal float_pkg_ok : bit; use ieee.fixed_pkg.all, ieee.float_pkg.all;'))).toEqual(['Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']);
  });
});

describe('review round 6 of the Quartus package warning', () => {
  test('a package named after an extended identifier with -- in it is found', () => {
    const content = designOf(String.raw`  signal \debug--old\ : integer;`, String.raw`  \debug--old\ <= ieee.numeric_std_unsigned.to_integer(SW);` + '\n  LEDR <= SW;');
    expect(findingsOf(content)).toEqual([['vhdl-quartus-package', 'warning', 10]]);
  });

  test.each([
    ['a signal of the same name', 'signal float_pkg : bit; use ieee.fixed_pkg.all, ieee.float_pkg.all;'],
    ['an extended identifier holding it', String.raw`signal \debug float_pkg\ : bit; use ieee.fixed_pkg.all, ieee.float_pkg.all;`],
  ])('the order of the packages is not that of %s', (_, declarations) => {
    expect(headlinesOf(declaredWith(declarations))).toEqual(['Quartus Prime Lite has no `fixed_pkg` and `float_pkg`: it stops at this line.']);
  });
});

describe('review round 7 of the Quartus package warning', () => {
  test('fixed_float_types says to keep track of the binary point', () => {
    expect(warningsOf(designWith('use ieee.fixed_float_types.all;')).diagnostics[0]?.message).toContain('keep track of the binary point yourself');
  });
});

describe('review round 10 of the Quartus package warning', () => {
  test('the tooltip of a name with no use clause says which use clause to write', () => {
    const content = designOf('  signal n : integer;', '  n <= ieee.numeric_std_unsigned.to_integer(SW);\n  LEDR <= SW;');
    expect(warningsOf(content).diagnostics[0]?.message).toContain('`use ieee.numeric_std.all;`');
  });
});

describe('review round 11 of the Quartus package warning', () => {
  test.each([
    ['fixed_pkg', 'signal x : ieee.fixed_pkg.ufixed(3 downto -4);'],
    ['float_pkg', 'signal x : ieee.float_pkg.float32;'],
    ['fixed_float_types', 'constant r : ieee.fixed_float_types.fixed_round_style_type := ieee.fixed_float_types.fixed_round;'],
  ])('the tooltip of %s says which use clause to write', (_, declaration) => {
    expect(warningsOf(designOf(`  ${declaration}`, '  LEDR <= SW;')).diagnostics[0]?.message).toContain('`use ieee.numeric_std.all;`');
  });
});

describe('review round 12 of the Quartus package warning', () => {
  test('the numeric_bit_unsigned tooltip says how to write unsigned beside numeric_std', () => {
    expect(warningsOf(designWith('use ieee.numeric_bit_unsigned.all;')).diagnostics[0]?.message).toContain('`ieee.numeric_bit.unsigned(A)`');
  });
});

describe('review round 13 of the Quartus package warning', () => {
  test.each(['numeric_std_unsigned', 'fixed_pkg', 'float_pkg', 'fixed_float_types'])('the %s tooltip says what to do beside std_logic_arith', (pkg) => {
    expect(warningsOf(designWith(`use ieee.${pkg}.all;`)).diagnostics[0]?.message).toContain('`ieee.numeric_std.unsigned(A)`');
  });
});

describe('review round 14 of the Quartus package warning', () => {
  test('the numeric_bit_unsigned tooltip names std_logic_arith too', () => {
    expect(warningsOf(designWith('use ieee.numeric_bit_unsigned.all;')).diagnostics[0]?.message).toContain('`ieee.numeric_std` or `ieee.std_logic_arith`');
  });
});

describe('review round 15 of the Quartus package warning', () => {
  test('the numeric_std tooltips name numeric_bit too', () => {
    expect(warningsOf(designWith('use ieee.numeric_std_unsigned.all;')).diagnostics[0]?.message).toContain('`ieee.std_logic_arith` or `ieee.numeric_bit`');
  });
});
