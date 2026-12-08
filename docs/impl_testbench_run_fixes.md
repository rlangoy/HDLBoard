# Testbench runs: the waveform's end, the board line, and a design output driven twice

Status: plan, revised after Codex round 1 (log at the end). Nothing is implemented yet.

## 1. What a student saw (2026-12-08)

A first testbench for the starter `DE1_SoC.vhdl` (`LEDR <= SW;`), with the generated
`DE1_SoC_tb` (portless, `uut : entity work.DE1_SoC port map (… LEDR => LEDR …)`) and this
stimulus process:

```vhdl
LEDR <= "0000000000";  wait for 100 ms;
LEDR(1) <= '1';        wait for 100 ms;
LEDR(2) <= '1';        wait for 100 ms;
LEDR(3) <= '1';
std.env.finish;
```

Run in Chrome against the dev server (GHDL 6.0.0, GHW waveform):

1. `LEDR(1)` turns `X` at 100 ms and `LEDR(2)` at 200 ms. The testbench drives `LEDR`,
   an `out` port of the design that `LEDR <= SW` already drives: two drivers of a resolved
   `std_logic_vector`, `'0'` against `'1'` → `'X'`. Not a simulator bug. Removing the `uut`
   instance gives `0x000 → 0x002 → 0x006`, no `X` (measured).
2. The waveform ends at **200 ms**, though the console says `simulation finished @300ms`.
   Fit stops at 200 ms, the cursor cannot pass it, and the change at 200 ms is drawn with
   zero width (only the cursor at exactly 200.0 ms shows `ledr[2] = X`).
3. The console's first line is `Board: DE1-SoC`, so the student asks why the IO board
   interferes. It does not (measured and read):
   - a portless top runs in batch mode, `ghdl -r DE1_SoC_tb`, no board wrapper
     (`server/src/engines/ghdlEngine.ts` `prepareBatch`);
   - `STIM` is dropped unless the run is a board run (`server/src/session.ts` `handleStim`);
   - the board pane folds away while the testbench is the top file.
   The board line is the only trace, and it misleads.

The fixes below are §3 (item 2), §4 (item 3) and §5 (item 1: HDLBoard says so at Start).

## 2. Facts

- The console is cleared at each Start (`Workbench.tsx` `setLogLines([])` before the run),
  so the lines `WaveformPane` gets (`consoleLines`) belong to the newest run.
- GHW has no end-of-run stamp: `ghwValues.ts` `endTime` is the time of the last cycle that
  changed something. GHDL's VCD writes a final `#<time>` at the stop even with no change
  there (measured: `simulation stopped @200ns`, VCD ends `#200000000`), and so does Icarus
  (measured: `$finish called at 300000 (1ps)`, VCD ends `#300000`). So only GHW, the VHDL
  default, loses the end.
- GHDL's end lines, as the console shows them: `simulation finished @300ms`
  (`std.env.finish`), `simulation stopped @200ns` (`std.env.stop`). Neither is a report
  line, so `consoleTimes.ts` `lastReportFs` (`parseGhdlReport`) never reads them.
- `runEnd()` (`initialView.ts`) = max(`data.endTime`, first error, last report time), but
  most of the viewer uses `data.endTime` directly: `Body`'s scene `endTime` (where traces
  stop), `viewSetup.ts` (`runEnd: data.endTime`, `rememberedPlace`), and the clamp bounds.
  The spec says the traces stop "where the run ended" (`waveform_viewer_spec.md`, time span).

- A new run keeps the old waveform on screen as stale (`waveState.ts`), while the console
  already holds the new run's lines; `waveState` accepts decoded data only for the run it
  offered (`dataRun`). So a time read from the console is not tied to the waveform shown.
- GHDL, a `severity failure` assertion: no `simulation stopped` line; the console has
  `f.vhd:4:94:@200ns:(assertion failure): boom`, then `ghdl:error: assertion failed`,
  `ghdl:error: simulation failed` (measured). Its VCD ends `#200000000`.
- The backend sees every output line before the rate limiter drops any
  (`session.ts` `forwardOutputLine`), and sends `WAVE-READY <run> <format> <bytes> <status>`
  after the process ended and before `DONE`/`ERROR` (`announceWave`). The client's
  `parseWaveReady` (`hdlClient.ts`) reads the first four fields and ignores more; the
  server's own `decodeWaveReady` (`protocol.ts`, used by its tests) does the same.

## 3. Fix A — the waveform reaches the run's end

The run's end comes from the backend, with the waveform it belongs to.

**Backend.** `server/src/runEndTime.ts` (new, pure): `lineTimeFs(line)` — the time a
simulator output line names, in femtoseconds:

| Line | Example | Time |
|---|---|---|
| GHDL report / assertion | `tb.vhd:39:9:@200ns:(assertion failure): boom` | 200 ns |
| GHDL end | `simulation finished @300ms`, `simulation stopped @200ns`, `ghdl:info: simulation stopped by --stop-time @1us` | the `@` time |
| Icarus end | `tb.v:8: $finish called at 300000 (1ps)` (also `$stop`) | 300000 × the printed unit |

Anything else, a negative, non-finite or non-integer result: undefined. `Session` keeps the
largest time of the current run (`runTimeFs`, reset when a run starts), fed from
`forwardOutputLine` for batch runs. `announceWave` adds it as a fifth field,
`WAVE-READY 3 ghw 1234 complete 300000000000000`, only when known; the field is the
integer femtoseconds in decimal (it may pass 2^53 for runs of over ~9 s simulated; the
client reads it as a `Number`, which is exact enough to draw). `protocol.ts` encodes and
decodes the optional field (`endFs?`).

Only the largest time is kept, and it can only lengthen the waveform (below), so a line a
student prints that looks like an end line can at most stretch the axis of their own run.
Stopped, timed-out and size-limited runs get whatever times their output named before the
kill — often none, and then nothing changes. The status field still says how the run ended.

**Frontend.** `WaveReady.endFs?` (`hdlClient.ts` `parseWaveReady`: an optional fifth field
of digits, else undefined; an old backend sends none). `waveState` keeps the offered run's
`endFs` with its offer; when that run's decoded data is accepted, `withRunEnd(data, endFs)`
makes `endTime = max(data.endTime, ceil(endFs / data.tickFs))` — once, for that run, so the
stale waveform keeps its own end and the data's identity changes only on acceptance. Every
consumer of `data.endTime` (the scene, where traces stop; `viewSetup`'s `runEnd` and
`rememberedPlace`; the clamp; the cursor field) then sees the run's end.

Because the backend's time includes report times, a report or error after the last change
is inside `endTime` too, so the scene and `runEnd()` agree for those runs (Codex R1 #2).
`runEnd()` keeps its console moments as a fallback for an old backend.

The console-side `runEndFs` written while round 1 ran is removed again (the backend owns
the rule); the moments stay as they were.

Tests: `runEndTime.test.ts` (each line kind, units, garbage, negative, a report's text
that contains "simulation finished" is still a report); `session` test: a batch run whose
output ends `simulation finished @300ms` offers `endFs` 3e14, one with no time line offers
none; `protocol.test.ts` round trip with and without the field; client `parseWaveReady`
with 4 and 5 fields and a malformed fifth; `waveState`/`withRunEnd` test: a GHW-like data
ending at 200 ms with `endFs` 300 ms ends at 300 ms, the last span reaches it, and a
stale waveform is not changed by the next run's offer.

## 4. Fix B — a testbench run does not name the board

`Workbench.tsx` `logRunBoard`: when the run's top unit certainly has no ports, the first
line is `TESTBENCH_RUN_LOG` (`boardText.ts`):

> `Testbench run: the board is not used. The results are in the waveform and this output.`

and the "not installed, choose a board" line is not written. The design-check notice
`logRunBoard` also writes stays as it is.

"Certainly portless" mirrors the backend's choice of top (`findTopEntity` for VHDL): the
unit named by `runTarget` (language-aware `findUnit`), else, for VHDL, the first entity of
the top file in file order (the backend's `names[0]`). Verilog: the named unit, or the
file's only module; with several modules and no target the old line stays (the backend's
root choice is not mirrored). `hasPorts === false` means no port clause or header list was
found (`designUnits.ts`); an empty `port ()` is illegal VHDL, so this is "no ports". With
no analysis, or no such unit: the old line.

Not changed: the `RUN` still carries the board's ports and the terminal settings (the
backend ignores both in batch mode), and the board pane's folding.

Tests: `boardUi.test.ts` for the text; a pure `isPortlessTop(analysis, runTarget)` in its
own small module with tests: named target, first entity of a two-entity file, a board
design, Verilog single module, Verilog two modules with no target (undefined).

## 5. Fix C — "a design output is driven here too" at Start (narrow first version)

A Start-time project check beside `outputReadWarnings`, for the student's exact case and
nothing wider (Codex R1 #11):

- the architecture's entity is portless (a testbench), VHDL;
- an instance in it maps a **whole** formal that is an `out` or `buffer` port of the
  instantiated entity to a **plain signal name** declared in the architecture
  (`LEDR => LEDR`); generic maps, selected formals (`q(0) => x`), positional maps,
  expressions, conversions and `open` are skipped;
- the instantiated entity is declared exactly once among the run's VHDL files (found by
  name; `entity work.X`, `entity work.X(arch)` and a component instance of `X`); its port's
  mode is read bounded to that entity's own port clause (as `outputReads.ts`
  `portModesOf` does);
- a driver of that signal in the same architecture: `simOnly/drivers.ts` `bodyDriversOf`
  (one per process or concurrent statement, its 'Z' bits already taken out; a driver left
  with no bits is a tri-state source and is not warned about). Since the whole signal is
  connected, every driven bit overlaps; no overlap policy is needed.

One warning per such driver, on its first assignment's line, in GHDL's format, so the
editor marks it and the console lists it:

```
DE1_SoC_tb.vhd:39:9:warning: `LEDR` is an output of `uut` (DE1_SoC, line 23), so the design may already drive it. Driving it here as well gives it two drivers, and where they differ it becomes 'X'. A testbench drives the design's inputs and checks its outputs with assert.
```

(Codex R1 #8: "may already drive", "where they differ".) The instance label comes from
the token before the instance's `:`; the line is the instance's.

`symbols/instances.ts`: `InstanceConnection` gains optional `map: 'port' | 'generic'`,
`label?: string`, `labelLine?: number` and `formalSelected: boolean` for VHDL; existing
users ignore them. The check needs `FileAnalysis` for `bodyDriversOf`, so it takes the
project analysis Workbench already has (`tb`), not only the snapshot.

Tests: the student's testbench (one warning, line 39, not four); two processes driving it
(two warnings); `inout` skipped; a driver of only `'Z'` skipped; a selected formal skipped;
a component instance; the entity in another run file; the entity in no run file / in two;
a non-portless (design) architecture skipped; a signal shadowed by nothing else but named
in another case.

## 6. Not changed: the empty RTL pane after an edit

The RTL pane keeps "This testbench does not instantiate a design" after the instance is
typed back, until the next pair-change event (Start refilled it, measured). That is D7 of
`impl_split_screen.md` ("the layout changes only on a pair-change event — never while
typing"), so it stays.

## 7. Verification

`npm run typecheck`, `npm run lint`, `npx vitest run`; in `server/`: `npm run typecheck`,
`npm run lint`, `npm test`. Then the student's testbench in Chrome (restart the backend
first): the waveform fits 0–300 ms and the 200 ms change has width; the console starts with
the testbench line, not `Board: DE1-SoC`; the new warning sits on line 39 and in the
console. A board run of `DE1_SoC.vhdl` still logs `Board: DE1-SoC`.

## 7b. Fix C, second version: the warning names the design's own driver

A student read "the design may already drive it" as the board driving LEDR. The board is
not part of a testbench run; the second driver is the RTL's `LEDR <= SW;`, and even with
that line removed the instance's `out` port still drives its initial value 'U' (plain GHDL,
2026-12-08: `00000000X0` with the line, `UUUUUUUUUU` without). So the warning names the
real driver and drops "may": an output port always drives its signal.

Two wordings (after the plan review, § 8 "7b Plan R1"):

- **The design's assignment, when it is certain:** the instance is `entity work.x(arch)`
  (that architecture) or `entity work.x` with exactly one architecture of `x` in the run's
  files (a component instance may be rebound by a configuration); every VHDL run file's
  analysis is current; and that architecture has an assignment to the port, outside every
  generate (a for-generate's range may be empty), that drives a value (not only 'Z'). The
  earliest such assignment is quoted, comments out, whitespace collapsed, cut at 60
  characters with "…":
  `signal "LEDR" is connected to output "LEDR" of uut (DE1_SoC, line 28), and the design
  assigns that output (DE1_SoC.vhdl line 27: LEDR <= SW;). Driving it here as well gives it
  two drivers, resolved together: '0' against '1' gives 'X'. The board is not part of a
  testbench run. Drive the design's inputs (such as CLOCK_50, SW, KEY) and check LEDR with
  assert.`
- **Otherwise, what an output port does**, never "the design does not assign it" (the
  scan may miss a child instance's driver): `…, and an output always drives the signal it
  is connected to: where the design assigns nothing, with its initial value ('U' for
  std_logic unless the port declares one). Driving it here …`

The inputs are the entity's `in` ports in declaration order, the first three "such as",
then "…"; with none, just "Drive the design's inputs". The architecture is found among
all the run's VHDL files, so it may sit in a file of its own, which is then named. The
check stays VHDL only: a Verilog design is not in the entity index, so nothing is said.

## 7c. A "!" on the design's side too

Asked 2026-12-08: in the split view the "!" is only on the testbench's line; the other
driver, the design's, should be marked as well, to show the two drivers side by side.
The editor marks a line only for an `error` or `warning` diagnostic (a `note` is
dropped), so the design's side is a second warning, in the design's file, made by the
same check from the same connection (drivenOutputs.ts):

- **Where:** on the design's quoted assignment when § 7b quotes one (its statement's first
  line and column); otherwise on the port's name in the entity's port clause (`LEDR : out
  …`), which the token reader always knows.
- **What it says** (short, it shows under the RTL line): `output "LEDR" is assigned here,
  and the testbench drives the signal connected to it as well (DE1_SoC_tb.vhd line 45:
  LEDR <= "0000000000";), so it has two drivers: '0' against '1' gives 'X'. This line is
  fine: the testbench should drive the design's inputs and check LEDR with assert.` On the
  port: `output "LEDR" drives the signal it is connected to in the testbench, which drives
  it as well (…), so … The port is fine: …`
- **Once per design place:** several testbench drivers (or testbenches) of the same output
  give one design-side warning, naming the first testbench line found.
- The testbench's own warning is unchanged. Both are ordinary warnings: the status counts
  2, and both appear in the console. Board runs: the check already reads all project files
  (the testbench's warning shows then too); the design-side warning follows it.

## 8. Review log

**Plan R1 (Codex).** Taken: #1/#3 the end is run-scoped and comes from the backend with
`WAVE-READY`, applied once at acceptance (the console-based `withRunEnd` in `WaveformPane`
is dropped); #2 the backend's time includes report times, so a report or failure after the
last change is inside `endTime`; #4 best effort, can only lengthen, status kept; #5 the
Icarus unit is parsed, bad values rejected, both formats take the max; #6 portless is
decided only when the backend's choice is mirrored for certain, otherwise the old line,
and the design-check notice stays; #7–#10 and #11 Fix C is narrowed to whole-signal
`out`/`buffer` connections in portless architectures, reuses `bodyDriversOf`, bounds the
port lookup, extends `InstanceConnection` with map kind, label and selection, and words
the warning as "may" and "where they differ".

**Plan R2 (Codex).** Taken, and they override the sections above where they differ:
- #1 While the shown waveform is stale (a newer run started), the pane uses no console
  moments: they belong to the newer run. Fixes the cross-run mix for old backends too.
- #2 Fix C does not reuse `bodyDriversOf` (a synthesis view: it drops `translate_off` code
  and cuts 'Z' bits). A simulation view in `drivers.ts`, `simulationBodiesOf(file)`: all
  assignments of each architecture, grouped per process / concurrent statement, nothing
  hidden; a driver is skipped only when every assignment of it drives 'Z'. Each body
  carries its offset range (#9), and connections join drivers by that range.
- #3 `instances.ts` `instantiatedUnit` returned `map` for `generic map (…) port map (…)`:
  fixed by walking back over a `generic map (…)` before the unit name; tested, which also
  fixes port links for such instances.
- #4 The server writes the end with `BigInt` digits; the client accepts 1–30 digits, reads a
  `Number`, refuses a non-finite one, and the end only ever lengthens the data
  (`max(endTime, ceil(endFs / tickFs))`), so rounding past 2^53 cannot cut it short.
- #5 GHDL units fs, ps, ns, us, ms, sec, min, hr; tested.
- #6 The time is kept on the run's own wave record (`beginWave`), fed by that batch run's
  output callback: a killed run's late lines cannot reach the next run's offer; Reset makes
  a new record.
- #7 `endFs` is sent only for GHW, the one format without an end stamp; a VCD (GHDL's, or a
  Verilog student's own dump that may stop recording before `$finish`) keeps its own end.
- #8 Version skew: an old frontend ignores the fifth field; an old backend sends none and
  the GHW end stays at the last change there (the console moments still widen the window).
- #10 The warning is given only for signals declared `std_logic`, `std_logic_vector`,
  `signed` or `unsigned` (resolved in VHDL-2008, so two drivers elaborate and resolve).
- #11 Fix B with no top file keeps the old line.

**Note on plan R2 #3.** Checked before changing anything: `generic` and `map` are keyword
tokens, which `instantiatedUnit`'s walk back already skips, so `generic map (…) port map (…)`
was not broken (a probe gave the unit for every connection). Not changed; the connection
now carries its map kind (`port` / `generic`) and the instance label's token, which Fix C
uses, and a generic-map case is tested.

**Code R1 (Codex).** All taken:
- #1 A VHDL assignment releases its target only when its whole value is 'Z' (`'Z'`,
  `"ZZ…"`, `(others => 'Z')`, perhaps `after` a time), comments removed:
  `x <= '1' when en else 'Z'` drives, and a 'Z' in a comment is no value.
- #2 The simulation scan keeps assignments in a for-generate (always elaborated); an if- or
  case-generate may not be, and stays out.
- #3/#4 Entities and their ports are read from the tokens (`entity <name> is`, any lines,
  several on one), each port from the entity's own port clause, so a later component's port
  of the same name is never taken. The detector's units are not used for this: they miss
  the first of two entities on one line.
- #5 A time that is not a whole number of femtoseconds (`@0.5fs`) is no time; a float's
  error on a decimal (`1.1ns`) is still accepted.
- #6 Session tests for Reset (only the restarted run's lines) and Stop (only lines before
  it); the stale rule is a pure `runMoments(lines, stale)`, tested. A real-GHDL test shows
  `endFs` 300 ns for a run whose last change is at 200 ns.

**Code R2 (Codex).** All taken:
- #1 An entity's ports are only its own clause: an optional `generic (…);` and then
  `port (…)` straight after `is`. A `port` in one of its declarations (a package's
  component) is not the entity's.
- #2 An instance inside an if- or case-generate may not exist: its connections are left
  out too (each simulation body carries those ranges as `mayNotRun`).
- #3 Times are converted exactly, with integer arithmetic: a time that leaves a remainder
  of a femtosecond (`@0.0001fs`, `@1000.5fs`) is no time; the float tolerance is gone.

**Code R3 (Codex).** NO CHANGES NEEDED. The review loops end here.

**7b Plan R1 (Codex).** Taken, as written into § 7b:
- #1/#3 No "never assigns" wording (a child instance's driver, or one the scan misses,
  would make it false): the general wording says what an output port does, with "'U' for
  std_logic unless the port declares one". `open` stays out (only a plain signal actual).
- #2 "Where they differ it becomes 'X'" was too broad ('Z' against '1' is '1'): now
  "resolved together: '0' against '1' gives 'X'".
- #4 The quoted assignment is the earliest that drives a value, not a 'Z' before it.
  The warning says the design "assigns that output", not that this line causes the 'X'.
  Bit overlap is not checked: an output's unassigned bits still drive their initial value.
- #5 A line is quoted only when the binding is certain: `entity work.x(arch)`, or
  `entity work.x` with one architecture; never for a component instance.
- #6 "The board is not part of a testbench run." is in every wording.
- #7 Architecture found across all run files; a missing or stale analysis gives the
  general wording; Verilog designs are out of scope (no entity, no warning).
- #8 The inputs are named "such as".

**7b Code R1 (Codex).** All taken:
- #1 A line is quoted only for `entity work.x` or `entity x` (the run's own library);
  `entity other.x` gets the general wording.
- #2 Architecture names are read from the tokens, so a comment in the header cannot hide
  one; a body whose name cannot be read gives the general wording.
- #3 One generate parser for the simulation view: `elsif … generate` and `else generate`
  belong to the open generate, closed by its one `end generate`. Assignments in any
  generate are not quoted. The synthesis check keeps its own reading (out of scope).
- #4 The quoted statement is rebuilt from the source: only real comments go (`"--"` in a
  string stays), a selected assignment starts at its `with`, and the line named is the
  line the quote starts on. CRLF tested.

**7b Code R2 (Codex).** Taken: a `signal` of the port's name anywhere in the architecture
body is a block's own (or a procedure's parameter), which hides the port where it is
assigned; the architecture cannot redeclare the port itself. Then no line is quoted.

**7b Code R3 (Codex).** Taken, more broadly than asked: any declaration of the port's name
in the architecture body (`name :` — a block's signal or port, a parameter, even a label —
or `alias name`) means no line is quoted. Block-port and alias cases tested.

**7b Code R4 (Codex).** Taken: every name of a declaration list counts (`signal LEDR,
other : …`), not only the last; tested.

**7b Code R5 (Codex).** NO CHANGES NEEDED. The review loops end here.

**7c Plan R1 (Codex).** Overrides § 7c where they differ:
- #1 Taken: the check (§ 5, § 7b and § 7c) covers only the run's top, when it is a
  testbench: the top file's unit as Start resolves it (`runTarget`, else the first
  entity, as `isPortlessTop`). A board run has no driven-output warning; of two
  testbenches only the one that runs is checked.
- #2 Taken: the design-side marker is located by file id (a new `recordRelated` in
  useDiagnostics.ts takes located diagnostics), never by name; the testbench's warning
  stays a console line like every project check.
- #3 Taken: the design-side marker is **quiet**: the gutter's "!" and the tooltip, no inline
  text, no underline, not counted, no console line. The testbench's warning is the one
  to act on.
- #4 Taken: one marker per design file, line and port; it names the first testbench
  driver (file order, then offset) and how many more there are.
- #5 Taken: each port name keeps its token's line and column; on the port the wording is
  about the connection ("connected in uut to signal LEDR, which the testbench drives
  too"), not an assignment.
- #6 Not taken: every marker of a run describes that run until the next Start; an edit
  to the RTL file moves or removes its own marker (`followEdit`), as for all run markers.

**7c Code R1 (Codex).** All taken:
- #1/#2 The testbench's architecture is looked for in all run files (it may sit in a file of
  its own, which the warning then names). With two or more, which one GHDL elaborates is
  not certain: nothing is said. When another file's analysis is stale, only the top
  file's own architecture is looked at, so the warning still comes.
- #3 Every output connected to a driven signal gets its marker; the warning names the first.
- #4 The markers name the testbench statement that drives a value, ordered by its place.
- #5 Tested through the store: quiet and not counted, back after dismiss and show, moved
  by an edit above it, removed by an edit of its line (a new Start clears all, as
  `startRun` does). Tabs: GHDL's column, a tab counted as 8.

**7c Code R2 (Codex).** Taken: "and N more places" counts distinct testbench drivers,
so two instances sharing one driven signal are one place; tested.

**7c Code R3 (Codex).** Taken: a driving place is a process (or statement) and signal, as
the driver scan tells them apart, so one process driving two connected signals is two
places; tested.

**7c Code R4 (Codex).** NO CHANGES NEEDED. The review loops end here.
