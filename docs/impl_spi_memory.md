# SPI memory: implementation plan

**Status:** implemented, 1 January 2027, and tested with GHDL, Icarus Verilog and Chrome. Not tried with a real 23LC512 (§ 9, step 7).
**Student guide, with the panel's layout and texts:** [spi_memory.md](spi_memory.md).
**Built like:** [the RS232 terminal](impl_rs232_terminal.md), here "RS232". Where this plan says nothing, do as RS232 does.

Two aims decide every choice: **keep it simple** for a beginner, and **keep it real**, so that a
design that works here has a good chance with the chip.

## 1. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | One chip: the Microchip **23LC512**, 65,536 bytes, SPI mode 0. | It starts in sequential mode, so a command may read or write many bytes with no setup. The 23K256 starts in byte mode: the same first exercise would need its status register set first. |
| D2 | One size, with no setting. | A real chip has one. It removes the size menu, the shrink question and wrapped addresses. The HEX grid draws only the rows in view, so 64 KB costs nothing. |
| D3 | Only READ (`03`) and WRITE (`02`). Any other command is ignored until CS_N goes high, and the panel names it. | Enough for the exercise. Ignoring it silently would leave a beginner stuck. |
| D4 | The memory lives in the generated testbench, in GHDL and Icarus. | As RS232 D2: no browser or server is fast enough to answer a read. |
| D5 | The panel shows the last command and one hint. | The counterpart of RS232's framing errors. Without it, a wrong design looks dead. |
| D6 | Three timing checks from the data sheet give hints. They never stop the run or change the data. | Both simulators accept MOSI changing on SCK's rising edge, and any clock speed (§ 10). A chip does not. |
| D7 | Bytes are edited only while stopped. | Simple, and a real chip cannot be edited by hand either. |
| D8 | The bytes and the pin names are saved with the project. *Show the SPI memory* is a browser setting, off by default. | As RS232 D7 and D8. Typed bytes must not be lost. |
| D9 | The bytes shown stay from run to run. | The chip keeps its power while the FPGA is reprogrammed. |
| D10 | The grid is the HEX editor's. | It has the editing, keys, paste, undo and scrolling already. RS232's table only shows received data. |
| D11 | All four pins, or no memory. | A missing pin never stops a run: the switch may be on while the student works on something else. |
| D12 | A testbench whose only ports are the four SPI pins gets the memory too. | The memory is then the same chip in a testbench as on the board: no model in the student's files, and the result is seen in the panel. Any other testbench runs as it always did. |

## 2. How it fits together

```text
 Browser                          Server (Session)              Simulator (generated testbench)
 Start: SPI {pins, bytes} ─────▶  spi-seed-N.txt ────────────▶  loads the bytes
        RUN …                     finds the four pins           SPI memory ⇄ the student's design
 ◀── SPI-PINS, READY
 ◀── SPI-DATA 0002=21 ──────────  every 20 ms: read the log ◀─  spi-log-N.txt    changed bytes
 ◀── SPI-STATE … ───────────────  … and the state ◀───────────  spi-state-N.txt  last command, hints
```

`N` is the run number that RS232 uses.

| File | Written by | Content |
|---|---|---|
| `spi-seed-N.txt` | server, before the simulator starts | `<address> <value>`, decimal, for each byte that is not 0. May be empty. |
| `spi-log-N.txt` | testbench, appended | `<address> <value>`, decimal, for each byte that changed; a `.` ends each group |
| `spi-state-N.txt` | testbench, overwritten | One line of 13 numbers (§ 5.2) |

The names must not end in `.hex`: each run removes the last run's `.hex` files (`engines/memoryFiles.ts`).

## 3. The panel

The layout and the texts are in the [student guide](spi_memory.md#the-panel).

- **Panel:** id `spi` in `BOARD_PANELS`, both orders and `PANEL_CLASSES` (`boardArrangement.ts`); accent
  `pb-accent-spi` in both themes. It drags and collapses like the others.
- **Setting:** *Settings › Board & I/O › SPI memory › Show the SPI memory*. `settings.json` key `spiMemory`, default `false`.
- **Grid:** `HexGrid` with `useHexEditor`. Three things it did not have, which leave the HEX editor as it is:
  - `lookingOnly(editing, reason)`, during a run: selecting, moving and copying work; typing, pasting, clearing and undo do not. A key that would
    write says *Press Stop to edit*.
  - `marked`: the addresses the design has changed since Start.
  - `addressDigits`: 4 here, since the chip takes a 16-bit address.
- **Address line:** the address field and `describeByte` from `HexStatusBar`, without the size.
- **Clear memory** asks nothing: undo brings the bytes back. Disabled while running.
- **Signals dialog:** as `UartPinsDialog`, with four fields and the port lines to copy.

**Connection.** As RS232's status row:

| State | Words |
|---|---|
| Stopped | *Not running* |
| All pins found | *Connected* |
| One or more missing | *Not connected: `SPI_MISO` is not in your design* (names each) |
| A testbench without the four SPI ports runs | *Not connected: a testbench is running* |
| Started with the panel off | *Stop and Start to connect* |
| Server before protocol 12 | *This server has no SPI memory yet* |

**Last** and the **hint** come from `SPI-STATE`, by pure functions in `spiTexts.ts`; the first row that fits applies:

| State | Last | Hint |
|---|---|---|
| CS_N not high yet | — | *SPI_CS_N has not been high yet* |
| High, no command yet | *Ready. No command yet* | |
| A command has begun, 0 clocks | *CS_N went low, but SCK did not move* | |
| 8 clocks or more, command not `02` or `03` | *Unknown command 06* | What the first byte must be |
| Fewer than 24 clocks | *CS_N went high after n clocks. A command needs 24* | |
| A whole command | *READ at 0000, 2 bytes* | |
| … with bits left over | *READ at 0000, 1 byte and 7 bits* | |

The model stops counting after an unknown command, so that row must come first. The byte count stops at 65,536: show *65,536 bytes or more*.
A command that is still going on is shown in the same way, with *so far* in place of *CS_N went high*.
Only one hint shows, the first that applies: too many writes (§ 7), since bytes are lost, then not 0 or 1, SCK high when
idle, MOSI on the rising edge, too fast. These five stay until the next Start.

**State in the page.** One hook, `useSpiMemory`, owned by `Workbench.tsx`, so that hiding or collapsing
the panel keeps the bytes. During a run it keeps a `Uint8Array` and draws at most every 100 ms. When the run ends
the bytes go to the project, once, and only if it is still the project the run was started from (`runProjectGenerationRef`, as the waveform does). That may make the project unsaved, which is right: its bytes changed. A project that is left
during a run gets the bytes written so far first (`saveRunSoFar`), so the question about unsaved changes knows of them.

**In the project file:** `displaySettings.spiMemory`, optional, read field by field like `uart`. Rows of 16 bytes;
rows of only zeros are left out, so an unused memory saves nothing.

```json
"spiMemory": { "cs": "SPI_CS_N", "sck": "SPI_SCK", "mosi": "SPI_MOSI", "miso": "SPI_MISO", "bytes": { "0000": "48 69 21" } }
```

## 4. Protocol 12

The version number goes from 11 to 12. An older server is never sent `SPI`.

| Verb | Direction | Content |
|---|---|---|
| `SPI` | page → server, before each `RUN`, beside `UART` | JSON: `enabled`, the four names, `bytes` as hex digits with the zeros at the end left out. Off: `enabled` false, the names optional. |
| `SPI-PINS <run> <cs> <sck> <mosi> <miso>` | server → page, just before `READY` | `on`, `absent` or `unused` for each, as `UART-PINS` |
| `SPI-DATA <address>=<value> …` | server → page | Changed bytes in hex, `0002=21`, at most 4096 to a frame |
| `SPI-STATE <12 numbers>` | server → page, when changed | The state line without its last number |

- `SPI` is sticky, like `UART`. An invalid one refuses the next `RUN` with the reason. `bytes` is at most 131,072 digits; one frame
  may hold 8 MiB, so nothing is split.
- `SPI-PINS` is the run boundary, as `UART-PINS` is. No other frame needs a run number.
- A server that gets `RESET` starts again with the bytes the run began with. The page never sends `RESET`.

## 5. The simulator models

Complete and runnable, with a test bench each:
[spi_memory_tb.vhd](impl_files_for_spi_memory/spi_memory_tb.vhd) (VHDL-2008) and
[spi_memory_tb.v](impl_files_for_spi_memory/spi_memory_tb.v) (Verilog-2001). Copy the part marked `MODEL` into
`engines/vhdlSpiText.ts` and `verilog/spiText.ts`. Each part is `''` without a memory, so every other testbench stays as it is.

File names arrive as generics or plusargs (`spi_seed_file`, `spi_log_file`, `spi_state_file`, `spi_max_writes`), as in RS232.

**Around a testbench** (D12). `spiBenchText` in the same two files writes a unit, `hdl_spi_tb`, with the memory and the student's testbench, under its own name. Ports make this
ordinary HDL in both languages: no name is looked up inside the testbench, and VHDL refuses a second driver of MISO. The testbench makes its own clock and ends by itself, so this is a batch run. It may
end right after a command, so the files are also written each time CS_N goes high (`spi_flush_commands`); a board run writes them every 100 µs.
The page takes the unit out of the waveform (`spiBench.ts`), so the testbench is its top as always, and out of the names in error messages and stopped values. A top of that name is therefore refused, with the advice to rename it.

### 5.1 What the memory does

| Event | Action |
|---|---|
| CS_N falls, after it has been high | A new command begins |
| SCK rises, clocks 1–8 | The command, from MOSI |
| SCK rises, clocks 9–24 | The address |
| WRITE, each 8th rise after that | Store the byte; next address |
| READ, each fall from the one after clock 24 | Put the next bit on MISO, bit 7 first |
| CS_N rises | MISO to `Z`. A byte that is not complete is not stored. |

- The address goes from `FFFF` to `0000`.
- MISO changes at once when SCK falls. The chip takes up to 25 ns; the design reads on the rise, so this matters only near 20 MHz. The examples run at 1 MHz.
- A CS, SCK or needed MOSI that is not 0 or 1 ends the command: the rest is ignored until CS_N has been high.
- MOSI is not looked at while the chip sends data, as on the chip.
- The model counts every SCK edge, also one of zero width from a gated clock. Such an edge is flagged as too fast, and the extra
  bit shows in *Last*.

### 5.2 What it reports

Every 100 µs of simulated time, and only if something happened: the changed bytes to the log, then the state.
A byte written many times in between gives one line, and a byte written with the value it had gives none.
A line with `.` ends each group. The server uses only whole groups: half a group could show a mix that the memory never held.
The first state is written at once, so the panel can say that CS_N has not been high.

State line, in order: CS_N (0 not high yet, 1 high, 2 a command has begun) · selected · command · address · clocks up to 24 · whole data bytes · bits left
over · **too fast** · **MOSI unstable** · **SCK high when idle** · **not 0 or 1** · **too many writes** · changes not in the log yet.

| Check | Limit, from the data sheet (I-Temp) |
|---|---|
| Too fast | SCK high ≥ 25 ns, SCK low ≥ 25 ns, CS_N low to first SCK edge ≥ 25 ns |
| MOSI unstable | No change from 10 ns before to 10 ns after a rise that reads it |
| SCK high when idle | SCK low when CS_N falls |

Not checked: CS_N hold (50 ns) and high time (25 ns), rise and fall times, output delay. The guide says so.

- **A file that does not open** is tried again at the next report, and the changes wait. None are lost.
- **The starting bytes cannot be read:** the run stops and says *Press Start again*. Starting with the wrong bytes would be worse.
- **The last 100 µs** before Stop or `$finish` may be missing. The bytes shown are still right for a moment just before.

## 6. Server

| Part | Change |
|---|---|
| `spi/spiFrame.ts` | Reads the `SPI` body, as `uartFrame.ts`. The names may reach generated HDL: same rules. |
| `spi/spiRun.ts` | One run: writes the seed, reads the log and the state at each poll, the last read, the file paths |
| `spi/spiState.ts` | Checks the state line: 13 numbers, each in its range |
| `engines/devicePins.ts` | Finding a port by name, and its direction, width and type: taken out of `uartPins.ts`, used by both |
| `engines/spiPins.ts` | The four roles and their words; `resolveSpiBench`: which testbench gets the memory (D12) |
| `runFiles.ts` | `readFrom` and `LogLines`, taken out of `uart/`; `LogLines` is given its line parser |
| `engines/sourceNames.ts` | Reserves the `spi-…-N.txt` names and `hdl_spi_tb.vhdl`; `verilog/fileNames.ts` reserves `hdl_spi_tb.v` |
| `session.ts` | Begin, poll, finish and retire, beside the UART's. No SPI logic of its own. |

**Pins.** Names are matched as in RS232. CS, SCK and MOSI must be 1-bit outputs, MISO a 1-bit input. A wrong direction, width or type
refuses the run at the declaration, with the line to write instead. With a pin missing there is no model, and the others are
ordinary extra ports, as today. Connected pins are left out of `planExtraPorts`; otherwise MISO would be held at 0.
A name that the board or the RS232 terminal uses is refused in the dialog and by the server.

**End of a run.** As RS232: read the files, then kill the simulator, then `DONE`. The last whole group is the memory at one moment, so there
is no need to wait for the simulator to exit. A group cut short by Stop is dropped without a message. If more of the log is left, or the last number of the state is not 0, one console
line says *The SPI memory could not show every byte the design wrote.* A testbench may have ended before the first poll, so this last read has room for a write of the whole memory.

**Values at an error** ([impl_values_at_error.md](impl_values_at_error.md)). The replay runs the design again, so it needs the same
memory. It gets the run's own seed file, which stays until the next Start, and its own log and state files
(`values-<id>-spi-….txt`, removed with its others).

No general layer for devices is built. Two users share the three pieces above, and no more.

## 7. Limits

| Limit | Value | When reached |
|---|---|---|
| Lines in the log, per run | 1,000,000, and the group that passes it (at most 12 MB) | The design and its memory go on. The panel stops following and says *Too many writes to show. The next Start begins with the bytes shown.* Later writes are lost to the panel and the project. |
| Log read per poll / at the end | 64 KiB / 1 MiB | The rest comes at the next poll / is told of |
| `SPI` body | 132,000 characters | Refused |

A design that writes new values without pause at 20 MHz reaches the first limit after 0.4 s of simulated time; by the
measurements in § 10, after about half a minute in GHDL and nearly three minutes in Icarus, and later with a real design around it.

## 8. The example

*SPI Memory*, for every board with examples, in VHDL and Verilog, with that board's own port names:

- `spiMemory`: KEY0 reads the byte at the address, or with SW8 on writes SW7..SW0 there. The LEDs show the byte read or written, and the address goes to the next one. KEY1 goes back
  to 00 (btnC and btnU on the Basys 3, BTNC and BTNU on the Nexys A7). One file with one clocked process and no other component: a novice can read all of it.
  READ and WRITE are the same 32 bits with another command, so only the start and the end differ. SCK is 1 MHz, so every limit of the chip holds without pauses in the code.
  One press is one command, and the panel's *Last* line names its address, which the LEDs have no room for.
  The switches and the buttons are read at each half period of SCK, 0.5 µs, which also brings them in step with the clock. The buttons are looked at only
  between two commands: KEY0 must be seen released there before it counts again, so a second press within the 32 µs of one is lost.
  The LED panel makes the hex digits, so the design has no segment table and no digits to light in turn. Opening the example sets the switches and the LEDs to
  *Group by 8* and *Hex* (`withBytesInHex`), and the console says so.
- `spi_data.hex`: 256 bytes, one for each address. 00 to 07 at the addresses 00 to 07, so that a novice first sees the
  address come back; then `HELLO`, and 00.

Opening it turns the panel on, offers the default pin names, as `usesTerminal` does for RS232, and fills an **empty** memory from
`spi_data.hex`. A memory with bytes is the student's: it is kept, and the console has a link that fills it. The example must give no hint in the panel.

**Filling from a memory file** (`useSpiFill`). The HEX editor's **Fill SPI memory** copies the file's bytes to address 0 and on, and sets the rest to 00.

- It is a copy made when asked for, as a programmer writes a chip. A memory loaded from the file at every Start would throw away
  the bytes typed in the panel and those the design wrote.
- The trap is a changed file and an unchanged memory. The page remembers the file that last filled the memory, until it is reloaded: the HEX editor says when
  the file has changed since, and so does the console at Start.
- An example opened during a run fills the memory after the run has ended, so that bytes its design wrote are not lost.
- It is one undo step of the panel, turns the panel on, and waits for Stop.

*SPI Memory Testbench* (`spiMemory_tb`) shows the signals of the same design. The memory is the panel's (D12), filled from `spi_hello.hex`: HELLO.

- The file has the design, a clock and one process that presses the buttons, and no memory: KEY0 reads five letters, and KEY0 with SW8 on writes a !
  Its only ports are the four SPI pins, the wires to the chip.
- It checks nothing. The waveform shows the letters and the signals, and the panel shows HELLO! with the ! marked.
- A testbench needs the bytes it was written for, so opening it fills the memory also when it has other bytes. Ctrl+Z in the panel brings those back until a run changes the memory, and the console says so.
- A testbench beside its design hides the board. A Start of this one shows it again, since the result is there.
- Opening the example saves a waveform view with the project (`waveViewFor`), unless it has one: `data` as ASCII, and the SPI signals.

`spiMemoryLeds` and its `SpiMaster` are no example. They are fixtures of the integration tests.

## 9. Order of work and tests

1. **Pins and testbench text,** both languages. The testbenches without SPI are byte for byte as before. All four pins; each one missing;
   each wrong direction; clash with the board and with RS232.
2. **Session and protocol.** Fake engine: seed, half lines, half groups, another project opened during a run, the limit, a file that will not open, Stop, `$finish`, a second run with the
   edited bytes, two sessions at once, an older page and an older server.
3. **The examples,** on every board; and integration tests in GHDL and Icarus with the fixture `spiMemoryLeds`: write, read back, 64 KB, RS232 and SPI together, values at an error.
4. **What `HexGrid` lacked** (§ 3). The HEX editor's own tests pass unchanged.
5. **The panel,** setting and project file. One test for each text in the guide's table.
6. **In Chrome:** the guide's *Try it*, step by step, in both themes and on a narrow board; collapse and hide during a run.
7. **On a real 23LC512:** the example, unchanged. Until this is done, do not claim that it has been tried on hardware.
8. `SETTINGS.md`, `changelog.txt`, and this page's status.

New folders go into `NEW_CODE` in `eslint.config.js`.

## 10. Measured

GHDL (`--std=08`, mcode) and the bundled Icarus, Windows 11, the models of § 5 in their test benches.

- **Same behaviour:** 18 commands give the same bytes, state lines and log in both simulators: one and many bytes, wrap at `FFFF`, 7 of 8 bits,
  one byte and 3 bits, an unknown command, 5 and 0 clocks, each of the four hints, SCK unknown at the start, and a good command after a bad one.
- **Verilog:** compiles without warnings with `-Wall` under `-g2001`, `-g2005`, `-g2009` and `-g2012`.
- **200,000 bytes written without pause at 20 MHz:** 6 s in GHDL, 32 s in Icarus, the limit set to 150,000. Both logs are identical, and the last value of every address is right.
- **All 65,536 starting bytes:** together with the first 17 commands, 0.7 s in GHDL and 0.9 s in Icarus.
- **MOSI changed on SCK's rising edge:** both simulators read the new value every time. Hence D6.
- **A gated clock** (`clk and en`) gave one extra SCK pulse of zero width in GHDL.

Not measured: a real chip.

## 11. Not in this version

Other SPI modes, the mode register, dual and quad mode, HOLD, flash and EEPROM, a second chip, editing during a run, and
saving the panel's bytes as a `.hex` file.

## 12. Review log

- **Round 1** (Claude and Codex, 1 January 2027), on the first draft. Changed: the 23LC512 for the 23K256; one size; the last command and the
  hints; the HEX editor's grid; RS232's connection states, protocol and project settings; a limit that does not stop the run; grouped writes;
  a seed that holds only bytes that are not 0; the replay at an error; an example first in the guide.
  Not taken from Codex: waiting for the simulator to exit at Stop (§ 6), and the 23K256's status register (D1).
- **Round 2** (Codex, 1 January 2027), on the rewrite and the models. All eight findings taken: groups in the log end with `.`; the bytes of a run
  never reach another project; the guide says what the write limit loses; an unknown command is named before a short one; an unknown SCK
  when CS_N falls is reported; the first state is always written; the guide says when MOSI starts and CS_N ends; a byte count that stops at 65,536.
- **Round 3** (Codex, 1 January 2027), on the code. Taken: a seed that was only partly written is removed, so the run stops; the Verilog model
  ends with an error when it cannot read its bytes; *Last* waits until the bytes of its command are shown; closing a project keeps unsaved bytes;
  Start ends a half-typed byte; undo ends when a run has changed the bytes; lost writes are told of before other hints; an older
  desktop workspace has nothing to save after the upgrade; the example's master has a register for each direction, so MOSI is never `Z`; an edit
  is no longer written as text and read back; one `useModal` for both dialogs; clearer tests.
  Not taken: a CS_N edge in the first nanosecond, which Verilog does not see. A clocked design has its first edge at 10 ns.
- **Round 4** (Codex, 1 January 2027), on the fixes. All four taken: *Last* also waits for bytes the testbench could not write yet, and always comes
  with the last read; a late change of MOSI is reported also when nothing follows it; undoing an edit of a saved project leaves nothing to save.
- **Round 5** (Codex, 1 January 2027), on those fixes. One finding, taken: the project file always writes `spiMemory` last, so clearing the memory and undoing it leaves
  nothing to save.
- **Design talk** (Codex, 1 January 2027), before the simpler example. Agreed: one design that reads the address on the switches, and a copy made when asked for.
  From Codex: a register for each direction, no automatic fill of a memory with bytes, and a note when the file has changed.
- **Round 6** (Codex, 1 January 2027), on the simpler example and *Fill SPI memory*. Taken: an example opened during a run waits for the run's bytes; a console link of
  an earlier project does nothing; two registers for the switches; no note for an empty file; the panel is turned on, and announced, once; clearer
  guides; the tests of each language run without the other's simulator.
  Not taken: following undo in the panel back to the file that filled it before. The note says that the changes are not in the memory, which is still true.
- **Round 7** (Codex, 1 January 2027), on those fixes. All three taken: the link for the pin names also keeps to its project; a fill that waited reads the file
  as it is then; the guide says *other* bytes.
- **Round 8** (Codex, 1 January 2027), after the example moved from the 7-segment display to the LEDs, on Rune's advice. No error in the designs. Taken: opening the example
  shows LEDs that were hidden; the guide names the eight LEDs; a test of the new flag. Not taken: receiving only during the last eight bits. It adds a condition, and the bits before are shifted out anyway.
- **Round 9** (Codex, 1 January 2027), after Rune's request for hex switches, the values 00 to 07 and HELLO, and *SPI Memory Testbench*. Four small findings, all taken:
  the chip model answers only READ at the addresses 0000 to 00FF, its MISO starts undriven in Verilog, and the guide says when the text is `JELLO`.
- **Round 10** (Codex, 1 January 2027), after the testbench got `spi_hello.hex` with HELLO from address 0 and letters as ASCII in the waveform.
  One finding, taken: the guide says why the two Ls are one in the waveform.
- **Round 11** (Rune, 1 January 2027): the testbench is made as *UART Rx Testbench*. `SpiMemoryModel`, a file of its own in rounds 9 and 10, is gone.
  Codex then had two findings, both taken: the whole command is checked, with its address, and Verilog sets the switches with `<=`.
- **Round 12** (Claude and Codex, 1 January 2027), on all of it, with the clean-code rules. Taken: VHDL checks the MOSI hold time before CS_N, as Verilog
  does; the testbench ends and says so when the design never reads; a replay's file names are refused as source names; whether a run has the memory is decided in one
  place; undoing an edit keeps pin names as the project file has them; the example keeps what was chosen for a larger board; a new hint is not hidden
  behind a message; an empty memory cannot be cleared; the guide says that SIO2 must not be left open, and which chip has the panel's limits; a test of RESET.
  Not taken: more care with a seed that can be neither written nor removed, or that is damaged after it was written. Each needs two faults in a file the server has just made;
  limits on `SPI-STATE`'s numbers in the page, which the server has checked; zeros in the Verilog testbench for a text file of fewer than five lines, which
  Icarus warns about; tests of the hooks, as the page's tests have no DOM. Those are tried in Chrome.
- **Round 13** (Codex, 1 January 2027), on those fixes and all of it once more. Taken: a test that runs both models by their own test benches (`spiModel.test.ts`), with the
  write limit too; files that an earlier testbench left under a run's names go first; names changed during a run are said to count from the next Start, as for RS232; the project
  file warns about `null` and about an address in small letters; the guide says which limits are not checked; one list of the four pins, one test for an empty memory, one way to expect a command.
  Not taken: MOSI after CS_N has gone high, which is already too early by the chip's CS_N hold time; a short first pulse when SCK idles high, which has a hint of its own; a count of 32 clocks
  in the example's testbench, which would make it longer, and the clocks too many do no harm to the byte read.
- **After round 13** (Rune, 1 January 2027): the example writes too, with SW8 on. The LEDs always show the byte, KEY0 steps the address and KEY1 resets it, so reading
  and writing are alike and the design needs no test for a changed address. One file, `spiMemory`, in place of `spiMemoryRead`.
- **Round 14** (Codex, 1 January 2027), on the new example and its testbench, and all of it once more. Taken: the testbench leaves MISO undriven during a WRITE and between commands; a comment
  that said that the example only reads. Not taken: two presses of KEY0, or a press of KEY1, within the 32 µs of one command. No hand is that fast, and a memory of presses would make the design harder to read; `keyUartTx` ignores them too.
- **Round 15** (Codex, 1 January 2027), on those fixes and all of it. Nothing more on the example or its testbench. Both findings taken: a project left during a run gets the bytes written so far
  before the question about unsaved changes, and before Close project; the guide gives the 23LC512-E's 32 ns beside the 23LC512-I's 25 ns.
- **Round 16** (Codex, 1 January 2027), on a testbench that had the memory in its own file. All three findings taken: Save project, Save to GitHub and the .zip take along what a run has written so far; the
  project has those bytes before anything else reads it (`flushSync`, no longer a wait for the next frame); § 8 says when a press counts.
- **Design talk** (Rune and Codex, 1 January 2027): the testbench is only to show the waveform, the memory is not to be in its file, and the ! is to be seen in the panel. So the panel's memory is connected
  to the testbench (D12). Codex advised the four ports, before driving the testbench's own signals from outside. Not taken: a comment that marks such a testbench, as its ports say it;
  keeping other bytes in the memory with a link to fill it, as the testbench would then read something else than HELLO.
- **Round 17** (Codex, 1 January 2027), on that and all of it. All five findings taken: what a testbench writes comes to the page while it runs; a testbench with four ports of which only some have the
  pins' names is left alone; an entity called `spi_memory` no longer clashes with a label of the model; a test reads the letters and the four wires in the waveform; Ctrl+Z is promised only until a run changes the memory.
- **Round 18** (Codex, 1 January 2027), on those fixes and all of it. Nothing more on the example or the polling. Both findings were about a student who uses the name of the unit around a testbench, `hdl_spi_tb`:
  the name is now refused, as a file's in VHDL too and as the top's, so a waveform with that top is always HDLBoard's own.
- **After round 18** (Rune, 1 January 2027): the testbench ends when the ! is written. The panel shows HELLO!, so the design need not read it again.
- **Round 19** (Codex, 1 January 2027), on the shorter testbench and all of it. Both findings taken: ports written `signal SPI_SCK : out std_logic` are read right, so such a testbench gets the memory too; the
  example's test asks that the write is the last command, as it says.
- **Round 20** (Codex, 1 January 2027), on those fixes and all of it. No findings.
