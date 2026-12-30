// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The code *Generate HDL* copies, which loads a memory file when a simulation starts. Pure. */

import { memoryNames, type MemoryNames } from './memoryNames';

/** The array type of a memory of `size` bytes, as the function and the package both declare it. */
export const memoryType = (names: MemoryNames, size: number): string =>
  `type ${names.type} is array (0 to ${size - 1}) of std_logic_vector(7 downto 0);`;

/**
 * One block for the declarations of an architecture, its `use` clause included, so there is one
 * paste and not three. Two of them fit in one architecture: the functions differ in their return type.
 */
export function vhdlLoadCode(fileName: string, size: number): string {
  const names = memoryNames(fileName);
  return `    -- Paste between "architecture ... is" and "begin".
    use std.textio.all;
    ${memoryType(names, size)}

    -- Reads one byte per line from a memory file (simulation only).
    impure function load_hex(file_name : string) return ${names.type} is
        file     hex_file : text open read_mode is file_name;
        variable row      : line;
        variable value    : std_logic_vector(7 downto 0);
        variable is_hex   : boolean;
        variable memory   : ${names.type} := (others => x"00");
        variable address  : natural := 0;
    begin
        while not endfile(hex_file) and address < memory'length loop
            readline(hex_file, row);
            hread(row, value, is_hex);
            assert is_hex report file_name & ": no hex byte for address " & integer'image(address) severity failure;
            memory(address) := value;
            address := address + 1;
        end loop;
        assert endfile(hex_file) report file_name & " has more bytes than the memory" severity warning;
        return memory;
    end function;

    signal ${names.signal} : ${names.type} := load_hex("${fileName}");
`;
}

export function verilogLoadCode(fileName: string, size: number): string {
  const { signal } = memoryNames(fileName);
  return `    // Paste inside the module, after its ports.
    reg [7:0] ${signal} [0:${size - 1}];

    initial begin
        $readmemh("${fileName}", ${signal});
    end
`;
}
