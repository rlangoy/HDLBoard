# Component completion in the VHDL editor

Status: implemented on branch `component-completion` (2026-12-10). Since 2026-12-14 the list is shared with
port map completion (`docs/impl_portmap_completion.md`): the hook, the popup and `listPlacement.ts` of § 3.5 are
now in `codeCompletion/` (`useCodeCompletion.ts`, `CompletionPopup.tsx`), and `componentOffer.ts` fills it.

## 1. Goal

Rune's request: when a student types `component` in an architecture's declarative part,
the editor suggests the entities of the project and writes the whole declaration from the
chosen entity's port (and generic) clause. With `half_adder.vhd` in the project and

```vhdl
architecture full_adder_arch of full_adder is

    component
```

choosing `half_adder` gives exactly

```vhdl
    component half_adder
        port (A, B      : in  bit;
              Sum, Cout : out bit);
    end component;
```

The text is rebuilt rather than copied: Rune's entity reads `A,B       : in  bit;` and
`Sum, Cout : out  bit`, and the example normalises both into columns.

Added mid-plan (Rune): editing the `component` line of a declaration that is already
written (`component half_adder` above its `port (…)` or `end component;`) offers nothing.

## 2. Facts (2026-12-10)

- The editor is our own transparent `<textarea>` over a highlighted `<pre>`
  (`EditorSurface.tsx`). There is no completion framework; `package.json` has no editor
  library.
- `applyEdit` (`find/applyEdit.ts`) is the one way to change the textarea as a native,
  undoable edit.
- `projectFiles` already reaches `EditorSurface` (Workbench → CodeEditor → SplitEditor),
  for the pasted-architecture review (`usePastedArchitecture.ts`), which also shows the
  pattern for "the files compiled with this one, this one as typed" (`filesForRun`).
- `testbenchTemplate/vhdlInterface.ts` read entity interfaces for Create testbench, but
  lossily (one port per name, `buffer` → `out`, unconstrained ports refused), so it could
  not give a declaration as written.
- `vhdlStructure.ts` already knew whether a line is directly in an architecture without a
  `begin` above it (`architectureMissingBegin`, for GHDL advice): that is the declarative
  part.
- `symbols/textMetrics.ts` `measureText` and `symbols/caretPosition.ts` `cellAtCaret` give
  what is needed to put a popup under the caret.

## 3. Design

All logic is pure and tested; React only wires it.

1. **`vhdlEntityInterface.ts`** (new, shared): `entityInterfaces(read)` gives every entity of
   a file with its generic and port declarations as written: the group of names, the mode in
   lower case (`buffer`, `linkage` kept), subtype and default with white space squeezed,
   comments out. An entity with a declaration that does not read, or a clause still missing
   its `(` (a `port` still being typed), `)` or `;`, is left out, never read in part. `testbenchTemplate/vhdlInterface.ts` is rebuilt
   on it and keeps its own, lossier testbench rules (its tests unchanged). Change of
   behaviour: an entity whose port list is not finished no longer gives a testbench read
   from half a list.
2. **`componentCompletion/componentDeclaration.ts`**: the declaration text. `component
   name`, then `generic (…);` and `port (…);`, one declaration a line, the later ones lined
   up under the first; names joined by `", "` and padded to the widest, port modes padded to
   the widest, a port without a mode written `in`, a default as ` := value`, then
   `end component;`. One indent level deeper than the line (`SPACES_PER_LEVEL` spaces, or a
   tab when the line is tab-indented, as `tabIndent.ts`). The first line carries no indent:
   it replaces `component` where it was typed.
3. **`componentCompletion/completionContext.ts`**: `componentCompletionAt(text, caret)`.
   - The line up to the caret is `component` and perhaps the start of a name (any case),
     and only white space follows the caret on the line.
   - The line is directly in an architecture's declarative part:
     `architectureDeclarativePart` (vhdlStructure.ts; `architectureMissingBegin` is now
     that function under its old name). Not a process, a subprogram body, an entity, a
     package, or the statement part, where `u : component x` is an instance.
   - `component` itself is code in the blanked source, not inside a `/* … */` comment.
   - **Closed component:** not when the next code word after the caret (comments and
     strings blanked by `blankSource`) is `is`, `generic`, `port` or `end component`: the
     line is the first line of a declaration already written.
   - It also gives the architecture's own entity (read from the blanked header, which may
     be spread over lines) and the components the architecture declares: above the caret
     line from the header, and below it to the architecture's end (`architectureLastLine`),
     an instance `u : component x` not counted.
4. **`componentCompletion/componentCandidates.ts`**: `projectEntities(files, fileId, text)`
   reads the VHDL files compiled with the edited one (`filesForRun`), that one as typed;
   `candidatesAt(entities, context)` keeps those with ports (a testbench has nothing to
   connect), not the architecture's own, none declared already, starting with the typed
   name (any case), sorted by name then file. A name in two files is offered twice, each
   with its file name.
5. **`componentCompletion/useComponentCompletion.ts`** and **`ComponentCompletionList.tsx`**:
   the popup.
   - Recomputed on every change and caret move of the textarea; open while there is at
     least one candidate. Each file's entities are cached by its text, so a caret move or
     a scroll does not read the project again. The chosen candidate stays chosen across
     refreshes (matched by file and name).
   - ↑/↓ choose (wrapping), Enter or Tab accept, Esc closes; Esc is consumed, so it does
     not also close Find or arm Esc-then-Tab. After Esc it stays closed until the text
     changes (any change, even one typed and deleted again).
   - Accepting is one `applyEdit` from `component` to the caret: Ctrl+Z gives back what
     was typed. The caret ends after `end component;`.
   - Closes on blur and when the caret leaves the word; a scroll or a resized window moves
     it with its line, and a scroll closes it once the line is out of view.
   - Placed by `listPlacement.ts`: under the line, or above it when it does not fit below
     and there is more room above; moved left before it runs out at the right; its height
     and width never more than the window has room for.
   - A `listbox` at the start of `component` with fixed position, rendered inside
     the editor (where the theme's variables apply), outside the code's body so a click in
     it is no click in the code. Each option is the entity name and its file. The textarea
     (role textbox) points at it with `aria-autocomplete="list"`, `aria-controls` and
     `aria-activedescendant`; a status line, always in the page, says how many entities
     are offered and which keys to use.

## 4. Not done, and why

- **Package declarative parts.** Components are also declared in packages; Rune asked for
  architectures, where students write them. The context check is one function, so it can
  grow.
- **Verilog.** Verilog has no component declarations.
- **Ctrl+Space to open the list by hand.** Typing `component` is the trigger Rune named.
- **Copying the entity's comments.** The example rebuilds the clause; a comment between
  declarations has no column to go in.
- **Copying the entity's context clause.** A subtype such as `unsigned` needs the
  destination file to `use ieee.numeric_std.all;`. Adding it is a second edit elsewhere in
  the file; the student's run then reports the undeclared name, and the existing Quick Fix
  for a missing package (`vhdlPackages.ts`, `useClauseFix.ts`) adds the clause.

## 5. Review log

- **Round 0 (Codex, design and pure logic).** Accepted:
  components declared below the caret count as declared (up to the next `begin`);
  `component` inside a `/* … */` block comment offers nothing (checked on blanked code);
  the own entity is read from the blanked header, so a header spread over lines works;
  a generic or port clause without its `;` leaves the entity out;
  the list's accessibility: no `aria-expanded` on a textbox, `aria-autocomplete="list"`
  plus a status line instead.
  Rejected with reasons: copying the entity's context clause (§ 4); duplicate entity names
  in one file for `readVhdlInterface` (illegal VHDL that GHDL reports; picking the first
  readable one is no worse than refusing). Screen-reader testing is left to the manual check.
- **Browser check after round 0 (Chrome extension).** Rune's example gives exactly his
  expected text; Ctrl+Z gives back `    component`; a click on a row declares it and keeps the
  focus in the code; the closed-component rule holds; a declared component is not offered
  again; no list after `begin`; the dark appearance reads well; GHDL compiles and runs a
  full adder built from the declared half adders. Found and fixed: after Esc, typing a letter
  and deleting it again gave the dismissed text back, and the list stayed closed.
- **Round 1 (Codex, all code).** Accepted:
  components declared after a function body below the caret were missed (the scan stopped
  at the function's `begin`; it now runs to the architecture's end and skips instances);
  the chosen option fell back to the first on every refresh (compared by object; now by
  file and name); `port` typed without its `(` read as no port clause (now unfinished);
  the list could leave the window (now `listPlacement.ts`, with tests); every caret move
  and scroll parsed the whole project (now cached by text).
  Rejected with reasons: a stale list after an edit in the other split pane, because typing
  there takes the focus, and a blur closes the list. Hook and keyboard interaction tests:
  the project has no DOM test environment (vitest runs in `node`); the browser check
  above and `tests/e2e/component-completion.md` cover them.
- **Round 2 (Codex).** Accepted: in a short or narrow window the list could still leave
  it (now the side with more room, its size limited to the room there; tests for short and
  narrow windows). Also tidied: the declared-component scan reads as `above` and `below`.
  Rejected with reasons: a header with `architecture` and its name on different lines
  (`architecture\n rtl of top is`) ends the scan for components declared below; the
  structure helpers (`architectureAbove`, the entity-name Quick Fix) already assume the
  name is on the `architecture` line, and the worst outcome is a component offered twice,
  which GHDL reports.
- **Browser check after round 2.** In a testbench (`full_adder_tb.vhd`) that declares
  `full_adder`, typing `component` offers `DE1_SoC` and `half_adder` only.
- **Round 3 (Codex).** Accepted: `box-sizing: border-box` on the list, so its padding and
  border stay inside the placement's largest size; a resized window places the open list
  again. Rejected with reasons: components "declared in a subprogram body" counted as
  declared; VHDL allows no component declaration in a subprogram's declarative part, so
  there is none to count.
- **Round 4 (Codex).** "nothing that needs changing". Review finished.
