# Port map completion in the VHDL editor

Status: implemented on `main` (2026-12-14).

## 1. Goal

Rune's request: make the port map easier for novices. The editor writes the left side from the
instantiated unit; the right side is empty, to type or to choose from a list. Nothing is connected
automatically.

```vhdl
    u1 : half_adder port map              -- typed; Enter in the list gives:

    u1 : half_adder
        port map (
            A    => ,
            B    => ,
            Sum  => ,
            Cout => 
        );
```

Studied first: VHDL Block Instantiator (`leavePortsOpen` leaves the right side empty; by default it is
the port's own name), Sigasi and VHDL-LS (issue 164; the port's own name, Tab between the fields). No
list for the right side was seen in their documentation.

## 2. One popup, one reader

- **`codeCompletion/`**: the popup that component completion had, made general. `offerAt.ts` asks the
  pure functions of the language in turn, for VHDL `componentOffer`, `entityNameOffer`, `portMapOffer`, `connectionOffer`. An offer
  (`completionOffer.ts`) says what to show, what each option writes, whether Tab accepts, and where the
  caret goes. One with only a note takes no key but Esc. Esc closes an offer by its name until the text
  changes, so the next value's list still opens.
- **`portMapCompletion/instanceAt.ts`**: the instance at the caret with its maps, associations and values.
  Writing, Tab, the list and the advice all read it. Structure comes from the blanked `code`; whether a
  value is empty from `text`, since `code` blanks `'0'` and `"1010"` too. A map without its `)` ends at
  the `;` or where the next statement starts. A value without its comma ends where the next association starts on a
  line below; choosing a connection writes the comma too. `SW(, b => c)` is a value with a bracket still open.
- **No snippet session.** The values are found in the text on each key, so Tab works in a map written by
  hand, after an undo and after a reload.

## 3. The unit

`instantiatedUnit.ts`. `u1 : entity work.x` reads the entity. `u1 : x` reads the component declaration:
the architecture's own, else one in a package that a `use` clause of the design unit names (`usedNames` in
`useClauseFix.ts`; a `use` inside the architecture is not read). Without a declaration the
entity is offered, marked *component not declared yet*. After `u1 : entity` the entities of the project are
listed (`entityNameOffer.ts`), the one a testbench is named after first, and written as `work.x`; the port map is
offered right after the name. Another library than `work` is not known. An
entity in two files is offered twice; when their ports differ, no list opens in the values, since the
text does not say which was meant.

## 4. Writing the map

- `wholeMaps.ts`: from `port map`, `port map (`, `port map ()` and `generic map`, or an empty line between
  the brackets. Generic map first unless the instance has one, and no `;` after it. Never over a comment
  or an association already there.
- `missingAssociations.ts`: on an empty line after the last comma, the ports left; what is written stays.
  Nothing when the map has a mistake (an unknown or repeated name, a part `q(0) =>`, a position after a
  name), since what is missing cannot be told.
- Enter or Tab accepts, as for `component`; one native edit, so one Ctrl+Z.

## 5. Tab

`mapValues.ts`. With the caret after a `=>`, Tab selects the next value and Shift+Tab the one before;
after the last, Tab goes past `);`. It never selects what typing should not replace: an unfinished value, one of several lines,
or one with a comment in it. Elsewhere Tab indents as before. Esc then Tab still leaves the editor
(Esc twice when a list is open).

## 6. What can be connected

`connectionOffer.ts`, `connections.ts`, `connectionScope.ts`, `connectionType.ts`.

- Signals and constants of this architecture above the caret, and the ports and generics of its entity.
  An output only to signals and `out`, `inout` or `buffer` ports; a generic only to constants and generics.
- Same type family and length; a type of the student's own by its name. A length that is not known may fit.
- `genericNumbers.ts`: a number in the instance's generic map, by name or position, else the default, gives the port its length.
- Parts of a longer vector: every bit for a one-bit port, whole groups for a shorter vector. On the board
  nearly everything is `SW(0)` or `LEDR(3)`.
- `'0'` and `'1'` for a one-bit input. `open` where VHDL allows it: a default, or an output whose type has
  a length (`mayBeOpen`).
- Enter connects and goes to the next empty value. Tab goes on without connecting.

## 7. An empty value in a run

GHDL 6.0.0 says `primary expression expected` at the `,` or `)` after it, perhaps a line below.
`emptyValue.ts` finds the port, and the rule `emptyMapValue` says: *Port `A` is not connected yet: write a
signal after `=>`.* Measured too: GHDL accepts `open`, `'1'`, `SW(0)` and `SW(7 downto 4)` in a port map,
and `open` for a generic with a default; it refuses `open` for an input without one.

## 8. Not done, and why

- **Completing a component's name after `u1 :`.** A label is also typed for a process or a generate. (After
  `u1 : entity` there is no doubt, and the names are listed.)
- **Offering single ports on the left side.** One row that writes all that are left is simpler.
- **Declaring signals, or converting types, for the student.** The existing Quick Fixes convert.
- **The design's own `out` ports for an input.** VHDL-2008 allows it; it is rarely meant.
- **Checking a constant's value against a number range** (`WIDTH : integer range 1 to 32`). The list is of what has
  the type and the length; GHDL checks values.
- **A generate's loop variable (`a(i)`).** Typed by hand.
- **Verilog** `.a( )` has its own design, `impl_verilog_instance_completion.md`; the list and the rules of Tab are shared.

## 9. Review log

- **Round 0 (Codex, design).** Accepted: one shared reader; `open` instead of a copied default, whose names
  may not be visible; Tab always moves; a component never silently taken for its entity; strict rules for
  unfinished text. Rejected: leaving `SW(0)` for later, because most board designs would get an empty list.
- **Round 1 (Codex, plan).** Seven findings, all accepted: `'0'` read as empty, names limited to the
  architecture, `open` only where legal, generic widths, two entities of one name, the note's keys, Esc
  closing every later list.
- **Round 2 (Codex, code).** Accepted: a comment after `port map` was deleted; numbers in the generic map were
  not used for widths; components of packages not in use; other libraries; the note asked for a signal for
  a generic; a `;` on the next line was written twice; bits of a vector that has none.
  Rejected: Tab writing the map from the first list, which is as in component completion.
- **Round 3 (Codex, code).** Seven findings, all accepted: a comment between `port map` and its `(` was deleted;
  a choice was written into a comment right after `=>`; a `use` clause for another part of the package, or of
  another library, counted; generics by position gave no width; a `;` below a comment was written twice;
  `f('0')` read as unfinished; the note offered Enter.
- **Round 4 (Codex, code).** Four findings, all accepted: after a missing comma Tab selected two associations as
  one value; a value with a comment in it was selected; Tab in a comment after a value jumped; the list
  promised Tab in a map without its `)`.
- **Round 5 (Codex, code).** Three findings, all accepted: a missing comma after a comparison was not seen; the
  ports left were offered in a map with a missing comma, and one was written twice; Tab jumped from a
  comment inside a value of several lines.
- **Round 6 (Codex, code).** One finding, accepted: `(others => '0'),` in a map without its `)` was taken for a
  missing comma, so the ports left were not offered.
- **Round 7 (Codex, code).** Two findings, both accepted: an unfinished `generic map (` took the port map below
  it for its value; `(others => '0')` as the last value of an unclosed map stopped Shift+Tab.
- **Round 8 (Codex, code).** Four findings, all accepted: in a map without its `)`, Tab selected a last value that
  held the next association or ran into the next instance; a comment between `port` and `map` was deleted; the
  ports left were written into a block comment.
- **Round 9 (Codex, code).** Two findings, both accepted: a second Tab replaced the selected last value of an
  unclosed map with a tab; a `/*` without its end was read as code, so Tab selected the rest of the file.
- **Round 10 (Codex, code).** One finding, accepted: Tab replaced a selected value with a tab when a `/* … */` was
  in front of it.
- **Round 11 (Codex, code).** One finding, accepted: a signal in a `/* … */` was offered.
- **Round 12 (Codex, code).** One finding, accepted: a string without its closing `"` made Tab select the rest of
  the line. Added too, against this kind of mistake in general: Tab selects no value of several lines.
- **Round 13 (Codex, code).** One finding, accepted: `SW[0` hid the comma after it, so Tab selected two
  associations.
- **Round 14 (Codex, code).** Accepted: a generic as long as another generic says did not use that one's number.
  Rejected: leaving out constants outside a generic's number range (§ 8).
- **Round 15 (Codex, code).** One finding, accepted: the generics left were written over a `;` after the caret.
- **Round 16 (Codex, code).** Two findings, both accepted: a `use` clause in a block comment counted; the generics
  left of a unit without ports were written without the `;`.
- **Round 17 (Codex, code).** Nothing to change. Rejected: adding the `;` a student left out after their own `)`;
  the ports left are added and what is written stays (§ 4).
- **Browser check (Chrome).** A full adder of two half adders, written with the list, Enter and Tab only, ran
  on the board: 1 + 1 + 1 lit `LEDR(1 downto 0)`.
- **Rune's test (a testbench of three inverters).** Accepted: the list did not open after `a1 => ` with the comma gone, since
  `a2 => a2` below was read as its value; `uut : entity` listed no entities.
- **Round 18 (Codex, those two additions).** Two findings, both accepted: a name in quotes was replaced; a port map was
  offered in front of `(rtl)` on the next line.
- **Round 19 (Codex).** Nothing that needs changing.
