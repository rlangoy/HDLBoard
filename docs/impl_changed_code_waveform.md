# The Waveform button after the code has changed

Status: implemented. Codex advice on the plan (§ 4), four code review rounds (§ 5), the last with no changes.

## 1. The wish (Rune, 2026-12-09)

> If a testbench or its RTL code has been changed and a user clicks the Waveform button,
> the user should be asked whether the program should simulate the changes before viewing
> the waveform.

Today the button opens the newest waveform whatever has happened to the code since. A
student edits the design, presses Waveform, and studies a waveform of the code before the
edit — and wonders why the fix "did nothing".

## 2. Facts (read from the code)

- `Workbench.tsx` `startRun` calls `waveView.runStarted({ sources, topFileName, title, source })`
  with `runFiles = filesForRun(files, topFile.name)`: exactly the files the backend compiles.
- `useWaveformView` keeps a `RunOrigin` per run that offered a waveform (`runOrigins.ts`,
  `{ source, fileIds }`, the last 4). `newestOrigin` is the waveform the button opens:
  opening fetches `state.ready`, the newest run's offer.
- `source` is `runSource(fileId, unitName)` = `"<fileId>|<unit>"`, an opaque string.
- The button's click (`Workbench.tsx` ~1890): with a testbench on screen whose waveform the
  view does not have (`waveRunTarget`), it runs that testbench (`handleRunPane('tb', …)`)
  and `openWhenReady()`; otherwise `waveView.button.onToggle()` (close when pressed, the
  *No waveform yet* dialog when empty, else open).
- Edits change `files[i].content` in `handleContentChange`; ids survive renames.
- There is no "dirty since run" flag anywhere; comparing the contents is the only sure test,
  and it also says "unchanged" for an edit that was undone.

## 3. Design (as built)

### 3.1 What counts as changed (pure, `runOrigins.ts`)

`startRun` gives `waveView.runStarted` the run's **inputs** (`RunInputs`): every file sent
for it (`filesForRun`) as `{ id, name, content }`, the compiler options as `optionsKey`
writes them (keys sorted, an empty group the same as none), and the run as started,
`target: { fileId, runTarget, unitName }` (null when Start ran with no top file). The
inputs ride on the run's `RunOrigin`, kept when its `WAVE-READY` arrives.

`changedInputs(inputs, now)` → null, or `{ files, deleted, options }`:

- `files`: a file sent now whose text or name differs, or that was not sent then (a new
  file in the same source folder, a Verilog include) – by its name now;
- `deleted`: a file sent then and not now – by its old name;
- `options`: the compiler options differ.

"Sent now" = `filesForRun(files, current name of target.fileId)`, the selection Start
makes. Files outside it are not looked at. An edit that was undone is no change.

### 3.2 When the button asks (`useChangedCodeQuestion`)

The run compared is the one the click opens (`openingOrigin`): the newest offer
(`state.ready.run`), else the waveform kept on screen (`state.dataRun`) – not the last
origin, which can outlive its offer. The button asks when all hold:

1. it is `'new'` or `'enabled'` (not pressed, not empty), nothing runs, waveforms are recorded;
2. `waveRunTarget` is null (that path runs another testbench already, without asking);
3. the origin has inputs and `changedInputs` is not null.

Otherwise it does what it did. Console links (*Open waveform*, time links) do not ask:
they belong to the run that just ended and go with the console at the next Start.

### 3.3 The question

```
[waveform icon]  Your code has changed
                 since this waveform was recorded

This waveform was recorded before your latest changes, so it may not show
what your code does now.

Changed: counter.vhd and counter_tb.vhd.

Run the simulation again and show the new waveform?

               [Cancel]  [Show old waveform]  [Run and show]   ← default
```

- `Changed:` lists names, `old.vhd (deleted)`, `the compiler settings`; past four names,
  "a, b, c and N more files".
- **Run and show**: `runAsTop(fileId, runTarget, unitName)` – exactly the run that recorded
  it – and `openWhenReady()`. Checked again on the press. A compile error shows as usual
  and no view opens.
- When the file or unit is gone (`canRun` false), *Run and show* is left out; a note says to
  open the testbench and press ▶, and *Show old waveform* is the default.
- **Show old waveform**: what the button did before. **Cancel** / Escape / backdrop: nothing.
- No *Don't ask me again* (Codex agreed: it would hide the warning where it matters).

### 3.4 Where the code is

- `runOrigins.ts`: `RunTarget`, `RunInputs`, `ChangedInputs`, `changedInputs`, `optionsKey`.
- `useWaveformView.ts`: `StartedRun.inputs`, `openingOrigin`; a project switch also forgets
  the runs' origins and a pending open.
- `ChangedCodeDialog.tsx`, `useChangedCodeQuestion.tsx` (`changedSince`), with tests.
- `Workbench.tsx`: inputs in `startRun`; the hook beside `waveButton`; the dialog rendered.

## 4. Codex round 1 (advice on the plan)

Taken: compare the origin the click opens (by run id), not the newest; include names and
compiler options; a structured, optional, re-validated target instead of parsing `source`;
no question while recording is off or a run goes on; ask for the same testbench too; a
boolean-plus-names result (a deleted file still asks); clear origins on a project switch;
plainer wording ("Run and show", "This waveform was recorded before your latest changes").

Not taken: clearing a pending open when the socket closes (`onClosed`). No `WAVE-READY`
can follow a close, and the next `runStarted` clears it, so it cannot open a view late.

## 5. Review log

### Code round 1 (Codex)

1. *Run and show* sent the run's `runTarget`, null when the file held one unit; a unit added
   above it since would run instead. **Fixed**: it names `runTarget ?? unitName`.
2. A project opened while the question is up left the old question over the new project.
   **Fixed**: the question keeps the project key it was asked in and shows only in that one.
3. `canRun` was computed at each render, so *Run and show* could vanish under the focus.
   **Fixed**: decided when asking; checked again on the press (nothing runs if it fails).

Tested in Chrome (dev server, own backend on port 9020), AND gate testbench example:
first press runs and opens (old path); `and` → `or`, press: the question, focus on
*Run and show*; Escape: nothing runs, focus back on Waveform; *Run and show*: runs (the
asserts fail, as they should) and opens the new waveform; no change: opens at once;
`or` → `xor`, *Show old waveform*: opens the old one, nothing runs; `xor` → `or` again (as
recorded): no question; a testbench edit: "Changed: and_gate_tb.vhd."; testbench deleted:
"Changed: and_gate_tb.vhd (deleted).", the note, *Show old waveform* the default.

### Code round 2 (Codex)

Round 1's fixes confirmed. New: with the run's top file deleted, `filesForRun` had no top
and chose the VHDL folder, so a Verilog run's remaining files read as "(deleted)".
**Fixed**: with the top gone, the run's own files that still exist are compared (test added).

### Code round 3 (Codex)

Round 2's fix confirmed. New: only the last four runs' origins were kept, so the waveform
kept on screen through four runs that offered one (unopened) and a fifth that failed
before offering lost its origin, and the button opened it without asking. **Fixed**:
`withOrigin` always keeps the shown waveform's origin (`dataRun`), which Go to declaration
reads too (test added).

### Code round 4 (Codex)

NO CHANGES NEEDED.

Tested again in Chrome after the fixes, in a freshly loaded tab: the deleted testbench
lists only "and_gate_tb.vhd (deleted)" (not the folder's other files); *Run and show*
twice in a row (`and` → `or` → `and`, Enter on the focused button) opens each new
waveform. (A tab that had taken the hot updates of these files kept showing the previous
waveform after a rerun – gone after a reload, so an artifact of Fast Refresh.)
