// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { architectureBodies, statementsNamed, type ConcurrentStatement } from './vhdlConcurrent';

function textOf(content: string, statement: ConcurrentStatement): string {
  return content.slice(statement.start, statement.end);
}

describe('architectureBodies', () => {
  test("GHDL's numbering: only unlabeled statements count, an assert and a process too (measured: P2 is the process)", () => {
    const content = `architecture rtl of top is
  signal s : bit; -- begin in a comment
  function f(x : bit) return bit is
  begin
    if x = '1' then return '0'; end if;
    return x;
  end function;
begin
  named: LEDR(0) <= SW(0);
  u1: entity work.sub(rtl) port map (a => SW(3 downto 0), y => s4);
  assert true report "end;";
  LEDR(1) <= SW(1);
  g: for i in 0 to 1 generate
    LEDR(2 + i) <= SW(2 + i);
  end generate;
  process (SW) begin
    LEDR(9 downto 4) <= SW(5 downto 0) xor SW(9 downto 5);
  end process;
end architecture;
`;
    const [body] = architectureBodies(content);
    expect(body).toMatchObject({ name: 'rtl', entity: 'top' });
    expect(body.statements.map((s) => [s.label, s.kind])).toEqual([
      ['named', 'other'], ['u1', 'instance'], [undefined, 'other'], [undefined, 'other'], ['g', 'generate'], [undefined, 'process'],
    ]);
    expect(body.statements[1]).toMatchObject({ unit: 'sub', architecture: 'rtl' });
    const [p2] = statementsNamed([body.statements], 'P2');
    expect(textOf(content, p2)).toMatch(/^process \(SW\) begin[\s\S]*end process;$/);
    expect(statementsNamed([body.statements], 'g(1)')).toEqual([body.statements[4]]);
  });

  test('a generate with declarations, a block, and a case-generate with two branches', () => {
    const content = `architecture a of e is
begin
  g: for i in 0 to 1 generate
    signal c : bit;
  begin
    c <= x(i);
    y(i) <= c;
  end generate g;
  b: block
    signal t : bit;
  begin
    t <= x(0);
  end block;
  cg: case mode generate
    when 0 =>
      y <= x;
    when others =>
      y <= not x;
      z <= x;
  end generate;
end architecture a;
`;
    const [body] = architectureBodies(content);
    const [g, b, cg] = body.statements;
    expect(g.bodies.map((list) => list.map((s) => textOf(content, s)))).toEqual([['c <= x(i);', 'y(i) <= c;']]);
    expect(b.bodies.map((list) => list.map((s) => textOf(content, s)))).toEqual([['t <= x(0);']]);
    expect(cg.bodies.map((list) => list.map((s) => textOf(content, s)))).toEqual([['y <= x;'], ['y <= not x;', 'z <= x;']]);
    // P1 exists only in the second branch.
    expect(statementsNamed(cg.bodies, 'P1').map((s) => textOf(content, s))).toEqual(['z <= x;']);
  });

  test('a statement it cannot read ends the list rather than shift the numbering', () => {
    const content = `architecture a of e is
begin
  y <= x;
  lbl: for i in 0 to 1 loop
  z <= x;
end architecture;
`;
    const [body] = architectureBodies(content);
    expect(body.statements.map((s) => textOf(content, s))).toEqual(['y <= x;']);
  });
});
