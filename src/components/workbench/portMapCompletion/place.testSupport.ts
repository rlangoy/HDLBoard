// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { applyOffer } from '../codeCompletion/applyOffer.testSupport';
import type { CodePlace, CompletionOffer } from '../codeCompletion/completionOffer';
import type { VhdlFile } from '../files';

const CARET = '|';
export const EDITED = 'top.vhd';

export const HALF_ADDER = `entity half_adder is
    port (
    A,B       : in  bit;
    Sum, Cout : out  bit
    );
end entity;
`;

export const COUNTER = `library ieee;
use ieee.std_logic_1164.all;
entity counter is
    generic (WIDTH : integer := 8; STEP : integer);
    port (clk : in std_logic; en : in std_logic := '1'; nibble : in std_logic_vector(3 downto 0);
          q : out std_logic_vector(WIDTH - 1 downto 0); any : out std_logic_vector);
end entity;
`;

const file = (name: string, content: string): VhdlFile => ({ id: name, name, folder: 'vhdl', content });

/** The place the `|` in `marked` shows, in a project with the units to instantiate. */
export function placeIn(marked: string, others: Readonly<Record<string, string>> = { 'half_adder.vhd': HALF_ADDER, 'counter.vhd': COUNTER }): CodePlace {
  const caret = marked.indexOf(CARET);
  const text = marked.replace(CARET, '');
  return { text, caret, fileId: EDITED, files: [file(EDITED, text), ...Object.entries(others).map(([name, content]) => file(name, content))] };
}

/** `statements` in an architecture whose entity has board-like ports. */
export function inArchitecture(statements: string, declarations = ''): string {
  return `library ieee;
use ieee.std_logic_1164.all;
entity top is
    port (clk : in std_logic; SW : in std_logic_vector(9 downto 0); go : in bit; LEDR : out std_logic_vector(9 downto 0); done : out bit);
end entity;
architecture rtl of top is
${declarations}
begin
${statements}
end architecture;
`;
}

/** The text between the architecture's `begin` and its end, with the caret as `|`, after option `index` is written. */
export function statementsAfter(place: CodePlace, offer: CompletionOffer | undefined, index = 0): string {
  const { text, caret } = applyOffer(place, offer, index);
  const marked = `${text.slice(0, caret)}${CARET}${text.slice(caret)}`;
  return marked.slice(marked.indexOf('\nbegin\n') + '\nbegin\n'.length, marked.indexOf('\nend architecture;'));
}
