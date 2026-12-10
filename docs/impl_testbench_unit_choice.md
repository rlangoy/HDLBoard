# Create testbench: choose the design unit

Status: implemented (2026-12-10).

## 1. Goal

Rune's report: `inv.vhd` declares two entities, `inv` and `invters` (three `inv`
instances). In the empty testbench pane, *Create testbench* makes `inv_tb` for the
first design unit without asking, so there is no way to get a testbench for
`invters`. When the design file has more than one design unit, the program must ask
which one the testbench is for.

```vhdl
entity inv is port (a : in std_logic; f : out std_logic); end entity;
architecture rtl of inv is begin f <= not a; end architecture;

entity invters is port (a1,a2,a3 : in std_logic; f1,f2,f3 : out std_logic); end entity;
architecture rtl of invters is
  component inv port (a : in std_logic; f : out std_logic); end component;
begin
  U1: inv port map (a => a1, f => f1);  -- U2, U3 alike
end architecture;
```

## 2. Facts (2026-12-10, main at 06345bb)

- *Create testbench* is the TB pane's empty state (`TestbenchEmptyState.tsx`), wired by
  `splitPaneModels.tsx` `emptyModel` → `ctx.onCreateTestbench(otherFile.id)` →
  `Workbench.handleCreateTestbench(designFileId)`.
- `handleCreateTestbench` takes `freeTestbenchFileName(design, names)` (`<stem>_tb` in
  the design's language) and calls `createTestbench(design, name, language)` at once;
  when that name is taken or illegal it sets `newTestbenchFor` and opens `NewFileDialog`,
  whose Create goes through `handleCreateFile` → `createTestbench`.
- `createTestbench` writes `testbenchFor(name, language, { fileName, analysis })` and
  pairs the design file with the new file by override (`tb.setPairOverride`).
- `testbenchFor` → `designUnderTest(analysis)`: the file's first unit with role `rtl`,
  else its first unit. That is the whole cause: the unit is never chosen.
- The design pane's `PaneTarget` has `unitName`, the unit the pane runs, which follows
  the code (`withCurrentUnit`).
- `RunTestbenchDialog.tsx` is an existing radio-list dialog of units
  (`file › unit`), the pattern to follow.

## 3. Design

All decisions are pure and tested; React only wires them.

1. **Candidates** (`testbenchTemplate/index.ts` `designUnitsOf`): in file order, the units
   with role `rtl` and any other unit with ports (a design the detector misreads, e.g. one
   whose code looks simulation-only); every unit when there is neither. A name declared
   twice (by `unitKey`: VHDL ignores case, Verilog does not) counts once. A design and its
   portless testbench in one file give one candidate.
2. **Default** (`defaultDesignUnit`), with nobody choosing: the first `rtl` unit as before,
   else the first candidate (the one unit with ports rather than a portless testbench
   before it, which no testbench can wire).
3. **When to ask** (`testbenchCreation/unitChoice.ts` `unitQuestionFor`): two or more
   candidates. One or none: no dialog, as before.
4. **The dialog** (`testbenchCreation/TestbenchUnitDialog.tsx`, after
   `RunTestbenchDialog`): title *Create testbench*, subtitle *inv.vhd declares more than
   one design.*, the question *Which design should the testbench test?*, a radio per
   candidate with its detected role icon, buttons *Cancel* and *Create testbench*
   (autofocus). Preselected: the unit the design pane shows (by `unitKey`) when it is a
   candidate, else the default unit. Escape / Cancel make nothing.
5. **Name**: a testbench for a chosen unit is `<unit>_tb` (`invters_tb.vhd`), so each
   design in the file can have its own. Without a choice it stays `<stem>_tb`. When the
   name is taken or not legal, `NewFileDialog` opens with that name suggested and the
   subtitle *A testbench for inv.vhd › invters*; its language switch keeps today's
   behaviour (the other language gives the empty testbench naming the unit).
6. **Content**: `TestbenchDesign` gains an optional `unitName`. `testbenchFor` tests that
   unit, read again from the analysis as it is at Create, among all the units the file
   declares. **A chosen unit the file no longer declares gives the empty testbench naming
   it, never a testbench wired to another unit.**
7. **Steps** (`testbenchCreation/flow.ts`, pure): each step is decided from the project as
   it reads at that moment: `stepForRequest` (ask, or go on), `stepForAnswer` and
   `stepForName` lead to *ask*, *name* (New File), *write*, *gone* (the design file was
   deleted meanwhile: a console line, no file, never a plain design) or *none*.
   `useCreateTestbench.tsx` keeps the unit question and the testbench New File is naming
   (`TestbenchRequest`: design file id, its name when asked, language, unit) apart from
   New File's design mode, and carries the steps out.
8. **The design pane of a pair** (`pairing.ts` `testedUnit`): for a pair override and for a
   design paired by detection, the design pane shows the unit the testbench tests, not
   the file's first design unit: the instance named like the testbench (as pairing rule
   4), else its first instance of a design unit, else of any unit. After *Create
   testbench* for `invters`, the design pane opens at `entity invters`, and its Play runs
   it.
9. **A second testbench**: the design pane's RTL badge menu (with a testbench beside it)
   gains *Create testbench…*, the same flow, so `inv_tb` can follow `invters_tb`. The new
   testbench takes over the pair override; the first stays in the project (*Pair with
   another file…*).
10. **Code layout**: `src/components/workbench/testbenchCreation/` takes the flow out of
    `Workbench.tsx`: `flow.ts`, `useCreateTestbench.tsx`, `TestbenchUnitDialog.tsx`,
    `unitChoice.ts`, and test fixtures. Workbench keeps only what is its own (adding the
    file, pairing, opening New File, the console). Strings in `testbenchText.ts`. The
    folder is in `NEW_CODE`.
11. **onCreateTestbench** gains the shown unit: `onCreateTestbench(designFileId,
    shownUnitName)`; the empty state passes the design pane's target as `withCurrentUnit`
    reads it now, the badge item the pane's current target.

## 4. Tests

- `unitChoice.test.ts`: two entities → both, in order; one entity / design + its testbench
  → no question; preselect the shown unit, in any case for VHDL, exact case for Verilog;
  a gone shown unit → the first; two Verilog modules differing only in case → two;
  New File's name and subtitle.
- `flow.test.ts`: two entities ask, one makes `one_tb.vhd` at once, a gone file does
  nothing; an answer makes and wires `<unit>_tb`, goes to New File with the unit kept when
  that name is taken, and says so when the file was deleted meanwhile; New File's Create
  wires the unit chosen before it opened, does not swap a unit renamed meanwhile for
  another, and makes nothing for a deleted file.
- `testbenchFor.test.ts`: the chosen unit is wired and all six ports mapped; any case; a
  chosen unit still declared but no longer offered is wired; no choice → `inv`; no design
  unit → the one with ports (a Verilog checker + sim model); a gone choice → the empty
  testbench naming it, not `inv`; `freeTestbenchFileName` with a unit, and taken in
  another case.
- `pairing.test.ts`: an override pair `inv.vhd` → `invters_tb.vhd` shows `invters` (fails
  on the old code); a testbench instantiating `inv` and `invters` shows the one it is named
  after; one of another name shows its first instance; a pair by detection shows
  `invters` too.
- `TestbenchUnitDialog.test.tsx`: the reason, every unit, the preselected one checked.
- Chrome (worktree Vite on 5174, 2026-12-10), all passed: `inv.vhd` → *Show testbench
  beside* → *Create testbench* → dialog with `inv` (preselected) and `invters`; *Cancel*
  made nothing; `invters` → `invters_tb.vhd` with `a1…f3` mapped, beside `inv.vhd` scrolled
  to `entity invters`; it runs once `invters` has its own `library`/`use` clause (Rune's
  file lacks it, so GHDL reports `no declaration for "std_logic"` in the design itself);
  the RTL badge's *Create testbench…* preselected `invters`, `inv` → `inv_tb.vhd`; again
  for `inv` → New File *A testbench for inv.vhd › inv*, `inv_tb` taken, `inv_tb2` → a
  testbench of `inv`; New File's *Cancel* made nothing and the next New File was the plain
  design dialog; a one-entity file → `one_tb.vhd` with no dialog; `gates.v` with `and2`
  and `or3` → the dialog, `or3` → `or3_tb.v` wired to `or3`.

## 5. Review log

- **Plan, Codex round 1**: 8 findings. Taken: #1 (no way to a second testbench → badge
  item), #2 (candidates include units with ports; dialog shows the real role), #3 (a
  vanished choice never falls back to another unit), #4 (override pair shows the tested
  unit), #6 (`unitKey` everywhere; tests for case and taken names), #7 (explicit pending
  state), #8 (lint budget). #5 (stale shown unit) was mostly moot, since a stale name
  already falls back to the default, but the empty state now passes `withCurrentUnit`'s
  reading anyway.
- **Code, Codex round 1**: 3 findings, all taken. P1: `testedUnit` searched only `rtl`
  units, so a chosen unit with ports that the detector reads as a testbench put another
  unit in the design pane; it now searches every unit, design units first. P2: the
  no-choice default had changed for a file with no design unit (revised again in round
  2). P2: the stateful paths had no tests; the decisions moved from the hook into the
  pure `flow.ts`, with `flow.test.ts`, and *maps every port* checks all six ports.
- **Code, Codex round 2**: 2 findings, both taken. `testedUnit` went by design-file order:
  a testbench instantiating `inv` and `invters` showed `inv`; it now prefers the instance
  named like the testbench, then instance order. With one candidate that the detector
  reads as a testbench after a portless unit, nobody is asked and the old "first unit"
  default skipped the candidate; the default is now the first design unit, else the first
  candidate.
- **Code, Codex round 3**: 2 findings, both taken. A design paired by detection (no
  override) still showed the file's first design unit; `pairForDesign` uses `testedUnit`
  too. A chosen unit the file still declares but no longer offers got the empty template;
  the chosen name is now looked up among all declared units (both dialogs are modal, so
  this needs a change from outside the editor).
- **Code, Codex round 4**: no findings. Checked again in Chrome after round 3: the design
  pane of `inv.vhd` beside `invters_tb.vhd` runs `invters` (its Play offers
  `invters_tb.vhd › invters_tb`), and the testbench runs.
