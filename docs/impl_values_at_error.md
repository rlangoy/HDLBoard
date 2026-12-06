# Values at a runtime error: hover a signal to see it

Status: implemented, 2026-12-04. Review log in § 11.

## 1. What the student gets

A VHDL run stops on a runtime error, for example a bound check failure:

```
ghdl:error: bound check failure at DE1_SoC.vhdl:21
```

A moment later, a console line says that the values are ready. Hovering a signal or a port
in the editor then shows its value in a tooltip:

```
antall
0
The last value before 1048 ms, when the run stopped.
```

- It works for a board run and for a testbench run, in any file of the run: a signal of
  a component shows one line per instance (`u1: inner = "001"`, `u2: inner = "000"`).
- Ports are signals too, so `KEY_N`, `SW`, `LEDR` and `HEX0_N` show the board's inputs
  and outputs as the design saw them.
- A process variable, or a record signal, has no recorded value; its tooltip says so
  in one line, so the student learns why.
- The tooltip shows the **last recorded value** before the step the run stopped in: a
  signal that changed in an earlier delta of that same step still shows its value before it.
- Nothing else about hovering changes. The occurrence highlight, the problem card and
  the Quick Fix rows work as before. The tooltip takes no pointer events.
- The values are kept until the next Run, Stop or Reset.

## 2. Measured (GHDL 6.0.0, Windows, 2026-12-04)

| Observation | Consequence |
|---|---|
| GHDL prints no value at a runtime error, only the line and the process. | The values have to be recorded. |
| `--vcd` at a bound check failure: every signal up to the time step where the run stopped. That step's own `#<time>` line is written, its values are not. | The values are the ones just before the failing step; the last `#` line gives the stop time. The tooltip says "just before". |
| `--vcd-enums`: an enumeration as `s<literal>`, a `character` as `s'a'`. A record is a `$comment r is not handled $end`. Process variables are never dumped. | FSM states show by name; records and variables are named as not recorded. |
| `--read-wave-opt` with `/hdl_board_tb/uut/**` limits the VCD to the design, generates included (`gen(0)`). | The board testbench's own signals stay out. |
| `--disp-tree=inst` prints each instance with its entity (`u1 [instance]`, then `sub [entity]`) and each generate (`gen(0) [for-generate]`) on stdout before the run. | A VCD scope is matched to the entity whose file the student hovers. |
| A `CLOCK_50` counter, 20 ms simulated: 4.1 s without VCD, 6.2 s with it, and 78 MB of VCD. | Too much for a file; it is streamed instead (§ 4.3). |
| GHDL writes the VCD into a Windows named pipe (`\\.\pipe\…`) served by Node's `net` server: 78 MB in 6.6 s, only the last value of each signal kept. | No file on disk; memory is one value per signal. POSIX uses a FIFO, as pacing does. |
| `read(line, t : time)` overflows for `3000000000123 ns` ("overflow in exponentiation"), with `--std=93` and `--std=08`. | Times in the input log are two integers: whole ms, and ns within the ms. |

## 3. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Replay, then read the values.** After a runtime error, the same elaborated design runs once more with the same inputs at the same simulated times, recording a VCD of the design, until it stops again. | Nothing is recorded during the run, so a normal run costs nothing more than one log line per input change. GHDL is deterministic: the same inputs at the same times reach the same error. |
| D2 | **The board testbench logs every input change it applies, with its time** (`stim_log_file`), and **replays such a log** (`replay_file`). Both are generics of the existing `hdl_board_tb`, empty by default. | No new testbench, no new analysis or elaboration: the replay is `ghdl -r hdl_board_tb -greplay_file=…`. Both modes share the input-applying code, so they cannot drift apart. |
| D3 | **The replay must stop as the run did:** the same stopping report (the program name left out), and for a board run after its last logged input and at or after its last heartbeat. Otherwise no values are shown, and the console says the replay stopped differently. | Values from a run that did not fail the same way would be wrong; a loop that fails the same way on another iteration fails the time check. |
| D4 | **Streamed VCD, last values only.** The VCD goes into a pipe; the backend keeps one value per signal and the time of the last step. | Size does not matter (§ 2); nothing large is written to disk. |
| D5 | **VCD, not GHW.** | `--vcd-enums` gives enum names (FSM states), a 30-line reader suffices, and the backend needs no GHW parser. GHW's records are the one thing given up. |
| D6 | **The backend says `VALUES-PENDING` before the run's `ERROR`, then sends one `VALUES` frame or `VALUES-NONE`** (protocol 10). `VALUES` holds the stop time, the scopes with their entities, and each signal's VCD type, width and value. The editor formats them. | The editor knows the declared types (boolean vs. bit, signed vs. unsigned) and draws the tooltip. |
| D7 | **Not replayed:** a run that got RS232 bytes (the transmitter's timing is not logged), a crash with no report, a stopped or completed run, Verilog. The console says why in the first two cases. | Keeps the replay exact. Icarus rarely stops a board run on an error. |
| D8 | **Bounded:** the replay gets `--stop-time` = the run's last heartbeat + 40 ms (a board run), a wall-clock limit (`HDL_VALUES_TIMEOUT_MS`, 60 s), at most 5 000 signals, 4 096 characters per value and 1 MiB of values in all, and at most `HDL_VALUES_MAX_CONCURRENT` (2) replays on the server. A new Run, Stop, Reset or the socket closing kills it. | A replay must never outlive its run's relevance or load the server. |

## 4. Backend

### 4.1 Testbench (`tbTemplate.ts`)

- Two generics: `stim_log_file : string := ""` and `replay_file : string := ""`.
- **Logging.** Where the `io` process applies a queue entry, with `stim_log_file` set, it
  appends `<ms> <ns> <bits>`: `now / 1 ms`, `(now mod 1 ms) / 1 ns` and the entry's bits.
  Opened in `append_mode` and closed for each entry (one per input change).
- **Replaying.** With `replay_file` set, the `io` process starts by reading the log: for
  each line it waits until `ms * 1 ms + ns * 1 ns`, then applies the bits with the same
  `stimApply` text, then waits forever after the last line. Neither the input queue nor
  the output file is touched.
- **Pacing off in a replay.** The stdin variant initialises `paced` to
  `replay_file'length = 0`; the FIFO variant is unpaced already without `pacing_file`.
- The applied times are those of the run: the `io` process applies an entry right after a
  timed wait, at delta 0 of that time step, in both modes.

### 4.2 Engine (`ghdlEngine.ts`, `ghdl.ts`)

`SimEngine.startValuesRun?(plan, replay)` runs `ghdl -r` with the run's flags and target:

- board: `-greplay_file=<log>`, the run's `poll_interval_ns` and `min_dwell_ns`,
  `--stop-time=<ms>ms`, `--read-wave-opt=<opt>` with `/hdl_board_tb/uut/**`;
- testbench: the plain target, `--read-wave-opt` with `/<tb>/**`;
- both: `--vcd=<pipe>`, `--vcd-enums`, `--vcd-nodate`, `--disp-tree=inst`.

Only the GHDL engine has it (D7).

### 4.3 The pipe (`server/src/values/vcdPipe.ts`)

- Windows: a `net` server on `\\.\pipe\hdlboard-values-<random>`, one connection.
- POSIX: `mkfifo <session dir>/values-<n>.vcd`, opened by the backend first, for reading
  and, as a keeper, for writing, both without blocking. The read end is polled (`readSync`,
  64 KiB at a time; after data, an empty read is retried on the next 64 turns of the event
  loop, then waits 1 ms, doubling up to 16 ms), not read through a socket:
  macOS's kqueue never wakes a reader when the last writer of a FIFO closes it, so a socket
  there never ends (§ 11, "Follow-up, 2026-12-06"). Once the replay has exited the keeper is
  closed; a read that returns nothing is then the end, whether or not the replay opened the
  FIFO. The FIFO is removed afterwards.

### 4.4 Readers (pure)

- `vcdLastValues.ts`: fed text chunks; reads `$scope`/`$var`/`$upscope`/`$comment … is not
  handled`, then value changes; keeps the last value per identifier and the last `#time`;
  strips `\r`; caps signals and value length (D8).
- `instanceTree.ts`: reads `--disp-tree=inst` lines (`+-`, `` `- ``, `|` indentation) into
  scope paths with their entity, for instances and generates.

### 4.5 Session (`session.ts`, `server/src/values/valuesRun.ts`)

- A board run gets a per-run `stimlog-<run>.txt`, removed at the next run, Reset and teardown.
- The session counts RS232 bytes accepted during the run.
- When a run fails with a stopping report (`simulatorReport.stops`), `VALUES-PENDING` goes
  *before* its `ERROR`, so the page keeps the socket open (it closes it at a run's end).
- In the next turn, after the `ERROR`: a run with RS232 input, or no free replay slot,
  gets a `LOG` saying why and `VALUES-NONE`; otherwise the replay starts.
- On the replay's end: stopped as the run did (D3) → a `LOG` ("Hover a signal or port in
  the editor to see its last value before the run stopped."), then `VALUES`. Otherwise a
  `LOG` saying why, then `VALUES-NONE`.
- Run, Stop, Reset and teardown kill the replay and wait for its exit before the next
  `prepare` writes the work library.
- The three frames go only to a client that said `HELLO 10` or later.

### 4.6 Protocol 10

`VALUES-PENDING` and `VALUES-NONE` have no body. `VALUES` has a JSON body:

```json
{ "timeFs": "1048000000000000",
  "scopes": [{ "path": "uut", "entity": "de1_soc" }, { "path": "uut.u1", "entity": "sub" }],
  "signals": [{ "path": "uut.antall", "type": "integer", "width": 32, "value": "0" }],
  "unrecorded": ["uut.r"] }
```

Paths are relative to the testbench (`hdl_board_tb` or the testbench entity), lower case, as
GHDL writes them; for a testbench run the root scope is `""`.

### 4.7 What the replay records (`server/src/values/recordingPlan.ts`)

Measured in Chrome (2026-12-04): a DE1-SoC design with an unused `CLOCK_50`, failing at
875 ms, took 53 s to replay, nearly all of it writing the clock's 87 million changes. So
the replay has two passes:

1. **Survey:** the first 1 ms (or less), every signal recorded, and listed by GHDL
   (`--write-wave-opt`). Each signal's changes give its rate.
2. **Replay:** the fastest signals of the design are left out (`--read-wave-opt` lists
   the rest) until the expected changes over the replay fit `MAX_REPLAY_CHANGES` (5
   million). A short replay keeps them all. The ones left out are sent as `fast`; their
   tooltip says "not recorded: it changes too often, like a clock".

The wave option file names a generate without its index (`/tb/gen/g`), so a generate's
signal is left out in all its iterations. A survey that fails falls back to recording the
whole design. After this change the same design, failing at 1090 ms, had its values 22 s
after the error: the run itself took that long to simulate.

## 5. Editor

- `hdlClient.ts` keeps a stopped run's socket open from `VALUES-PENDING` until `VALUES`,
  `VALUES-NONE` or 90 s (`VALUES_ANSWER_WAIT_MS`), and hands `VALUES` on only while it waits
  for them: a new run forgets them. `stoppedValues/stoppedValues.ts` checks the JSON.
- `Workbench` keeps the last values in `StoppedValuesContext`, and drops them at the next
  run and when another project opens. Stop and Reset exist only while a run goes on, when
  there are none.
- `stoppedValues/valueTip.ts` (pure): the hovered symbol, its file's lines and the
  values → tooltip lines.
  1. The design unit around the declaration: `entity E` or `architecture … of E`.
  2. The scopes whose entity is `E`; in each, the name, also inside its generates but not
     inside other instances.
  3. Formatted by the declared type: `integer`/`natural` as decimal (32-bit two's
     complement); `boolean` as `true`/`false`; `std_logic`/`bit` as `'1'`; a vector as
     `"0101"`, with its unsigned (or, for `signed`, signed) value when all bits are 0/1;
     enums and characters as GHDL wrote them.
  4. A variable, or a name in `unrecorded`: "not recorded" with the reason.
- `useHoveredSymbol` also returns where the pointer came to rest on the symbol (added;
  the cell it stores and the highlight are as before); `EditorSurface` draws
  `StoppedValueTip` beside that point, in a portal, `pointer-events: none`, `role="tooltip"`.
  It shows only while the pointer rests on a signal, port or variable with values.

## 6. Tests

- Unit: `vcdLastValues` (scopes, enums, characters, unhandled, `\r\n`, a cut-off last
  line, caps), `instanceTree`, the testbench text (golden files updated, a replay and a log
  variant), the session flow with a fake engine (qualifies, not for RS232, killed by Run,
  `VALUES` only for protocol 10), the client's socket lifetime, `valueTip` (types, instances, generates, variables).
- Integration (real GHDL): the user's program — a key press logged, the run fails, the
  replay fails the same way, `VALUES` has `uut.antall = 0`; a testbench run; a replay that
  does not fail the same way.
- Browser (Claude in Chrome): run the user's program, press KEY0, hover `antall`, `KEY_N`
  and `HEX0_N`; check the highlight, the problem card and Quick Fix still work.

## 7. Not in this version

Verilog; records and process variables; runs with RS232 input; the waveform of the
replay in the viewer.

## 11. Review log

### Plan, round 1 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | The same message can come from a later iteration of a loop. | Taken: D3 also checks the stop time against the last input and the last heartbeat. A testbench that reads files reads the same files in the replay. |
| 2 | The replay must not add a `wait for 0 ns` (an extra delta), and must keep the queued first input. | Taken: the replay waits only when the next logged time is later (`if at > now`); the log has every applied input, the first poll's included. |
| 3 | The clock and UART processes, `--std=93`, other GHDL builds. | Taken in part: the replay uses the same testbench and generics, the UART receiver gets its file only when it had input (then it is not replayed, D7). The integration tests run on the Linux and macOS workflows too. |
| 4 | Cancelling must wait for the replay to end before the next compile. | Taken: `prepareInTurn` awaits `values.settled`; Run, Stop, Reset and teardown cancel. |
| 5 | A FIFO opened for reading can block a libuv worker. | Taken: the FIFO is opened `O_RDONLY | O_NONBLOCK` as a socket, with a non-blocking write keeper, and a 5 s drain limit. |
| 6 | The values are not "just before" the failing statement. | Taken: the tooltip says "the last value before <time>"; vectors are read with BigInt and their width. |
| 7 | Byte budgets, payload checks, stale frames. | Taken: 5 000 signals, 4 096 characters each, 1 MiB in all; the page checks the JSON; a new run forgets awaited values. |
| — | Record during the run instead, opt in. | Rejected: the student would have to turn it on before the crash, and a board run would pay for a VCD all the time (§ 2). |

### Code, round 1 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | VCD signals that share an identifier overwrite each other. | Taken: each identifier keeps all its declarations; every path gets the value. Tested. |
| 2 | A board run with an unreadable input log was replayed without its inputs. | Taken: such a run is not replayed (`stoppedRunOf`); an empty log is replayed as one. |
| 3 | A signal declared in a generate is mixed up with one of the same name in the architecture. | Taken: the declaration's place (`insideNesting`) chooses paths directly in the instance or inside its generates. Tested. |
| 4 | A pipe that does not drain in 5 s gives stale values. | Taken: such a replay fails; so does one whose VCD never got past its header. |
| 5 | A failed pipe setup leaves files behind. | Taken: setup is inside the cleanup, and a FIFO that fails half way is undone. |
| — | Found in Chrome: the replay of a long run with `CLOCK_50` took 53 s. | The survey (§ 4.7). |

### Code, round 2 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | A survey that wrote no VCD, or listed no signal, gave an empty recording plan. | Taken: such a survey is ignored and the whole design is recorded. |
| 2 | The survey counted with the limits of a VALUES frame (5 000 signals), so a clock declared late was missed. | Taken: the survey has its own limits (a million signals). |
| 3 | Two sibling generates that declare the same name were mixed up; a generate head over two lines was missed. | Taken: the labels of the generates and blocks around the declaration (`nestingLabels`, over lines, not a labelled `if` in a process) must match the path. Tested. |
| 4 | A pipe error counted as a clean end. | Taken: `ended` resolves false on an error, and the pass fails. |

Measured with the user's design (unused `CLOCK_50`), 1 s of simulated time: 8.2 s with no
recording, 9.7 s recording what the plan keeps, 45.9 s recording every signal. Only the
last values are kept either way; the rest of the wait is GHDL simulating up to the error again.

### Code, round 3 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | A survey that crashed after writing some VCD was used. | Taken: a survey counts only when it exited at its stop time or on a report of its own. GHDL exits 0 at `--stop-time` (checked). |
| 2 | The survey skipped signals wider than 4 096 bits. | Taken: the survey's value limit is 1 Mi characters. |
| 3 | A generate head on the declaration's own line was missed. | Taken: the line is read up to the name. Tested. |

### Code, round 4 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | A value wider than 64 Ki characters, split across pipe chunks, was dropped by the line cap. | Taken: the line cap follows the reader's value limit. Tested with a 100 000-bit value in 4 KiB chunks. |
| 2 | A survey that printed a report and then crashed still counted. | Taken: the session's own crash check (`crashBeyondReport`) decides. |

### Code, round 5 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | A survey that exited with an error and no report still counted. | Taken: `exitedAsARun` needs exit 0, or a stopping report of its own. Tested. |
| 2 | A report followed by a Windows exception status (0xC0000005) still counted. | Taken: `crashOf` (any exit code of 128 or more, a signal, crash text) rules it out whatever the report. Tested. |

(Round 5's first run hung for 3 h: `codex exec` waited on an open stdin. Every round since is run with `< /dev/null`.)

### Code, round 6 (Codex)

| # | Finding | Decision |
|---|---|---|
| 1 | The final replay's values were kept when it crashed after the same report. | Taken: `judge` needs `exitedCleanly` too. Tested. |

### Code, round 7 (Codex)

NO FINDINGS. The review loop ends here.

### Follow-up, 2026-12-05 (a student's report, Claude's code review, Codex)

A board design that steps an `integer range 0 to 124` by 100 at each 500 Hz edge stopped at
3 ms, before any input, and the console said "The values before the error could not be read."

| # | Finding | Decision |
|---|---|---|
| 1 | The testbench writes the input log only when it applies an input, so a run that stops before its first one has no log, and `stoppedRunOf` gave up (the reported bug; found by all three). | Taken: `beginStimLog` creates it empty. Integration test (fails without the fix). |
| 2 | A survey that stopped on its own report extrapolated a few first values over a moment into rates: at an error at 1 ns every signal was left out as fast. | Taken: such a survey went as far as the replay will, so the whole design is recorded. Integration test. |
| 3 | Windows: a replay that exits before its pipe connection is accepted lost its VCD (`writerExited` closed the pipe). A 500 ms grace (round 2: narrows, does not close the race). | Taken: on Windows `writerExited` does nothing; the pipe ends with its connection or at `PIPE_DRAIN_MS`. |
| 4 | The tail of a VCD line too long to keep was read as a line of its own. | Taken: skipped up to its newline. Unit test. |
| 5 | Values that arrive after another project was opened came back. | Taken: dropped unless the run was started in the open project. |
| 6 | Stop or Reset kill the replay without a word: the page waited 90 s; a `VALUES-PENDING` could cross the STOP. | Taken: `withdraw()` sends `VALUES-NONE` when a replay was announced; the page ends its wait on stop/reset, `close()` clears its timer. Tests. |
| 7 | A port in a component declaration took the architecture's entity; then `end component` after the ports, and in a string. | Taken: `entityAround` stops at a component and passes over a whole one above; literals are ignored. Tests. |
| 8 | A cancelled replay still waited up to 5 s for its pipe, holding its slot and the next compile. | Taken: `cancel()` ends that wait. |
| 9 | The context comment said Stop clears the values. | Taken: corrected. Values stay while the code is edited, as § 5 intends. |
| — | Require the replay to stop at the same simulated time. | Not taken: with the same inputs at the same times the replay is deterministic and stops at the first failure, as the run did. Codex agreed. |
| — | Make a run whose log lost an append ineligible. | Not taken: a failed append to a file in the session folder is rare; noted. |
| — | `HDL_VALUES_TIMEOUT_MS` has no upper bound against the page's 90 s. | Not taken: an operator setting; the default leaves margin. |
| — | An error during initialization at 0 ns has no values. | GHDL writes nothing to the VCD before time 0 ends: there is nothing to read. |

Codex reviewed the fixes in three more rounds (items 3, 6, 7 and 8 came from them); the last said NO CHANGES NEEDED.

### Follow-up, 2026-12-06 (the macOS release build)

The v1.9.1 macOS workflow failed: every replay in `valuesAtError.test.ts` ended in
`VALUES-NONE` on both processors, while Linux and Windows passed. On macOS, kqueue never
reports that the last writer of a FIFO closed it, so the socket over the FIFO never ended,
the 5 s drain limit passed, and `judge` gave `failed`.

| # | Finding | Decision |
|---|---|---|
| 1 | A socket over a FIFO never ends on macOS. | Taken: the FIFO is polled with non-blocking reads (§ 4.3); a read of nothing is the end on every POSIX system. |
| 2 | Nothing tested the pipe outside the integration tests, which the macOS workflow runs only at a release. | Taken: `vcdPipe.test.ts` writes into the pipe from another process (a short VCD, megabytes of one, no writer, an early close); it runs in every workflow's unit tests. |
| 3 | Found while testing: `clearImmediate` given a `setTimeout` handle unlinks it from Node's queue of immediates, and the next pipe's first read never ran. | Taken: the two handles are kept apart. |
| 4 | Codex: a cleanup step that throws in the poll's timer ends the server, and `ended` never resolves. | Taken: each step is tried on its own; `ended` always resolves. |
| 5 | Codex: a 1 ms wait per FIFO's worth throttles a replay (measured on Linux: 52 MB/s, the 64 KiB FIFO a millisecond; macOS's FIFO may start at 16 KiB). | Taken: after data, an empty read is retried on the next turns of the event loop first. Measured on Linux: 556 MB/s in 4 KiB writes, 877 MB/s in 64 KiB writes. |
| 6 | Codex: the new tests wait for the writer with no limit, and leave the pipe open when an assertion fails. | Taken: the writer is killed after 10 s; each pipe is closed in a `finally`. |

Codex's second round on the fixes said NO CHANGES NEEDED.

## 12. Memory and CPU

- **A run that does not fail costs what it did:** the testbench writes one line to the input
  log per input it applies (a key press, a switch), nothing per clock or poll.
- **After a runtime error:** one GHDL process replays the run, for about as long as GHDL took
  to simulate it (measured: 9.7 s per simulated second with an unused `CLOCK_50`; 8.2 s with
  no recording at all), at most `HDL_VALUES_TIMEOUT_MS` (60 s) plus a 15 s survey, and at most
  `HDL_VALUES_MAX_CONCURRENT` (2) on the whole server. A new Run, Stop, Reset or closing the
  page kills it.
- **Memory in the server:** one value per signal, never a history: at most 5 000 signals and
  1 MiB of values for the replay, 16 MiB for the survey's counts. GHDL's own memory is that of
  the run. Nothing large touches the disk: the VCD goes through a pipe.
- **The page** keeps one `VALUES` frame (at most about 1 MiB of values) until the next run.
