<!-- SPDX-License-Identifier: GPL-2.0-only -->
<!-- Copyright (C) 2026 Rune Langøy -->

# Port map completion — manual check

Run after changing `portMapCompletion/`, `codeCompletion/`, `vhdlEntityInterface.ts` or the
textarea's key handling in `EditorSurface.tsx` (docs/impl_portmap_completion.md). Run
`component-completion.md` too: they share the list.

## Prerequisites

- `npm run dev` from the repo root and the backend (`server`, `npm start`, with `GHDL_DIR` set);
  open `http://localhost:5173/`.
- New File `half_adder` (VHDL): an entity with `A, B : in std_logic; Sum, Cout : out std_logic`
  and its architecture.
- `DE1_SoC.vhdl` with `signal s1, c1, c2 : std_logic;` and `LEDR(1) <= c1 or c2;`.

## Steps

1. After `begin`, type `    u1 : entity work.half_adder port map`. A list offers `Port map of half_adder`.
2. Enter: the four ports, each with an empty value and `=>` in one column. The caret is in the value of
   `A`, and a list titled `A : in std_logic` shows the signals, `CLOCK_50`, `SW(0)`…`SW(9)`, `'0'`, `'1'`.
3. Type `sw`, Enter: `A => SW(0)`, and the caret is in the value of `B`.
4. Type `SW(1)`, Tab: the caret is in the value of `Sum`. Its list has `LEDR(0)`… and `open`, and no `SW`.
5. Choose `s1` and `c1`. After the last one the caret is past `);`.
6. Write `u2` the same way: `s1`, `SW(2)`, `LEDR(0)`, `c2`. Start: with `SW(2 downto 0)` on, `LEDR(0)`
   and `LEDR(1)` light.
7. Shift+Tab in a value selects the one before; a filled one is selected whole. Ctrl+Z after a choice
   empties that value; again, it takes out the whole map.
8. Esc closes the list; Tab to the next value opens one again. Esc, Esc, Tab leaves the editor.
9. Empty two values and press Start: *Port `A` is not connected yet: write a signal after `=>`.*
10. In a map begun by hand, on an empty line after a comma: `The 2 ports left: …` adds only those.
11. A unit with a generic gets its `generic map (…)` first, without a `;`.
12. Type `    uut : entity`: the project's entities are listed as `work.x`, in `half_adder_tb` `work.half_adder` first.
    Enter writes the name and the port map is offered; Enter writes it.
13. Delete `a,` in `a => a,` and click there: the list opens, and Enter writes `a,` back.
14. Tab in other code, also in front of `=>`, still inserts a tab.
15. Both panes of a split, the dark appearance, and a value at the bottom of the window (list above).
