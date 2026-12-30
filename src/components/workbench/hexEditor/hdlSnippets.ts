// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The Verilog code *Generate HDL* copies, which loads a memory file. Pure. */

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
