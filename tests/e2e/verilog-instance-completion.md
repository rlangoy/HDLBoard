<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!-- Copyright (C) 2026 Rune Langøy -->

# Completing a Verilog instance — manual check

Run after changing `instanceCompletion/`, `codeCompletion/`, `verilogInterface.ts` or the textarea's key
handling in `EditorSurface.tsx` (docs/impl_verilog_instance_completion.md). Run `portmap-completion.md`
too: they share the list and Tab.

## Prerequisites

- `npm run dev` from the repo root and the backend (`server`, `npm start`, with `IVERILOG_DIR` set to an absolute
  path); open `http://localhost:5173/`.
- New File `half_adder` (Verilog): `module half_adder (input a, b, output sum, cout);` with its two `assign`s.
- New File `counter` (Verilog): `module counter #(parameter WIDTH = 8) (input clk, output reg [WIDTH-1:0] q);`
- A top design with `SW`, `LEDR` and `CLOCK_50`, and `wire s1, c1, c2;` `reg r;` in it.

## Steps

1. Type `    half_adder`. A list offers *Ports of half_adder*. Enter: `half_adder u1 (` and the four ports, each
   with an empty `()` in one column, and `);`. The caret is in `.a`.
2. The list titled `input a` says that an input must be connected, and shows the signals, `SW[0]`…`SW[9]`, `1'b0` and
   `1'b1`. Type `sw`, Enter: `.a    (SW[0])`, and the caret is in `.b`.
3. Type `SW[1]`, Tab. The list of `sum` has `s1`, `LEDR[0]`…, and neither `r` nor `SW`.
4. Type `r`: the list says that it is a `reg`. Type `s9`: not declared. Type `SW`: an input.
5. Choose `s1` and `c1`. After the last one the caret is past `);`.
6. A full adder of two, with `assign LEDR[1] = c1 | c2;`: Start, and `SW[2:0]` on lights `LEDR[0]` and `LEDR[1]`.
7. Type `    counter`: a second option writes the parameters too. In `.WIDTH` the note tells the default. Type `4`,
   Tab, Tab: the title of `q` says 4 bits, and `LEDR[3:0]` is in the list.
8. Shift+Tab selects the value before. Ctrl+Z after a choice empties it; again, the whole instance goes.
9. Esc closes the list; Tab to the next value opens one again. Esc, Esc, Tab leaves the editor.
10. Leave `.b` empty and Start: *Input `b` of `half_adder` is not connected … Write a signal between the parentheses of `.b()`.*
11. Connect `sum` to `r` and Start: *`r` is a `reg`, but it gets its value from `sum` of `half_adder`. Declare it as a `wire` instead.*
12. In an `always` block and in a comment, `half_adder` opens nothing, and Tab indents.
13. The dark appearance, and a value at the bottom of the window (list above).
