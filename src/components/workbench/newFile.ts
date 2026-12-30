// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The rules behind the New File dialog: which file name a typed name becomes, whether
 * it is allowed, and what a new file starts with. Pure — no React, no state — so the
 * dialog only asks, and the rules are tested on their own (newFile.test.ts).
 */

import { fileNameRefusal } from './fileNameRules';
import { generateEmptyBoardTop } from '../../boards/boardTop';
import { translateFromDefault, type Translation } from '../../boards/renamePorts';
import { isDefaultShape } from '../../boards/shapeChange';
import { type BoardDefinition } from '../../boards/types';

export type NewFileLanguage = 'vhdl' | 'verilog';

/** The extension a new file of each language gets; `.vhd` is what New File has always used. */
export const NEW_FILE_EXTENSION: Readonly<Record<NewFileLanguage, string>> = { vhdl: '.vhd', verilog: '.v' };

// A typed extension of either language is dropped, so "counter.v" with VHDL selected
// becomes counter.vhd rather than counter.v.vhd — the radio button decides the language.
const SOURCE_EXTENSION = /\.(vhdl?|vh?)$/i;

// A Verilog module name (IEEE 1364 simple identifier) and a VHDL basic identifier:
// a letter first, no double or trailing underscore, and no `$`.
const VERILOG_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/;
const VHDL_IDENTIFIER = /^[A-Za-z](_?[A-Za-z0-9])*$/;

/** The name without surrounding space or a source extension: the module/entity name. */
export function baseName(input: string): string {
  return input.trim().replace(SOURCE_EXTENSION, '');
}

export const MEMORY_EXTENSION = '.hex';
export const DEFAULT_MEMORY_BYTES = 256;
const MEMORY_SUGGESTION = 'program';

export const memoryFileName = (input: string): string => `${baseName(input.trim().replace(/\.hex$/i, ''))}${MEMORY_EXTENSION}`;

/** Why a memory file may not get the typed name: the HDL names come from it, so it is an identifier too. */
export function memoryFileNameError(input: string, existingNames: readonly string[]): string | undefined {
  const name = memoryFileName(input);
  const base = name.slice(0, -MEMORY_EXTENSION.length);
  if (base === '') return 'Enter a file name.';
  if (!VHDL_IDENTIFIER.test(base)) return 'Use letters, digits and single _ only, starting with a letter (your code is named after it).';
  return fileNameRefusal(name, existingNames);
}

/** What New File suggests for a memory: `program`, while no file has that name. */
export function suggestedMemoryName(suggestedName: string, existingNames: readonly string[]): string {
  return memoryFileNameError(MEMORY_SUGGESTION, existingNames) === undefined ? MEMORY_SUGGESTION : suggestedName;
}

/** What the design inside a file of each language is called. */
export const DESIGN_UNIT: Readonly<Record<NewFileLanguage, string>> = { vhdl: 'an entity', verilog: 'a module' };

const UNTITLED = 'untitled';

/**
 * What New File suggests: the first `untitled1`, `untitled2`, … that no file in Files has as
 * its name without the extension, so it is free in either language.
 */
export function freeUntitledName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((name) => baseName(name).toLowerCase()));
  let number = 1;
  while (taken.has(`${UNTITLED}${number}`)) number++;
  return `${UNTITLED}${number}`;
}

/** The file name a typed name becomes for the chosen language. */
export function newFileName(input: string, language: NewFileLanguage): string {
  return `${baseName(input)}${NEW_FILE_EXTENSION[language]}`;
}

/**
 * Why the typed name cannot be used, or `undefined` if it can. The base name has to be
 * a legal identifier of the language, because it is also the module (or entity) name.
 */
export function newFileNameError(
  input: string,
  language: NewFileLanguage,
  existingNames: readonly string[],
): string | undefined {
  const base = baseName(input);
  if (base === '') return 'Enter a file name.';
  if (language === 'verilog' && !VERILOG_IDENTIFIER.test(base)) {
    return 'Use letters, digits and _ only, starting with a letter or _ (it is also the module name).';
  }
  if (language === 'vhdl' && !VHDL_IDENTIFIER.test(base)) {
    return 'Use letters, digits and single _ only, starting with a letter (it is also the entity name).';
  }
  return fileNameRefusal(newFileName(input, language), existingNames);
}

/**
 * What a new file starts with: a design named after the file — a Verilog module or a
 * VHDL entity (with an `rtl` architecture) — declaring every port of `board`, the same
 * list as the DE1_SoC starter files. The name matters for Verilog, where a run looks
 * for the module named after the top file when it holds several (server/src/verilog/ports.ts).
 * The body is left empty: the behaviour is the student's to write. A name that clashes
 * with a port of the board (`key.vhd` on the DE1-SoC) keeps the Default names, and says why.
 * Other board shapes and custom boards use the shared port generator with an empty body.
 */
export function newFileContent(input: string, language: NewFileLanguage, board: BoardDefinition): Translation {
  if (board.origin === 'user' || !isDefaultShape(board.ports)) return { text: generateEmptyBoardTop(board, language, baseName(input)) };
  return translateFromDefault(designTemplate(baseName(input), language), language, board);
}

/** The new design in the Default board's names; `translateFromDefault` gives it the active board's. */
function designTemplate(name: string, language: NewFileLanguage): string {
  if (language === 'verilog') {
    return `module ${name} (
    input  wire        CLOCK_50,
    input  wire [9:0]  SW,
    input  wire [3:0]  KEY_N,
    output wire [9:0]  LEDR,
    output wire [6:0]  HEX0_N,
    output wire [6:0]  HEX1_N,
    output wire [6:0]  HEX2_N,
    output wire [6:0]  HEX3_N,
    output wire [6:0]  HEX4_N,
    output wire [6:0]  HEX5_N
);

endmodule
`;
  }
  return `library ieee;
use ieee.std_logic_1164.all;

entity ${name} is
    port (
        CLOCK_50 : in  std_logic;
        SW       : in  std_logic_vector(9 downto 0);
        KEY_N    : in  std_logic_vector(3 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);
        HEX0_N   : out std_logic_vector(6 downto 0);
        HEX1_N   : out std_logic_vector(6 downto 0);
        HEX2_N   : out std_logic_vector(6 downto 0);
        HEX3_N   : out std_logic_vector(6 downto 0);
        HEX4_N   : out std_logic_vector(6 downto 0);
        HEX5_N   : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of ${name} is
begin

end architecture;
`;
}

/**
 * What "Create testbench" (docs/impl_split_screen.md § 4.6) starts a file with when it
 * cannot wire the testbench to its design (testbenchTemplate/): an empty testbench — no
 * ports, the design under test as a comment to fill in, and a stimulus block that ends
 * the run. Detected as a testbench as it stands, so the new file opens in the TB pane.
 */
export function testbenchContent(input: string, language: NewFileLanguage, dut: string): string {
  const name = baseName(input);
  if (language === 'verilog') {
    return `\`timescale 1ns / 1ps

module ${name};
    // ${dut} dut (
    //     .port(signal)
    // );

    initial begin
        // Stimulus: drive the design's inputs here.
        #10;
        $finish;
    end
endmodule
`;
  }
  return `library ieee;
use ieee.std_logic_1164.all;

entity ${name} is
end entity;

architecture sim of ${name} is
begin
    -- dut : entity work.${dut}
    --     port map (port => signal);

    stimulus : process
    begin
        -- Stimulus: drive the design's inputs here.
        wait for 10 ns;
        std.env.stop;
        wait;
    end process;
end architecture;
`;
}
