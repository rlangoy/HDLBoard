// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The HDL lines a student pastes to use a memory file: in Verilog the file, in VHDL its package. Pure. */

import { memoryNames } from './memoryNames';

export function verilogLoadCode(fileName: string, size: number): string {
  const { signal } = memoryNames(fileName);
  return `    // Paste inside the module, after its ports.
    reg [7:0] ${signal} [0:${size - 1}];

    initial begin
        $readmemh("${fileName}", ${signal});
    end
`;
}

/** Above the entity: makes the package's names known. */
export const packageUseCode = (fileName: string): string => `use work.${memoryNames(fileName).package}.all;`;

/** Between `architecture ... is` and `begin`: the memory, filled from the package. */
export function packageSignalCode(fileName: string): string {
  const { signal, type, constant } = memoryNames(fileName);
  return `signal ${signal} : ${type} := ${constant};`;
}
