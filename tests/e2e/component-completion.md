<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!-- Copyright (C) 2026 Rune Langøy -->

# Component completion — manual check

Run after changing `componentCompletion/`, `vhdlEntityInterface.ts`,
`vhdlStructure.ts` or the textarea's key handling in `EditorSurface.tsx`
(docs/impl_component_completion.md).

## Prerequisites

- `npm run dev` from the repo root and the backend (`server`, `npm start`, with `GHDL_DIR`
  set); open `http://localhost:5173/`.
- New File `half_adder` (VHDL) with:

  ```vhdl
  library ieee;
  use ieee.std_logic_1164.all;

  entity half_adder is
      port (
      A,B       : in  bit;
      Sum, Cout : out  bit
      );
  end entity;

  architecture rtl of half_adder is
  begin
    Sum <= A xor B;
    Cout <= A and B;
  end architecture;
  ```

- New File `full_adder` (VHDL) with its entity and `architecture full_adder_arch of
  full_adder is`, an empty line, `begin` and `end architecture;`.

## Steps

1. In `full_adder.vhd`, on the empty line after the architecture header, type four spaces
   and `component`. A list opens under the word: `half_adder` with `half_adder.vhd`
   beside it; `full_adder` is not in it.
2. Press Enter. The line becomes, exactly:

   ```vhdl
       component half_adder
           port (A, B      : in  bit;
                 Sum, Cout : out bit);
       end component;
   ```

   The caret is after `end component;`. Ctrl+Z gives back `    component`.
3. Type ` h`: the list keeps `half_adder`; type `x`: the list closes (no name starts with `hx`).
4. With a second entity file (`and_gate`), type `component` again: both are listed by name;
   ↓ and ↑ move the highlight and wrap; a click on a row declares that one.
5. Esc closes the list and does not close the Find bar; the list stays closed until you type.
6. With `half_adder` declared, type `component` on a new line: `half_adder` is not offered.
7. Put the caret at the end of the line `component half_adder` of the written declaration
   (above its `port (`): no list (Rune's closed-component rule).
8. Type `component` after `begin`, inside a process, inside a `-- comment` and in a
   Verilog file: no list.
9. Switch to the dark appearance: the list reads well, the highlighted row is visible.
10. Instantiate the component (`u1 : half_adder port map (…)`) in a full adder and run a
    testbench: GHDL accepts the declaration.
