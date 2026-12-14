// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Through parse → locate → advise, with GHDL's own output (`ghdl -a --std=08`, GHDL 6.0.0, Windows). */

import { describe, expect, test } from 'vitest';
import { adviseDiagnostics, revealTarget } from '../diagnosticAdvice';
import { locateDiagnostics, type RunSnapshot } from '../diagnosticLocation';
import { parseDiagnostics } from '../diagnostics';

const TOP = `architecture rtl of top is
begin
  u1 : entity work.sub
    generic map (
      N => , 
      M => 
    )
    port map (
      a => ,
      s => -- the sum
    );
end architecture;
`;

const OUTPUT = `top.vhd:5:12:error: primary expression expected
      N => , 
           ^
top.vhd:7:5:error: primary expression expected
    )
    ^
top.vhd:9:12:error: primary expression expected
      a => ,
           ^
top.vhd:11:5:error: primary expression expected
    );
    ^
`;

function advise(content: string, output: string) {
  const snapshot: RunSnapshot = { files: [{ id: 'f', name: 'top.vhd', content }] };
  return adviseDiagnostics(locateDiagnostics(parseDiagnostics(output), snapshot, snapshot.files), snapshot);
}

describe('a value not written yet', () => {
  const advised = advise(TOP, OUTPUT);

  test('is named, for ports and generics', () => {
    expect(advised.map(({ advice }) => advice?.headline)).toEqual([
      'Generic `N` has no value yet: write one after `=>`.',
      'Generic `M` has no value yet: write one after `=>`.',
      'Port `a` is not connected yet: write a signal after `=>`.',
      'Port `s` is not connected yet: write a signal after `=>`.',
    ]);
  });

  test('is pointed at on its own line, not on the line of the bracket', () => {
    expect(advised.map(({ advice }) => advice?.relatedLine)).toEqual([undefined, 6, undefined, 10]);
  });

  test('gets the caret where it goes', () => {
    expect(revealTarget(advised)).toEqual({ fileId: 'f', line: 5, index: 11 });
  });

  test('elsewhere the message is left alone', () => {
    const [other] = advise('architecture rtl of top is\nbegin\n  y <= ;\nend;\n', 'top.vhd:3:8:error: primary expression expected\n  y <= ;\n       ^\n');
    expect(other.advice?.headline).toBeUndefined();
  });
});
