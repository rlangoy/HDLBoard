# RS232 terminal — implementation plan

> Licensed under the [GNU General Public License v2.0](../LICENSE).

**Status:** implemented on branch `impl_rs232`, 28 November 2026. The plan was reviewed in
five rounds before any code was written; the code had review rounds of its own (§ 15).
**Scope:** one optional Board I/O panel, *RS232 Serial*, that talks to a board design over
two pins while it runs under GHDL or Icarus Verilog. Hidden until switched on in Settings.

---

## 1. What the student gets

A student who writes a UART for the board can test it without a testbench and without a
USB-serial adapter:

1. *Settings › Board & I/O › RS232 terminal › Show the RS232 terminal* — on.
2. The Board pane gains an **RS232 Serial** panel. Its pins default to `UART_RXD` (an
   input of the design: what the terminal sends arrives here) and `UART_TXD` (an output of
   the design: what the design sends here appears in the terminal). The student can rename
   both in the panel's `•••` menu, *Rx/Tx signals…*, to match their own entity
   (`RsRx`/`RsTx`, `rx`/`tx`, …).
3. **Start.** Text typed in the panel is sent to `UART_RXD` as serial frames, bit by bit, in
   simulated time. Every frame the design puts on `UART_TXD` is decoded and shown — as
   text (ASCII), as hex, or as both.

The serial line is fixed: **115200 baud, 8 data bits, no parity, 1 stop bit (8N1)**, idle
high, least significant bit first. At 50 MHz that is 434 clock cycles per bit; at 100 MHz,
868.

What it models is the **logic-level UART** signal a design sees on an FPGA pin — what an
RS232 level shifter or a USB-serial bridge on a real board delivers. RS232 voltage levels
and inverted polarity are not modelled; the panel is named after RS232 because that is what
the course calls a serial port.

The RS232 examples HDLBoard ships (`keyUartTx` with `UART_Tx`, every board, VHDL and
Verilog) are made to work with it out of the box (§ 12).

---

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | One fixed line: 115200 8N1. No baud setting. | The requirement; 115200 chosen by the author over the examples' former 9600 (§ 13). A board design runs far slower than real time once it declares the board clock: a character takes 86.8 µs of simulated time at 115200 but 1.04 ms at 9600 — measured with the shipped example, about 14 ms against 160 ms of real time per character under Icarus (§ 13). |
| D2 | The serial models run **inside the simulation**, in the generated testbench, for both GHDL and Icarus. The browser exchanges whole bytes, never bit edges. | Bit timing must be exact in simulated time, whatever the CPU, the network or the browser do. |
| D3 | The models use the **same kind of file exchange** as the board's switches and LEDs: files in the session directory that one side writes and the other reads. No new IPC, no VPI. | Proven on Windows, Linux, macOS and Docker for `input.txt`/`output.txt` (docs/ghdl_implementation_plan.md § 5.11–§ 5.15). Measured for this use in § 13. |
| D4 | Three files per run, each written by one side only: a **queue** of bytes to send (backend → testbench), an **acknowledgement** of how far sending has got (testbench → backend, one number, overwritten) and an **append-only log** of received frames (testbench → backend). Every name carries the run number. | A snapshot file would lose received bytes between two backend polls; a log keeps them. Acknowledgements are cumulative, so one overwritten number is enough and never grows. A run number in every name means a just-killed simulator can neither read the next run's queue nor write into its files. |
| D5 | Everything is **bounded**: bytes per send, events logged per run, bytes read per poll, a log line's length, bytes kept in the panel. Each bound is reported when reached, never passed silently. | It runs on shared servers (docs/HOSTING.md). |
| D6 | The terminal leaves **one idle bit after each character it sends** (as if it sent two stop bits). | Any 8N1 receiver accepts it. Without it the textbook first echo design — receiver straight into transmitter, no FIFO — loses every second character of a string (measured, § 13). |
| D7 | Off by default, per browser, like *Offer bouncy pushbuttons* (`useStoredSetting`, `settings.json` key `rs232Terminal`). Off: no panel; the backend generates no model and creates no UART file. | The requirement; and every existing board run stays exactly as it is (golden testbenches unchanged). |
| D8 | The pin names, the receive view and the send options are saved **with the project** (`displaySettings.uart`), like the LED readout format. | They belong to the design: a project written for `RsRx`/`RsTx` keeps them. |
| D9 | Rx and Tx are always the **design's**: Rx its receive input, Tx its transmit output. The panel names the ports themselves — *Send to `UART_RXD`*, *from `UART_TXD`* — and where it says Rx/Tx (the mapping, § 4.6) it says the direction beside it. | "RX" is ambiguous — the terminal's RX is the design's TX. Fixing the point of view, and naming the student's own port, removes the question. |
| D10 | Protocol 9: new verbs `UART`, `UART-SEND` (client → server) and `UART-PINS`, `UART-SENT`, `UART-REFUSED`, `UART-RECV` (server → client), sent only to a backend that answers `WELCOME 9` or later. | Additive, like every earlier version (docs/ghdl_implementation_plan.md § 6.6). |
| D11 | **One send at a time.** Send is disabled while the last send's bytes are still going out; the server refuses a second one (`UART-REFUSED <id> busy`). | A send takes milliseconds at 115200 (§ 13), so nobody waits for long, and both sides then track one send instead of a queue of them: its progress line is the panel's whole send status. |

---

## 3. How it fits together

```
 Browser                          Backend (Session)                  Simulator (generated testbench)
 ───────                          ─────────────────                  ───────────────────────────────
 Start: UART {enabled,rx,tx} ──▶ sticky terminal settings ───────▶  uart_to_design   (rx pin found)
        RUN …                     the engine resolves the pins         drives UART_RXD from uart-in-N.txt
 ◀──── UART-PINS 3 on on ───────  (just before READY; 3: the run)    uart_from_design (tx pin found)
 ◀──── READY                                                           decodes UART_TXD into uart-rx-N.txt

 Send "Hi" ─ UART-SEND 3 1 4869 ▶ queue: 1 'H', 2 'i' ────────────▶  uart-in-N.txt   "1 72\n2 105\n"
                                                                       … frames on UART_RXD …
 ◀──── UART-SENT 1 2 ───────────  every 20 ms: read the ack ◀──────  uart-ack-N.txt  "2\n"
                                                                       … the design echoes …
 ◀──── UART-RECV 48 69 ─────────  every 20 ms: read the log ◀──────  uart-rx-N.txt   "R 72\nR 105\n"
```

`N` is the run number `UART-PINS` names: the session counts its starts (board, batch,
`RESET`), so a number is never used twice in a session.

| File | Written by | Content | How |
|---|---|---|---|
| `uart-in-N.txt` | backend | The bytes of the current send not yet acknowledged, in order: `<seq> <value>` per line, decimal. `seq` counts the run's bytes from 1 (at most 2 147 483 647, both simulators' integer). | Rewritten whole, at once on a send and after an acknowledgement: written to `uart-in-N.txt.tmp`, then **one** rename attempt; a rename that fails is tried again once per output poll until one succeeds — never the synchronous sleep-and-retry of `renameOverOpenFile`. Absent until the first send: the testbench reads a missing queue as empty. |
| `uart-ack-N.txt` | testbench | The `seq` of the last byte whose stop bit is over: one line, `<seq>`. | Overwritten (`write_mode` / `"w"`) right after each byte's stop bit; a write that fails is tried again on the model's next pass. |
| `uart-rx-N.txt` | testbench | One line per received event (below). | Appended (`append_mode` / `"a"`), opened and closed per event, so every line is on disk once written. |

Receive log lines:

| Line | Meaning |
|---|---|
| `R <value>` | A frame was received: start bit, 8 data bits, stop bit high. `value` 0–255. |
| `F <value>` | A frame whose stop bit was low (framing error). `value`: the data bits as sampled. |
| `U` | A frame with a data or stop bit that was not `0`/`1` (`U`, `X`, `Z`, `W`, `-`). |
| `I` | The design's TX line was high for the first time this run (once per run). |
| `L <count>` | `count` events (frames or `I`/`O` lines) could not be written — the file would not open in 20 attempts; written before the next event that can. |
| `O` | The receive limit was reached (§ 8): nothing more is logged this run. |

A received frame is complete — and logged — at the centre of its stop bit; a sent byte is
acknowledged at the end of its stop bit. The two directions are independent.

The backend reads only complete lines; a line may end in `\n` or `\r\n` (GHDL and Icarus on
Windows both write text-mode CRLF — measured, § 13). Each line must match
`^(?:[RF] (?:25[0-5]|2[0-4]\d|1?\d?\d)|L [1-9]\d{0,9}|[UIO])$`; any other line is dropped and
counted, and the count goes to the server log once per run. An unfinished line longer than
64 bytes is dropped up to and including its next `\n`, so its tail cannot pass for an event.
The acknowledgement is read whole each poll (at most 32 bytes, from the start); it must be one
complete record, `^[1-9]\d{0,9}\r?\n$`, greater than the last acknowledgement and at most the
newest queued `seq`. Anything else — an empty file, digits without their newline (a write
caught half-way) — is ignored until the next read.

The student's own `report`/`$display` output never reaches these files: it stays on standard
output and the console, under its own line budget, unchanged. (A design that writes into the
files on purpose only confuses its own terminal; every value is checked before it is used.)

---

## 4. The panel

### 4.1 Where it lives

- A fifth Board panel, id `uart`: `BOARD_PANELS` gains `'uart'`, appended last to both
  layouts' own orders (`boardArrangement.ts`), so an existing saved `panelOrder` gets it at
  the end (`completeOrder`) and an older HDLBoard drops the unknown name (`parsePanelOrder`).
  Its root class `pb-uart` is added to `PANEL_CLASSES` (expanded and collapsed), so it drags,
  drops and collapses like the others (`CollapsedPanelButton`, kind `uart`).
- Rendered only while the setting is on. The board-settings preview (`BoardDraftIo`) never
  shows it: it is not part of a board.
- One board cell, not both columns, so arranging works as for any panel. Wide enough for
  a full *Both* row without sideways scrolling (`min-width: calc(var(--pb-unit) * 16.5)`, stretched to its column). The
  received text uses `--pb-font-mono` at `calc(var(--pb-unit) * 0.5)` and scales with the
  board like every panel (Design_Description.md § 4.7.1).
- New accent `pb-accent-uart` (header, border, title), in both theme profiles
  (Design_Description.md § 5.1).

### 4.2 Layout

The layout is the project owner's proposal (28 November 2026), a tall card in one board cell:

```
┌ ⠿ RS232 Serial ────────────────────────────── ••• ┐
│ ◉ Connected  │  115200 baud · 8N1                  │
│ [   ASCII    │     HEX     │    Both    ]          │
│ ┌──────────────────────────────────────────────┐   │
│ │ T Receive                  from UART_TXD      │   │
│ │ Addr   │ Hex bytes (00–07)       │ ASCII      │   │
│ │        │ 00 01 02 03 04 05 06 07 │            │   │
│ │ 000000 │ 48 65 6C 6C 6F 20 46 50 │ Hello FP   │   │
│ │ 000008 │ 0D 0A 52 53 32 33 32 20 │ ..RS232    │   │
│ └──────────────────────────────────────────────┘   │
│ ○ Framing errors: 0                                │
│ Send  to UART_RXD                                  │
│ [ Enter data to send…                          ]   │
│ [  ASCII  │   HEX   ]          [ ➤ Send ]          │
│ (one status line, empty when there is no news)     │
│ [ 🗑 Clear receive ]                                │
└────────────────────────────────────────────────────┘
```

- **Header**: title *RS232 Serial*, the grip like every panel, the `•••` menu: *Rx/Tx
  signals…* (the mapping, § 4.6),
  *Line ending* (`None | CR | LF | CR+LF`, § 4.4), *Collapse to icon*.
- **Status row**: a ring, then the fixed line `115200 baud · 8N1` (a label, not a control).
  The words say the connection, always with the pin names of the running run (the names its
  Start sent, not names changed since):

  | Run state | Ring | Words | Send | Received panes |
  |---|---|---|---|---|
  | not running | grey | *Not running* | disabled | *Start the simulation to connect the terminal.* |
  | `UART-PINS on on` | green | *Connected* | enabled | as § 4.3 |
  | `on absent` | amber | *Connected — `UART_TXD` is not in your design* | enabled | *`UART_TXD` is not in your design, so nothing can be received.* |
  | `absent on` | amber | *Connected — `UART_RXD` is not in your design* | disabled (that reason) | as § 4.3 |
  | `absent absent` | amber | *Not connected — neither `UART_RXD` nor `UART_TXD` is in your design* | disabled | the tx message |
  | `unused unused` | grey | *Not connected: a testbench is running* | disabled | the same words |
  | running, no `UART-PINS` (started with the terminal off) | grey | *Restart to connect* | disabled | *Stop and Start the simulation to connect the terminal.* |
  | backend before protocol 9 | grey | *Older server* | disabled | *This server's simulator has no RS232 terminal yet.* |

  The amber ring's tooltip says how to fix it (§ 4.6). A `READY` without a `UART-PINS` before
  it is a run with the terminal off: the page knows, since it sent the `UART` frame.
- **View switch**, full width: `ASCII | HEX | Both` (§ 4.3).
- **Received box**: one pane for the view chosen, with its small header and *from `<tx>`* on
  the right; a fixed height that scrolls, so the card never grows with the data (§ 4.3).
- **Framing errors** row: `Framing errors: n`, the ring red and the hint *Is your design
  sending at 115200 baud — 434 clock cycles per bit at 50 MHz?* as soon as n > 0. Frames
  with an unknown bit add *· unknown bits: m* with their own hint (§ 4.3).
- **Send** *to `<rx>`*: the field, the `ASCII | HEX` mode switch and the Send button.
- One **status line** under it, always there and empty when there is nothing to say (§ 4.5),
  so a send coming and going never moves the rows below. The framing-error hint shares its
  row's line, cut short in a narrow card, the row's tooltip holding all of it.
- **Clear receive** empties the received box and both counters.
- `<tx>`/`<rx>` are the pin names of the running design.

### 4.3 Receive views

The view is a three-way switch `ASCII | HEX | Both`, default **Both**, saved with the
project: the table shows how each byte value and its character belong together (the project
owner's second proposal, `docs/images/RS232_UI_2.png`).

| View | Shows |
|---|---|
| ASCII | The ASCII pane alone: the bytes as text. `20`–`7E` as themselves; tab as a tab. `0D 0A`, a lone `0D` and a lone `0A` each end one line — also when the `0D` and the `0A` arrive in different frames. Every other byte is a small grey chip with its hex value (`07`, `C3`). |
| HEX | The HEX pane alone: every byte as two hex digits, space separated, wrapping at the panel's width. |
| Both | A table, as a hex editor shows bytes: *Addr* (the address: the receive position of the row's first byte, six hex digits, from `000000` at the last *Clear receive* — positions in the receive buffer, not addresses in the design), *Hex bytes (00–07)* (eight bytes to a row) and *ASCII* (the same bytes as characters, `20`–`7E` as themselves, every other byte as `.`). A click on a byte in one column marks it strong blue there and light blue in the other, until another byte is clicked or *Clear receive*. A mark (a new run, lost bytes, the receive limit, older bytes trimmed away) ends a row and has a row of its own. |

Every view is one pane of a fixed height that scrolls vertically, and the table sideways too
when the card is narrower than it. The table's headings and byte positions stay at the top
while its rows scroll, and the address, hex and ASCII columns scroll together. New data goes
at the bottom; the pane follows it while the student is at the bottom, and keeps their place
when they have scrolled up, offering *New data ↓* to jump back down. A marked byte stays
marked while scrolling. The panes are drawn at most every 100 ms, and the table draws only
the rows that changed.

The *Framing errors* row is where errors are counted (§ 4.2). In the panes, too, a byte from
a frame whose stop bit was low is drawn red (its hex in the HEX pane, a red chip `!41` in the
ASCII pane, tooltip *Framing error: the stop bit was 0*), a frame with an unknown bit is a
red `?` (*A bit of this frame was not 0 or 1. Is `UART_TXD` driven, and out of reset?*), and
`L` is a red line *n bytes could not be read from the simulator*. Each run's data starts
below a dim separator `── new run ──` when a pane is not empty, rather than clearing what the
student may still be reading; *Clear receive* empties both panes and resets both counters.

`FULL` (the receive limit) is a red line in the panes, *Receive limit reached for this run
(1 000 000 bytes). Stop and Start the simulation to receive again.*, and the status row adds
*receive limit reached*. *Clear receive* empties the panes but not the status row: nothing
more will arrive in this run, and the student must still be able to see why.

Before the first byte of a run the area says what to expect:

- not running: *Start the simulation to connect the terminal.*
- running, the line not yet high (no `IDLE` item yet): *Waiting for `UART_TXD` to go high —
  a UART line idles at '1'.*
- running, line idle: *Nothing received yet.*
- running, the tx pin absent: *`UART_TXD` is not in your design, so nothing can be received.*
- a testbench running: *Not connected: a testbench is running.*

An *item* is one received byte or one mark: a framing error (`F41` on the wire, `!41` on
screen), a frame with an unknown bit (`X`, `?` on screen), a count of lost events (`L3`). The
framing-error counter counts `F` items, the unknown-bits counter `X` items; `L` items count
events the simulator could not write down (frames, or the `IDLE`/`FULL` marks). The panel keeps the
last **8192** items; whenever more
are held, the oldest go in steps of 2048 until they fit, and one dim line *Earlier bytes are
not shown* takes their place; the counter keeps counting. A `CR` at the end of one run never
pairs with an `LF` after the next run's separator. The panes draw runs, not bytes: neighbouring
text, neighbouring chips and neighbouring hex bytes are one element each, so a design that sends
zeros without pause is one element per pane, however many arrive. What arrives never widens the
card (`contain: inline-size`): a long line without a break wraps inside the card instead of
widening the board's column, which the board would answer by scaling every panel down.

All of the terminal's page state lives in one hook, `useUartTerminal`, owned by
`Workbench.tsx`, not in the panel: per run, the run number and pins of the last `UART-PINS`
and the send going out with its timer; across runs, the transcript and both counters; per
connection, the next send id. Collapsing the panel, dragging it, opening the board settings
or hiding the terminal in Settings keeps all of it, and showing the panel again shows it as
it is.

### 4.4 Sending

- **Mode** `ASCII | HEX` (the proposal's names; saved as `text`/`hex`), default *ASCII*.
  - ASCII is sent as UTF-8: an ASCII character is one byte, so `A` is exactly `41`. A
    non-ASCII character is allowed and noted under the field: *ø is not ASCII: it is sent as
    2 bytes, C3 B8*.
  - HEX accepts bytes as pairs of hex digits separated by spaces or commas, each optionally
    `0x`-prefixed, or one unbroken even-length run: `48 65 6C`, `0x48,0x65`, `48656C`. A bad
    token is named: *`4G` is not a hex byte. Use two hex digits per byte, like 48 65 6C.*
- **Line ending** (ASCII mode only), in the `•••` menu: `None | CR | LF | CR+LF`, default
  **None**, so what is typed is exactly what is sent. Saved with the project. When it is not
  None, the field's placeholder says so: *Enter data to send… (+ CR LF)*.
- **Send** (or Enter) sends and empties the field. An empty field with a line ending sends the
  line ending alone (Enter as a terminal sends it); an empty field without one sends nothing,
  and Send is disabled.
- At most **1024 bytes** per send, the line ending included; a longer one is refused in the
  panel before anything is sent (*At most 1024 bytes at a time*). One send at a time (D11):
  while one is going out, Send is disabled and the field can already hold the next.
- Send is disabled, with the reason as its tooltip and in the status line, while: the
  simulation is not running; the running design has no `<rx>` pin; the run is a testbench;
  the backend predates protocol 9; the run was started with the terminal off (*Stop and
  Start the simulation to connect the terminal*); or the last send is still going out.

### 4.5 Send status and the slow-simulation warning

One line under the send row, about the send going out, or else the last one; it fades after
5 s once a send is done, so an idle panel looks like the proposal. Of the rows below, the
first that applies is shown: a refusal or a run that ended, then the no-progress warning,
then *sending*, then *done*:

| State | Line |
|---|---|
| sending | `Sending "Hello" … 3 of 7 bytes` |
| done | `✓ Sent "Hello" (7 bytes)` — the pin is in the label above the field |
| no progress for 3 s while bytes wait | `⚠ No progress for 3 s — the simulation runs slower than real time, or the connection to the server is slow.` (the seconds count up) |
| refused, `idle` | `✗ "Hello" was not sent: the simulation was not connected.` |
| refused, `busy` | `✗ "Hello" was not sent: the last send was still going out, or this run has sent all it may.` (only a race, or 2 147 483 647 bytes in one run, can cause it from this page) |
| the run ended first | `✗ "Hello": 3 of 7 bytes were sent before the simulation stopped.` The count can be lower than what went out (an acknowledgement write that failed at the very end), never higher. |

This is the client-side warning the requirement asks for: one timer in the page, nothing on
the server. "Progress" is any `UART-SENT`; the warning goes as soon as one arrives.

### 4.6 The Rx/Tx signal mapping

The mapping of the two signals to the design's ports is set in the `•••` menu (the project
owner's choice; the proposal's card itself does not show it). The menu's first item shows the
mapping in effect and opens the dialog:

```
 ┌──────────────────────────────────────┐
 │ ⇄ Rx/Tx signals…                      │
 │     Rx → UART_RXD   Tx ← UART_TXD     │
 │ ───────────────────────────────────── │
 │   Line ending ▸  None                 │
 │ ───────────────────────────────────── │
 │   Collapse to icon                    │
 └──────────────────────────────────────┘
```

The menu is the board panels' own (`DisplayMenu`'s pattern in `GroupedIoPanel.tsx`): arrow
keys, Home and End move between items, Escape closes it and returns to the `•••` button.
*Line ending* is a labelled group of four `menuitemradio` items, as the pushbuttons' *Button
contacts* are; choosing one saves it and closes the menu.

*Rx/Tx signals…* opens a small dialog (the panel's own, like `VisibilityDialog`). Rx and Tx
are always the **design's**: Rx is what the design receives, Tx what it transmits — each
labelled with its direction, so the terminal's own point of view never comes into it (D9):

```
 Rx/Tx signals
 Rx — your design's receive pin  (input)   [ UART_RXD ]
 Tx — your design's transmit pin (output)  [ UART_TXD ]

   VHDL     UART_RXD : in  std_logic;   -- Rx: from the terminal
            UART_TXD : out std_logic    -- Tx: to the terminal
   Verilog  input  UART_RXD,            // Rx: from the terminal
            output UART_TXD             // Tx: to the terminal

                      [Use defaults]   [Cancel]   [Apply]
```

The code lines follow the names typed, so the student can copy them into the entity.
*Use defaults* puts `UART_RXD`/`UART_TXD` into the fields only; nothing changes until
*Apply*. *Cancel*, Escape and a click outside leave the mapping as it was.

A name is accepted when it is a plain identifier of at most 32 characters
(`^[A-Za-z](?:_?[A-Za-z0-9])*$`, the board names' rule, `src/boards/boardNames.ts`), is not a
VHDL or Verilog reserved word (`vhdlWords.ts`, `verilogWords.ts`), is not `rst`, is not a port
name of the active board, and differs from the other pin, ignoring case. A rejected name says
why under its field and *Apply* stays disabled. The backend checks the same rules again
(§ 6.1) except the reserved words: only a port the design itself declares is ever written
into the testbench, and a reserved word cannot be one.

The rules are applied to the pins in effect — the project's, or the defaults — whenever they
or the active board change, not only in the dialog. Pins that break them (a hand-edited
project file, a board whose own ports include a pin's name) make the panel say so, and Start
then sends a bare `{"enabled":false}`: the run goes ahead with the terminal off rather than
being refused.

New names apply at the next Start; while a run uses the old ones the status row adds *Pins
change at the next Start*.

After every Start the backend says which pins the design has (`UART-PINS`), and the status
row says it (§ 4.2). A missing pin's ring is amber, and its tooltip says how to fix it: *Add
`UART_TXD : out std_logic` to the entity, or change the mapping under ••• › Rx/Tx signals…*. A
testbench run says *Not connected: a testbench is running.*

### 4.7 Saved with the project

`displaySettings.uart`, optional, so the project file version stays 2; absent means every
default:

```json
"displaySettings": {
  "uart": { "rx": "UART_RXD", "tx": "UART_TXD", "view": "ascii", "sendMode": "text", "lineEnding": "none" }
}
```

Each field is read on its own (`parseDisplaySettings`): a missing one takes its default; an
invalid one — a pin that is not a plain identifier of at most 32 characters, an unknown view
— is dropped with a warning and takes its default; the others stay. A pin that is a valid
identifier but breaks a rule that depends on the board or the other pin (§ 4.6: a board port's
name, a reserved word, the same as the other pin) is kept as saved: the panel shows the error,
and Start sends a bare `{"enabled":false}` until it is fixed. Nothing received or sent is
saved.

### 4.8 The setting

*Settings › Board & I/O*, a new card **RS232 terminal** under *Pushbuttons*:

> **Show the RS232 terminal** — Adds a panel to the board that sends text to one pin of your
> design and shows what it sends on another, as a serial port at 115200 baud (8N1). Off: the
> panel is hidden and the simulation has no serial port.

Stored as `hdlboard.uart.terminal`; start-up default `rs232Terminal` in `settings.json`
(built in: `false`); docs/SETTINGS.md gets a row. Opening an example that talks to the
terminal turns it on (§ 12). Turning it on during a run leaves the run
as it is (*Stop and Start the simulation to connect the terminal*). Turning it off hides the
panel; a run in progress keeps its models until it ends.

With the terminal off, a VHDL design that declares a port named like the project's pins
gets, wherever GHDL's run already warns about an extra port (`extraPorts.ts`; Icarus leaves
an extra port open without a word, so a Verilog run gets nothing), one more sentence: *To use
it with the RS232 terminal, turn the terminal on in Settings › Board & I/O.* For this the
page sends the names with `"enabled": false` when they are valid (§ 6.1); they are optional
there.

---

## 5. The simulator models

Both models are written into the generated testbench **only when the run has the terminal
on and the top declares that pin**; otherwise the testbench is byte for byte what it is
today. The constants come from one place (`engines/boardTiming.ts`):

```ts
export const UART_BAUD = 115_200;
/** One bit: 8 680 555.6 ps, rounded to 8 680 556 ps (both simulators resolve 1 ps). */
export const UART_BIT_PS = Math.round(1e12 / UART_BAUD);
/** Received frames logged per run (§ 8). */
export const UART_MAX_EVENTS = 1_000_000;
/** Immediate retries of a log file that would not open, before an event counts as lost. */
export const UART_OPEN_RETRIES = 20;
```

Rounding the bit to 1 ps makes a frame 4.4 ps longer than ideal — 0.000005 %, nothing next to
the ±2 % a UART receiver tolerates. Each frame re-synchronises on its own start edge, so the
error never adds up.

### 5.1 VHDL

Generics, only when a model exists: `uart_in_file`, `uart_ack_file`, `uart_rx_file` (strings,
default `""`) and `uart_max_events` (`integer := 1000000`); the idle poll reuses
`poll_interval_ns`. Signals `uart_rxd_sig : std_logic := '1'` (driven by the model) and
`uart_txd_sig : std_logic` (driven by the design); port map `uart_rxd => uart_rxd_sig`, the
formal in lower case like every board port's (`buildPortMap`; VHDL ignores case).

```vhdl
  constant UART_BIT : time := 8680556 ps;

  -- The terminal's transmitter (docs/impl_rs232_terminal.md § 5): drives the design's
  -- receive pin from the queue in uart_in_file, one byte per line "<seq> <value>".
  uart_to_design : process
    file fq, fa : text;
    variable status : file_open_status;
    variable lq, la : line;
    variable seq, value, rest : integer;
    variable ok, found : boolean;
    variable sent_seq : integer := 0;
    variable ack_written : boolean := true;
    -- The last byte's sequence number into uart_ack_file; false when the file would not open.
    impure function write_ack return boolean is
    begin
      file_open(status, fa, uart_ack_file, write_mode);
      if status /= open_ok then return false; end if;
      write(la, sent_seq); writeline(fa, la); file_close(fa);
      return true;
    end function;
  begin
    loop
      if not ack_written then                      -- a failed write is tried again on each pass
        ack_written := write_ack;
      end if;
      found := false;
      file_open(status, fq, uart_in_file, read_mode);
      if status = open_ok then
        while not endfile(fq) and not found loop
          readline(fq, lq);
          read(lq, seq, ok);
          next when not ok or seq <= sent_seq;
          read(lq, value, ok);
          found := ok and value >= 0 and value <= 255;
        end loop;
        file_close(fq);
      end if;
      if found then
        uart_rxd_sig <= '0';                       -- start bit
        wait for UART_BIT;
        rest := value;
        for i in 0 to 7 loop                       -- data, LSB first
          if rest mod 2 = 1 then uart_rxd_sig <= '1'; else uart_rxd_sig <= '0'; end if;
          rest := rest / 2;
          wait for UART_BIT;
        end loop;
        uart_rxd_sig <= '1';                       -- stop bit
        wait for UART_BIT;
        sent_seq := seq;                           -- the whole frame is on the wire:
        ack_written := write_ack;                  -- acknowledged at once
        wait for UART_BIT;                         -- then one idle bit (D6)
      else
        wait for poll_interval_ns * 1 ns;
      end if;
    end loop;
  end process;
```

The acknowledgement is written the moment the stop bit is over, so a design that ends the
simulation during the idle bit after it still has the byte counted (the final read of § 6.3
sees it). A write that fails is tried again on every pass of the loop — every byte and every
idle poll — until it succeeds; it never holds the next byte back and never resends one.
(A process-local function that touches the process's file and variables is `impure`; GHDL
accepts it under `--std=08`, which every board run uses: `engines/ghdlFlags.ts`.)

```vhdl
  -- The terminal's receiver: decodes the design's transmit pin, 8N1, each bit sampled at
  -- its centre. A frame starts only on a fall from a line seen high.
  uart_from_design : process
    file fr : text;
    variable status : file_open_status;
    variable lr : line;
    variable value, events, lost : integer := 0;
    variable unknown, idle_seen, warned : boolean := false;
    -- Appends one line, retried a few times at once. A line that still cannot be written is
    -- counted, reported in the log with the next one that can (an L line), and — the first
    -- time in a run — on the console, so even a lost last line does not go unnoticed.
    procedure log_event(entry : string) is
    begin
      for attempt in 1 to 20 loop
        file_open(status, fr, uart_rx_file, append_mode);
        if status = open_ok then
          if lost > 0 then write(lr, string'("L ")); write(lr, lost); writeline(fr, lr); lost := 0; end if;
          write(lr, entry); writeline(fr, lr);
          file_close(fr);
          return;
        end if;
      end loop;
      lost := lost + 1;
      if not warned then
        warned := true;
        report "RS232 terminal: a received byte could not be passed on; the terminal may miss some" severity warning;
      end if;
    end procedure;
  begin
    loop
      if to_x01(uart_txd_sig) /= '1' then
        wait until to_x01(uart_txd_sig) = '1';
      end if;
      if not idle_seen then idle_seen := true; log_event("I"); end if;
      wait on uart_txd_sig;
      if to_x01(uart_txd_sig) = '0' then
        wait for UART_BIT / 2;                     -- centre of the start bit
        if to_x01(uart_txd_sig) = '0' then
          value := 0; unknown := false;
          for i in 0 to 7 loop
            wait for UART_BIT;
            case to_x01(uart_txd_sig) is
              when '1' => value := value + 2 ** i;
              when '0' => null;
              when others => unknown := true;
            end case;
          end loop;
          wait for UART_BIT;                       -- centre of the stop bit
          if to_x01(uart_txd_sig) = 'X' then unknown := true; end if;
          if events < uart_max_events then
            events := events + 1;
            if unknown then log_event("U");
            elsif to_x01(uart_txd_sig) = '1' then log_event("R " & integer'image(value));
            else log_event("F " & integer'image(value));
            end if;
            if events = uart_max_events then log_event("O"); end if;
          end if;
        end if;                                    -- a glitch, not a start bit: ignored
      end if;
    end loop;
  end process;
```

- `to_x01` reads a resolved weak `'H'`/`'L'` as `'1'`/`'0'`; anything else that is not a
  level is unknown.
- `wait until` always waits for an event, hence the `if` before it: a line already high goes
  straight on.
- A line low or unknown when the run starts, or held low after a framing error, starts no
  frame until it has been high again; a time-zero `'U'` → `'1'` is not a start.
- The receiver is back to waiting at the stop bit's centre, half a bit before the next start
  edge can come.
- The model's and the board clock's signals both change one delta after their processes
  assign them, so when a model edge falls on a clock edge the design samples the *new* level,
  every time (Verilog samples the old one: § 5.3).

### 5.2 Verilog

The same two models as `initial … forever` blocks. Settings by plusargs read in the
wrapper's `RUNTIME_SETTINGS` block (`+uart_in_file=`, `+uart_ack_file=`, `+uart_rx_file=`,
`+uart_max_events=`), which runs at time 0; both models start at `#1`, as the wrapper's
other blocks do, so no file name is used before it is set. `reg uart_rxd_sig = 1'b1; wire
uart_txd_sig;`, connected by the spelling the design declared (`.UART_RXD(uart_rxd_sig)`).
Compiled and run as written below with Icarus 13 under `-g2001`, `-g2005`, `-g2009` and
`-g2012` (every generation the project options offer), with the same output as GHDL (§ 13).

```verilog
  localparam real UART_BIT = 8680.556;   // ns at the wrapper's `timescale 1ns/1ps

  // The terminal's transmitter: drives the design's receive pin from the queue in uart_in_file.
  integer uart_q, uart_a, uart_seq, uart_value, uart_scan, uart_bit, uart_sent_seq = 0;
  reg [8*40-1:0] uart_line;
  reg uart_found, uart_ack_written = 1;
  task uart_write_ack;                                         // sets uart_ack_written
    begin
      uart_a = $fopen(uart_ack_file, "w");
      uart_ack_written = uart_a != 0;
      if (uart_ack_written) begin $fdisplay(uart_a, "%0d", uart_sent_seq); $fclose(uart_a); end
    end
  endtask
  initial begin
    #1;
    forever begin
      if (!uart_ack_written) uart_write_ack;
      uart_found = 0;
      uart_q = $fopen(uart_in_file, "r");
      if (uart_q != 0) begin
        while (!uart_found && $fgets(uart_line, uart_q) != 0) begin
          uart_scan = $sscanf(uart_line, "%d %d", uart_seq, uart_value);
          if (uart_scan == 2 && uart_seq > uart_sent_seq && uart_value >= 0 && uart_value <= 255) uart_found = 1;
        end
        $fclose(uart_q);
      end
      if (uart_found) begin
        uart_rxd_sig <= 1'b0;                                 // nonblocking: § 5.3
        #(UART_BIT);
        for (uart_bit = 0; uart_bit < 8; uart_bit = uart_bit + 1) begin
          uart_rxd_sig <= uart_value[uart_bit];
          #(UART_BIT);
        end
        uart_rxd_sig <= 1'b1;
        #(UART_BIT);
        uart_sent_seq = uart_seq;
        uart_write_ack;
        #(UART_BIT);
      end else begin
        #(poll_interval_ns * 1);
      end
    end
  end

  // The terminal's receiver: decodes the design's transmit pin, 8N1, each bit sampled at its centre.
  integer uart_r, uart_events = 0, uart_lost = 0, uart_i, uart_try;
  reg [7:0] uart_byte;
  reg uart_unknown, uart_idle_seen = 0, uart_logged, uart_warned = 0;
  // One line "<code>" or "<code> <value>" (value < 0: none), as log_event in the VHDL model.
  task uart_log(input [7:0] code, input integer value);
    begin
      uart_logged = 0;
      for (uart_try = 0; uart_try < 20 && !uart_logged; uart_try = uart_try + 1) begin
        uart_r = $fopen(uart_rx_file, "a");
        if (uart_r != 0) begin
          if (uart_lost > 0) begin $fdisplay(uart_r, "L %0d", uart_lost); uart_lost = 0; end
          if (value < 0) $fdisplay(uart_r, "%c", code); else $fdisplay(uart_r, "%c %0d", code, value);
          $fclose(uart_r);
          uart_logged = 1;
        end
      end
      if (!uart_logged) begin
        uart_lost = uart_lost + 1;
        if (!uart_warned) begin
          uart_warned = 1;
          $display("Warning: RS232 terminal: a received byte could not be passed on; the terminal may miss some");
        end
      end
    end
  endtask
  initial begin
    #1;
    forever begin
      wait (uart_txd_sig === 1'b1);
      if (!uart_idle_seen) begin uart_idle_seen = 1; uart_log("I", -1); end
      @(uart_txd_sig);
      if (uart_txd_sig === 1'b0) begin
        #(UART_BIT / 2);
        if (uart_txd_sig === 1'b0) begin
          uart_unknown = 0;
          for (uart_i = 0; uart_i < 8; uart_i = uart_i + 1) begin
            #(UART_BIT);
            uart_byte[uart_i] = uart_txd_sig;
            if (uart_txd_sig !== 1'b0 && uart_txd_sig !== 1'b1) uart_unknown = 1;
          end
          #(UART_BIT);
          if (uart_txd_sig !== 1'b0 && uart_txd_sig !== 1'b1) uart_unknown = 1;
          if (uart_events < uart_max_events) begin
            uart_events = uart_events + 1;
            if (uart_unknown) uart_log("U", -1);
            else if (uart_txd_sig === 1'b1) uart_log("R", uart_byte);
            else uart_log("F", uart_byte);
            if (uart_events == uart_max_events) uart_log("O", -1);
          end
        end
      end
    end
  end
```

`wait (…)` is level-sensitive, so the receiver does not depend on whether it was scheduled
before or after the design's first assignment at time 0 — the reason it does not "remember
the previous value".

### 5.3 What both models guarantee

- Bytes go out in queue order, never overlapping: each is 10 bits on the line and one idle
  bit after it.
- A byte is acknowledged the moment its stop bit is over in simulated time, so *Sent* means
  the design has had the whole frame. A failed acknowledgement write is retried; it never
  resends the byte.
- A received event is logged after the stop bit's centre, with what was sampled; a bit that
  was not a level never becomes a valid byte. An event that cannot be written is counted and
  reported in the log (`L`, as soon as an append succeeds again) and, best effort, once per
  run on the console (it goes through the console's line budget like any simulator line).
- A model edge can fall exactly on a board-clock edge: the TX model's edges drift against
  the clock and meet it after a few hundred frames of a long send. Each simulator then
  decides the same way every time — GHDL's design samples the new level (both signals change
  in the same delta), Icarus's the old one (the model's nonblocking assignment). The two
  differ by one clock cycle in where the design sees that edge, which a UART receiver,
  sampling mid-bit hundreds of cycles later, absorbs.
- The receiver's sampling instants never coincide with a design edge on a clock whose period
  is a multiple of 4 ps (all built-in boards): they sit 278 + 556·n ps (mod 20 000 ps at
  50 MHz) after the start edge, always ≡ 2 (mod 4) ps.
- Neither model reads or writes the design's standard output.
- A run with the terminal off, or without the pins, has neither model, no UART generic or
  plusarg, and no UART file.

---

## 6. Protocol 9

### 6.1 Client → server

| Verb | Inline | Body | Meaning |
|---|---|---|---|
| `UART` | — | JSON (below) | The terminal of the next runs. Sticky like `BOARD`/`OPTIONS`; the page sends it before every `RUN`, after `OPTIONS` and before `SYNTH-CHECK` (which must stay last before its `RUN`), to a backend ≥ 9. |
| `UART-SEND` | `<run> <id> <hex>` | — | Bytes to send on the rx pin. `run`: the run number of the last `UART-PINS`. `id`: the page's number for this send, 1–15 digits, greater than every earlier id on the connection — refused ones included. `hex`: 2 to 2048 hex digits, an even number (1–1024 bytes). One at a time (D11). |

`UART` body: `{"enabled":true,"rx":"UART_RXD","tx":"UART_TXD"}`, or `{"enabled":false}`
optionally with `rx`/`tx` (only for the hint of § 4.8). `decodeUartBody` checks it as
`decodeBoardBody` checks a board: `enabled` a boolean; `rx`/`tx` names by `nameProblem`
(`server/src/boardNames.ts`), required when enabled, different ignoring case. Like `BOARD`, a
`UART` frame always decodes to its verb, valid or not; an invalid one is not answered, and the
next `RUN` is refused with its reason (`RUN refused: the RS232 terminal settings are not
valid.` + why). At `RUN`, with the terminal enabled, a pin named like one of the board's port
names (or `rst`), ignoring case, refuses the run the same way.

A `UART-SEND` is checked in this order:

1. Malformed (`run` or `id` not 1–15 digits, bad hex): `ERROR protocol`, dropped; the run goes
   on (protocol 7).
2. `id` not greater than the last id this connection used: `ERROR protocol`, dropped. A
   well-formed id that passes this check is used up, whatever happens next — a refused send's
   id cannot be reused.
3. No board run with an rx model is going (no run, a testbench run, the pin absent, the
   terminal off), or `run` is not the run going: `UART-REFUSED <id> idle`. So a send meant for
   a run that has since been replaced is never given to the next one.
4. The last send's bytes are still going out, or the run's byte count would pass
   2 147 483 647: `UART-REFUSED <id> busy`.

The page keeps the same rules, so a refusal only answers a race (a send crossing the run's
end) or a misbehaving client.

### 6.2 Server → client

| Verb | Inline | When |
|---|---|---|
| `UART-PINS` | `<run> <rx> <tx>`; `run` 1–15 digits, each pin `on`, `absent` or `unused` | Right before `READY`, for every start (board, batch, `RESET`) whose own snapshot of the settings has the terminal on (§ 6.3) — not the session's current settings. `run` counts the session's starts, so it differs from every earlier one. `on`: a model was generated; `absent`: the design has no such port; `unused unused`: a batch (testbench) run with the terminal on. A start with the terminal off sends none; the page, which sent the `UART` frame, knows it is off. |
| `UART-SENT` | `<id> <count>` | `count` bytes of send `id` are acknowledged (§ 5.3). In normal running at most once per output poll (20 ms), when the count changed; once more from a run's last read (§ 6.3) if that moves it. The send is complete when its count reaches its length. |
| `UART-REFUSED` | `<id> <reason>` | `idle` or `busy` (§ 6.1). The send is dropped whole. |
| `UART-RECV` | `<item> …` | Received events of the run of the last `UART-PINS`, oldest first, at most 4096 items per frame. `hh` a byte (two upper-case hex digits); `Fhh` a framing error with the data as sampled; `X` an unknown frame; `L<n>` n events lost; `IDLE` the line was high for the first time this run; `FULL` the receive limit was reached. |

`UART-RECV`'s items are told apart by their form alone (two hex digits; `F` + two; `X`; `L`
+ digits; two words), so no item needs escaping.

### 6.3 Run boundaries

- The page never sends `RUN` while a run is going (Start becomes Stop while simulating), and
  it never sends `RESET` (there is no restart control: Stop, then Start). After a board run's
  `DONE` it normally closes the socket; it keeps it open for a pending synthesis check, and a
  Start meanwhile reuses that session — so all UART state, on both sides, is per run, never
  per session. The backend still handles `RESET` and a second `RUN` safely, for other clients
  and the tests.
- The terminal settings of a run are those the session holds when its `RUN` arrives,
  snapshot before compiling (as `boardForRun` does for the board).
- **`UART-PINS` is the run boundary**, and the only one. Every start sends it just before
  `READY`: a board run with its pins, a batch run `unused unused`, `RESET` too. The page keeps
  the old run's transcript and send until then — it does not switch when *it* sends `RUN` —
  so every `UART-RECV`/`UART-SENT` before a `UART-PINS` belongs to the run before it. The
  session guarantees that order: the old run's last read happens before the new run starts,
  and the old run's files are never read after it.
- **A run that ends by itself** (`$finish`, a crash): in the child's exit callback — the
  process has closed every file by then, and the existing identity check (`this.run ===
  handle`) keeps a stale exit away — its acknowledgement and log are read, then its
  `DONE`/`ERROR` is sent, after those frames on the same socket. Bytes the design sent just
  before `$finish` show.
- **Stop, `RESET`, a second `RUN`**: the same read, then the simulator is killed and the run is
  retired: its send going out is dropped on the server, never replayed, and its files are
  never read again — whatever the dying process writes afterwards is not shown. **The socket
  closing**: no read at all — the session's output is already gone.
- Every such last read is bounded: the acknowledgement, and at most **256 KiB** of log from
  the read offset (unread data only) — about 85 000 items, a few hundred kB of frames. A file
  never created reads as empty. In normal running the backlog at a run's end is one poll's
  worth; when more is left, or the last record is incomplete, or a read fails, one `LOG` line
  says *The RS232 terminal could not show everything the design sent at the end of the run.*
  The 256 KiB keeps the last read far inside the outgoing cap (4 MiB by default, never below
  1 MiB: `HDL_WS_OUTGOING_BYTES`) — unless the page has stopped reading altogether, when the
  existing cap cuts the connection as it would for any output.
- The page resolves the send it has not seen complete when the run ends (`DONE`, a
  run-ending `ERROR`, the socket closing, or a `UART-PINS` it did not expect): *n of m bytes
  were sent before the simulation stopped*, n being the last `UART-SENT` count. The server
  drops it at the same points: its send belongs to its run.
- Not changed, and not made worse: a malformed `RUN` during a run is refused by the connection
  with `DONE refused` while the run goes on (`clientConnection.ts`). The page never sends a
  `RUN` during a run, so it never meets this.

### 6.4 Versions

`PROTOCOL_VERSION` becomes `9` on both sides (`server/src/clientConnection.ts`,
`src/components/workbench/hdlClient.ts`). A backend older than 9 is never sent `UART` or
`UART-SEND`; the panel says *This server's simulator has no RS232 terminal yet* and Send stays
disabled. An older page never sends `UART`, so its sessions have the terminal off, as today.

---

## 7. Backend

### 7.1 Engines

`PrepareRequest` gains `uart?: UartPinNames` (`{ rx: string; tx: string }`, present only when
the run's snapshot has the terminal on) and `uartHint?: UartPinNames` (the names a
`{"enabled":false,…}` frame carried, only for the off-hint of § 4.8 on GHDL's existing
extra-port warning). A pure resolver shared by both engines (`engines/uartPins.ts`) matches each name
against the top's declared ports: the exact spelling first, else the one port that matches
ignoring case; two ports matching ignoring case but neither exactly refuse the run.

| Pin | Found as | Result |
|---|---|---|
| rx | a 1-bit input (`in`; `input`) | model `uart_to_design` |
| tx | a 1-bit output (`out`/`buffer`; `output`) | model `uart_from_design` |
| either | not declared | no model; `UART-PINS` says `absent` |
| either | another direction, a vector wider than 1 bit, or (VHDL) any type mark but exactly `std_logic` or `std_ulogic` — a subtype of one's own is refused too, as the reader cannot follow it | run refused, stage `elaborate`. VHDL: at the student's declaration in GHDL's `file:line:col:error:` shape, so the editor marks it — *`UART_TXD` is an input, but the RS232 terminal's transmit pin is what your design sends on: declare it `UART_TXD : out std_logic`.* Verilog: the port and module are named (Icarus's port list has no location). |

Icarus reports a `[0:0]` port as width 1; it connects to a 1-bit net like a scalar, so it is
accepted.

Whether a top is a board design is decided as today, by the board's own ports, in the backend
and in the page (the testbench split, the Top-File suggestion) — GHDL wraps any chosen top
that has ports, Icarus only a top with a board port. The pins need not count: nothing but the
board clock can clock a UART in a board run, so a design that uses the terminal always
declares a board port. The page shows what the backend found (`UART-PINS`), never its own
guess. The connected pins are left out of the extra-port plan (`planExtraPorts`): neither
held at 0 nor warned about.

`RunPlan` gains `uart?: { rx: boolean; tx: boolean }` (absent for a batch run and with the
terminal off); `BoardFiles` gains `uartIn?`, `uartAck?`, `uartRx?`. `startBoardRun` passes
them as generics (`-guart_in_file=…`) or plusargs (`+uart_in_file=…`) only for a model that
exists — GHDL rejects an empty generic value (`ghdl.ts`).

The text lives with each language's board text: `engines/vhdlBoardText.ts` and
`verilog/boardText.ts` gain `uartDeclarations`, `uartConnections` and `uartProcesses`, each
`''` without a model, so `tbTemplate.ts` and `verilog/testbench.ts` only splice them in. The
golden testbench tests prove the off case unchanged.

### 7.2 Session

State: `uartSettings` (sticky, from `UART`, snapshot per `RUN`); per run (`UartRun`, its own
small class in `server/src/uart/uartRun.ts`, so `session.ts` only calls it): the file names,
the next `seq` (from 1), the send going out (`{id, firstSeq, length}`) and its last count, the
last acknowledgement, the log's read offset and its unfinished last line, and a `queueDirty`
flag.

- **Run start** (`startRun`, `startBatchRun`): a new `UartRun` for the next start number —
  nothing to empty, its files do not exist yet. Its four paths (`uart-in-N.txt`, its `.tmp`,
  `uart-ack-N.txt`, `uart-rx-N.txt`) are recorded before the simulator is spawned and kept
  after the run is retired. At each start the recorded paths of retired runs are removed —
  never by a pattern: the session directory also holds the student's own sources. `rmSync`
  with `force`, one attempt; a path a Windows process still holds stays recorded for the next
  start and goes with the session directory at the latest. Send `UART-PINS`, then `READY`.
- The names cannot meet a source file: `sourceNames.ts` gains a rule that refuses a submitted
  file named `uart-in-<n>.txt`, `uart-in-<n>.txt.tmp`, `uart-ack-<n>.txt` or
  `uart-rx-<n>.txt` (the page never sends one — it sends `.vhd`/`.v` files — but a raw client
  could).
- The terminal settings and the resolved pins are part of the prepared plan, so `RESET`
  restarts with the same ones.
- **`UART-SEND`** (`handleUartSend`): checks as § 6.1; the send becomes the one going out;
  the queue is written at once. Every `fs` call is caught, never thrown into the socket or
  timer path; a write or rename that fails leaves `queueDirty` set.
- **Every output poll** (20 ms), a UART step of its own, before and independent of the board
  state's early returns in `pollOutput`:
  1. Read the acknowledgement; a new valid one drops the queue entries up to it, sets
     `queueDirty`, and sends `UART-SENT` with the send's new count.
  2. If `queueDirty`, write the queue: `.tmp`, then one rename attempt; `queueDirty` is
     cleared only when it succeeded.
  3. Read the log from the offset, at most 64 KiB (`openSync`/`readSync`/`closeSync`; a
     failed read is retried next poll — nothing is lost); split into complete lines; send one
     `UART-RECV` per 4096 items.
- **Run end**: as § 6.3 — the acknowledgement, then at most 256 KiB of log, before the
  run's terminal frame.
- **Teardown** (`destroy`): nothing new; the files go with the session directory.

### 7.3 Why the existing machinery is enough

- Real-time pacing blocks the whole simulator, models included, on a missing grant
  (docs/ghdl_implementation_plan.md § 5.13), so pacing never distorts a frame: it only
  stretches real time between simulated instants.
- A board design with a UART declares the board clock, so it runs far behind real time and
  pacing never holds it back (§ 13).
- Frames on one socket are handled in order and the session is single-threaded, so the queue
  needs no lock; the testbench reads it only through the atomic rename, and a write that
  fails is retried from the next poll.

---

## 8. Limits and what happens at each

| Bound | Value | When reached |
|---|---|---|
| Bytes per `UART-SEND` | 1024 | The panel refuses the send before sending. Server: `ERROR protocol`, dropped. |
| Sends going out | 1 (D11) | The panel's Send waits. Server: `UART-REFUSED <id> busy`. |
| Frames logged per run | 1 000 000 received frames (≤ 7 bytes each, `R 255\r\n`: ≤ 7 MB of log) | The model logs that frame, then `O`, then nothing more; the panel shows *Receive limit reached for this run (1 000 000 bytes). Stop and Start the simulation to receive again.* At 115200 baud a design sending without pause reaches it after 87 s of simulated time — at the speeds of § 13, half an hour (GHDL) to three hours (Icarus) of real time. |
| Acknowledgement file | one number | Overwritten; never grows. |
| Log read per poll | 64 KiB | The rest is read on the next polls; a flood never blocks the event loop. |
| Log read at a run's end | 256 KiB | The rest is not shown; a `LOG` line says so (§ 6.3). |
| An unfinished log line | 64 bytes | Dropped and counted (no valid line is that long). |
| Items per `UART-RECV` | 4096 items | Split into more frames. |
| Items kept in the panel | 8192 | Oldest 2048 dropped, marked (§ 4.3). |
| Outgoing socket queue | `HDL_WS_OUTGOING_BYTES` (existing) | A client that stops reading is cut off, as today (`socketOutput.ts`). |
| Old runs' files | — | Removed at each run start; anything left goes with the session directory. |

---

## 9. Robustness checklist for a hosted server

- **Slow CPU:** simulated time slows; bit timing does not change. The page's no-progress
  warning (§ 4.5) tells the student. The backend needs no change.
- **Slow or lossy connection:** the WebSocket is TCP — late, never reordered or lost. Sends
  wait in the server's queue until the simulator takes them; the same warning covers a
  connection that stalls. A connection that drops ends the run (existing behaviour); the
  page resolves every send it had not seen complete.
- **Busy event loop:** acknowledgements and received events wait in their files; a late poll
  loses nothing.
- **Stop mid-frame:** a half-sent byte is never acknowledged, so the page reports it not
  sent. A half-received frame is never logged.
- **File contention on Windows:** a queue rename that fails is tried once per poll until it
  succeeds, without blocking the event loop; an acknowledgement write that fails is retried
  by the model on its next pass; a log append that fails is retried at once, then counted as
  lost and reported (`L` in the log, one warning on the console).
- **Many sessions:** each has its own directory, files, queue and numbers; nothing is shared.
- **Hostile client:** names reach generated HDL only as a port the design itself declares,
  after `nameProblem`; hex is checked by pattern and length; every queue and read is bounded;
  malformed log lines and out-of-range acknowledgements are dropped.

---

## 10. Tests

### 10.1 Unit (backend, `npm test` in `server/`)

- `protocol.test.ts`: encode/decode of every new verb; the limits (1024 bytes, odd hex
  length, bad hex, id and run ranges); `UART-RECV` items.
- `uartFrame.test.ts`: `decodeUartBody` — on, off with and without names, bad names, equal
  names, missing fields, not JSON.
- `uartPins.test.ts`: resolution for VHDL and Verilog ports: exact, case-insensitive, two
  case variants, missing, wrong direction, vector, `[0:0]`, wrong type; error text and
  location.
- `tbTemplate.test.ts`, `verilog/testbench.test.ts`: the existing goldens unchanged with the
  terminal off; new goldens with rx only, tx only, both.
- `sourceNames.test.ts`: the UART file names are refused as source names; `uart-rx.v` is not.
- `uartLog.test.ts`: the log and acknowledgement parsers — LF, CRLF, a CRLF split across two
  reads, a line split across reads, an unfinished line over 64 bytes, malformed lines,
  out-of-range and torn acknowledgements (`""`, `"1"` without its newline).
- `session.uart.test.ts` (a fake engine whose run writes the files, as
  `session.board.test.ts` drives a session): queue file contents; acknowledgement →
  `UART-SENT`; a rename that fails and succeeds a poll later; 64 KiB per poll; `UART-RECV`
  split at 4096 items; the log read
  while the board state does not change; the final read before `DONE`; `UART-PINS` before
  `READY` on both start paths, and the old run's last read before the new
  `UART-PINS`; a start with the terminal off sends none; `UART-REFUSED` idle/busy and for another run's number; a
  decreasing id; the 256 KiB cut at a run's end and its `LOG` line; a run refused for an
  invalid `UART` frame and for a pin named like a board port; `RESET` and a second `RUN`
  never send a byte of the run before; no read after the socket closed.

### 10.2 Integration (GHDL and Icarus, `npm run test:integration`)

With the shipped RS232 example (§ 12) and fixtures in `tests/fixtures/{vhdl,verilog}/uart/`,
VHDL and Verilog twins at 115200 from `CLOCK_50`:

- **keyUartTx** (the shipped example): `STIM` KEY0 pressed and released → `UART-RECV 41`;
  KEY1 → `42`. `LEDR0` still shows the line.
- **echo** (the textbook design of § 13): send `48 65 6C 6C 6F 0D 0A 00 FF 55 AA` → receive
  the same, in order; every send completes.
- **to LEDs**: the received byte on `LEDR` → `STATE` shows `0x41` after sending `A`.
- **wrong baud** (the example at 9600) → framing errors only, never a valid byte by accident.
- **idle low** (`UART_TXD <= '0'`) → no `IDLE`, nothing received.
- **missing pins** → `UART-PINS <run> absent absent`; the run runs as a plain board design.
- **wrong direction** → refused, stage `elaborate`, at the declaration (VHDL).
- **`$finish` right after sending**, at a simulated instant after the receiver's last
  sample → the last bytes arrive before `DONE completed`.
- **`$finish` during the idle bit after a byte the terminal sent** → that byte is counted
  sent.
- **a log that cannot be opened** (a directory made beforehand where the log would be) →
  the frame is counted lost, and the console warning appears once (best effort: here no
  flood can crowd it out).
- **Stop during a long send, then Start** → the new run sends nothing of the old queue.
- **terminal off** → the run creates no UART file, its testbench is unchanged, no `UART-PINS`.
- **cleanup** → a run with the terminal on, then a second run: the first run's files are gone,
  and student sources with UART-like names (`uart-rx.v`, `uart_in.vhd`) are not touched.
- **two sessions at once** → each receives only its own bytes.

Run on Windows (GHDL 6, the bundled Icarus) and on Linux in the Docker image
(`docker-compose.yml`), where Docker is available.

### 10.3 Frontend (`npm test`)

- `uartBytes.test.ts`: hex parsing (every accepted form, each error), UTF-8 and its note, line
  endings, the 1024-byte limit with the line ending counted.
- `uartTranscript.test.ts`: ASCII (CR, LF, CR LF, lone CR, a CR LF split across two frames,
  tab, chips), HEX, error marks, `L`, the counters, trimming at 8192, separators — the same
  result however the items were split into `UART-RECV` frames; a flood is one piece per pane.
- `uartRunView.test.ts`: the status table (§ 4.2) for each pin state and run state, with the
  running run's names; why Send is disabled; the pin rules of § 4.6.
- `uartClient.test.ts`: the `UART` frame before `RUN`, and the server's terminal frames
  parsed into the handlers.
- `uartSends.test.ts`: progress, completion by count, `UART-REFUSED`, resolution at run end
  and at an unexpected `UART-PINS`, Send disabled while one goes out, the no-progress warning
  with a fake clock.
- `displaySettings.test.ts`: `displaySettings.uart` parse and defaults; `panelOrder` with
  `uart`.
- `UartTerminal.test.tsx` (`renderToStaticMarkup`, as `BoardIoPanel.test.tsx`): captions name
  the pins; every row of the status table (§ 4.2), Send and panes included; the status line's
  priority; the framing-error row at 0 and above; Both as the table, its marked byte and its
  partner (`uartTable.test.ts` for rows, addresses and characters); `FULL` still in the
  status row after *Clear receive*.
- `UartPinsDialog.test.tsx`: each pin's direction and the port lines to copy; *Apply*
  disabled with each rule's message. *Use defaults* (the draft only), *Cancel* and *Apply*
  are clicked in the browser test.
- `hdlClient.test.ts`: `UART` before `SYNTH-CHECK`/`RUN`, only to a backend ≥ 9; parsing of
  the new frames.

### 10.4 In the browser (Claude-in-Chrome, docs/Design_Description.md § 7)

Turn the setting on; open the `keyUartTx` example and press KEY0/KEY1; the echo fixture: send
`Hello` in ASCII mode and `00 FF` in HEX mode; switch the views; a design that sends without pause (the
rendering check of § 4.3); rename a pin to a missing one and restart; Stop during a long
send; turn the setting off. Both themes; GHDL and Icarus.

---

## 11. Order of work

1. Backend protocol and frame decoding (`protocol.ts`, `uartFrame.ts`), unit tests.
2. Pin resolution and testbench text, both languages, goldens.
3. Engines and session (queue, acknowledgement, log, run boundaries), unit tests with a fake
   engine.
4. The examples (§ 12); integration fixtures and tests on GHDL and Icarus; § 13 updated with
   the measurements of the complete path.
5. Frontend: protocol in `hdlClient.ts`; pure modules in `src/components/workbench/uart/`
   (`uartBytes.ts`, `uartTranscript.ts`, `uartRunView.ts`, `uartSends.ts`, `uartPinNames.ts`);
   `displaySettings.uart`; the setting.
6. The panel (`UartTerminal.tsx` and `UartPinsDialog.tsx` in the same folder; wiring in
   `BoardIoPanel.tsx` and the `•••` menu in `GroupedIoPanel.tsx`; a `useUartTerminal` hook so
   `Workbench.tsx` only passes it through); theme tokens.
7. Browser test (§ 10.4); docs/SETTINGS.md, docs/changelog.txt; this document's status.

---

## 12. The shipped RS232 examples

`keyUartTx` (press KEY0 to send `A`, KEY1 to send `B`) with its `UART_Tx`, for the Default
board (`files.ts`, `tests/fixtures` — the DE1-SoC gets these, renamed to its port names,
`examples.ts`), DE10-Lite, Basys 3 and Nexys A7, VHDL and Verilog:

- `BAUD_RATE`'s default becomes `115_200` in `keyUartTx` and `UART_Tx` (D1). `UART_Tx_tb`
  sets its own baud (5 or 10 Mbaud) and is unchanged.
- The transmitter drives an output `UART_TXD` — the terminal's default pin, and what a real
  board's USB-UART bridge is wired to — and nothing else: the example no longer shows the
  line on an LED (the project owner's choice, once the terminal existed). With the terminal
  off GHDL leaves the output open with its usual extra-port warning, plus the hint of § 4.8;
  Icarus leaves it out of the port map silently.
- The header comment and the catalogue's three descriptions (`examples.ts`) say the baud and
  how to see it, each with that board's own button names: *turn on the RS232 terminal
  (Settings > Board & I/O), Start, press KEY0.* The HDL comments are ASCII, so a file copied
  into a tool that reads VHDL-93 strictly still compiles.

Opening either RS232 example (`usesTerminal` in the catalogue, `examples.ts`) turns the
setting on, as if the student had turned it on in Settings, and the console says so: *Turned
on the RS232 terminal (Settings › Board & I/O): this example talks to it.* A student who
turns it off again keeps it off until the next such example is opened. The catalogue's
descriptions and the files' header comments say it too.

`uartRxLeds` with its `UART_Rx` is the other direction, for the same boards and languages:
what the terminal sends arrives on `UART_RXD` and shows on the LEDs — bits 7..0 the last byte
(`A` lights `LEDR6` and `LEDR0`), bit 9 toggles at every byte so the same byte twice shows
too, bit 8 lights after a framing error. `UART_Rx` is the project owner's simple, readable
receiver, as written for teaching: two flip-flops on the line, the start bit checked in its
middle, every data bit sampled in its middle, `Valid` or `FrameError` at the middle of the
stop bit; the Verilog file is its line-by-line twin. Its states are named like `UART_Tx`'s,
so the waveform shows them by name in both languages. Off the terminal GHDL holds `UART_RXD`
at 0, which the receiver reads as framing errors (bit 8 lit); Icarus leaves it floating and
nothing happens. *UART Rx Testbench* (`UART_Rx_tb`, also copied with *UART Rx to LEDs*) sends
`A` and then `B` with a stop bit of 0 at 5 Mbaud, so both frames fit in a short waveform:
`Valid` after `A`, `FrameError` after `B`, and `Data` still `A` — it reports a *FAIL* line
otherwise.

On a Basys 3 or a Nexys A7 the header comments name the board's own USB-UART pin in its master
XDC (`RsTx`/`RsRx`, `UART_RXD_OUT`/`UART_TXD_IN`); the DE1-SoC and the DE10-Lite route the
pins to a GPIO header and a USB-UART adapter.
- This holds for a fresh copy of the example: copying an example into a project keeps a file
  of the same name the project already has (`examples.ts`), so an older copy stays at 9600.

Measured with the prototype models (§ 13): GHDL and Icarus both receive `A` and `B`, at the
same simulated instants to the picosecond. The integration tests (§ 10.2) run the Default
board's `keyUartTx` (`tests/fixtures`) through the whole path, at 115200 and, with its baud
changed to 9600, into framing errors, and `uartRxLeds`: `A` sent shows `01000001` with bit 9
lit, the same byte again only toggles bit 9, and three bytes leave the last, `0x55`, with
bit 9 lit again. The browser test pressed KEY0 and KEY1 on the Default board: `AB`, `41 42`.
Every board's own copies compile and elaborate in GHDL (VHDL-2008 and -93) and Icarus
(`-g2001`, `-g2005`, `-g2012`, `-Wall` without a warning).

---

## 13. Measured

Prototype models of § 5 in a standalone testbench, GHDL 6.0.0 (mcode) and the bundled Icarus
Verilog, Windows 11.

**Textbook echo** (434 cycles per bit, a 2-flop synchroniser, receiver straight into
transmitter, no FIFO):

| | GHDL | Icarus |
|---|---|---|
| `48 65 6C 6C 6F 0D 0A 00 FF 55 AA` echoed, one idle bit between frames | all 11, in order | all 11, in order |
| Same, frames back to back | every second byte lost | every second byte lost |
| Simulated time per real second (design alone, no board polling) | ≈ 0.05 s | ≈ 0.014 s |

The lost bytes are the design's, not the model's: its transmitter finishes its stop bit in the
very clock cycle the next byte completes. With the idle bit (D6) it keeps up.

**The shipped `keyUartTx`/`UART_Tx`**, a `UART_TXD` pin added, KEY0 then KEY1:

| Terminal / design baud | GHDL | Icarus |
|---|---|---|
| 9600 / 9600 | `A` at 1510.373 µs, `B` at 4531.013 µs | the same instants |
| 115200 / 115200 | `A` at 585.895 µs, `B` at 3589.175 µs | the same instants |
| 115200 / 9600 | six framing errors, no byte | the same |
| Simulated time per real second | ≈ 0.04 s | ≈ 0.007 s |
| Real time per character at 115200 / at 9600 | ≈ 2.4 ms / 28 ms | ≈ 14 ms / 160 ms |

**The models of § 5 as written**, around the textbook echo, queue `72 105 0 255` and a
receive limit of 3: GHDL 6 (`--std=08`) and Icarus 13 (`-g2001`, `-g2005`, `-g2009`,
`-g2012`) both acknowledge `4` and log `I`, `R 72`, `R 105`, `R 0`, `O` — the limit's third
frame, then `O`, then nothing.

GHDL and Icarus on Windows both end their text lines with CRLF (text mode); the parser
accepts both.

**The complete path**, measured by the integration tests (§ 10.2) after the code was written:
the page's `UART-SEND` through the session, the queue file, the model, the textbook echo,
the log and back as `UART-RECV`, on the full board testbench with its own polling. Eleven
bytes (`Hello`, CR LF, `00 FF 55 AA`) come back in 160–434 ms with GHDL and 184–319 ms with
Icarus, over several runs on Windows 11 — well inside the 3 s before the no-progress warning
(§ 4.5).

---

## 14. Not in this version

- Other baud rates, parity, 7 data bits, flow control (RTS/CTS), sending a break.
- RS232 voltage levels or inverted polarity.
- More than one terminal, or terminal pins defined by a board file.
- A timestamp per received byte; a history of sends; activity LEDs.
- SPI, I²C or other peripherals. The parts here another peripheral could reuse — a model in
  the generated testbench, a queue in, an acknowledgement and a log out, a sticky frame
  before `RUN` — are kept apart from the UART specifics, but no general peripheral layer is
  built before a second peripheral needs one.

---

## 15. Review log

**Round 1** (Codex, then the author's own pass):

- The queue is per run (`uart-in-N.txt`): a shared queue whose emptying failed on Windows
  could make a new run resend the old run's bytes.
- Acknowledgements moved out of the log into a one-number file (`uart-ack-N.txt`): they no
  longer grow the log, and a failed write is retried by the model without resending.
- A log append that fails is retried, then counted and reported (`L`), never silently lost.
- CRLF accepted (measured: Icarus on Windows writes it); unfinished lines bounded.
- The final read of a run that ended by itself happens in the exit callback, after the
  process closed its files; Stop reads what is there and never reads the old run again.
- UART polling no longer sits behind the board state's early returns.
- `UART-SENT` per send, no implied completion; `UART-REFUSED` for a refused send; ids must
  grow.
- The acknowledgement comes at the end of the stop bit, before the idle bit.
- Verilog drives the pin with nonblocking assignments; the coincidence of model and clock
  edges is described as it is, not denied.
- `UART-PINS` tells a testbench run (`unused`) from a missing pin (`absent`).
- Pin matching: exact first, then unique ignoring case; pins count as board ports when
  deciding a board design; the receive limit's off-by-one fixed.
- Simpler page: one no-progress warning, no send history, no activity LEDs, chunked
  rendering only if measured necessary; `pb-uart` registered for dragging.
- The page sends no `RESET` and no `RUN` during a run (checked in `Workbench.tsx`), so its
  run boundaries reduce to "the run ended"; the backend still handles both.
- The author chose 115200 over the examples' 9600; the shipped RS232 examples gain a
  `UART_TXD` pin and the new default (§ 12), measured with the prototype models.

**Round 2** (Codex, then the author's own pass, with the § 5 models compiled and run):

- The acknowledgement is written the moment the stop bit is over, before the idle bit, so a
  `$finish` in the idle bit cannot lose it; a failed write is retried on every pass.
- A log append that keeps failing warns once on the console, so not even the last frame or
  the `O` can go missing unnoticed. The Verilog logger and frame dispatch are written out in
  full, as compiled.
- The receive limit counts frames; ≤ 7 bytes each with CRLF.
- The acknowledgement is read whole (≤ 32 bytes) and must be one complete record moving
  forward; `seq` stays within a 32-bit integer.
- The queue is renamed with one attempt per poll, dirty until it succeeds — no synchronous
  sleep in the event loop. An overlong log line is dropped through its next `\n`.
- Verilog's receiver starts at `#1`, after the plusargs are read.
- Corrected: on a coincident clock edge GHDL's design samples the new level and Icarus's the
  old one — each always the same way; the difference is one clock cycle.
- The run boundary is one contract (§ 6.3): settings snapshot at `RUN`, `UART-PINS` from
  both start paths, the exit-callback drain behind the handle check, a bounded read on Stop,
  none on disconnect; UART state per run, since a Start can reuse a session.
- **One send at a time** (D11): no queue of sends on either side, no 4096-byte limit.
- Dropped: counting the pins as board ports. A design using the terminal always declares the
  board clock, so the existing board-design checks of backend and page see it as one.
- The pins in effect are validated whenever the board changes, not only in the dialog.
- Examples: the catalogue's descriptions, each board's names, fresh copies only (§ 12).
- Kept against Codex's advice to cut: the *Both* view and the line endings — the requirement
  names both views, and a line ending is what a command-reading design needs.

**Round 3** (Codex, readiness check; the § 5 text matched the compiled copies):

- A run number in `UART-PINS` and `UART-SEND`: a send meant for a replaced run is refused,
  never given to the next. Ids grow per connection, refused ones included. The settings and
  pins are part of the prepared plan, so `RESET` reuses them.
- `UART-PINS` is the one run boundary on the page too: the page switches when it arrives, not
  when it sends `RUN`, and the session reads the old run's files before the new run starts.
- Every last read is bounded (256 KiB of log), stays far inside the outgoing cap, and says
  when it cut something or failed.
- Cleanup removes only the paths the session recorded — a pattern would also match the
  student's own sources in the session directory.
- VHDL pins must be exactly `std_logic`/`std_ulogic`; invalid saved pins make Start send a
  bare `{"enabled":false}` instead of being refused; the off-hint applies only where GHDL
  already warns.
- `L` counts events (frames and markers); the console warning is best effort; a count shown
  can be lower than what went out, never higher.
- The terminal's state lives in the page's terminal hook, not the panel, so hiding or
  collapsing keeps it; items, the counter, trimming and CRLF pairing across run separators
  defined; `busy` has its own line; the line ending counts toward 1024 bytes; an
  ending-only send is allowed.
- Recorded, not changed: a malformed `RUN` during a run behaves as before; the page never
  sends a `RUN` during a run.

**The project owner's UI proposal** (between rounds 3 and 4): the panel becomes *RS232
Serial* with a status row, a full-width view switch, *Both* as the ASCII pane above the HEX
pane, a *Framing errors* row, the `ASCII | HEX` send mode and *Clear receive* (§ 4.2). The
owner added that the **Rx/Tx signal mapping is set in the `•••` menu** (§ 4.6); the menu
shows the mapping in effect. Rx and Tx are always the design's (D9).

**Round 4** (Codex, final consistency check, "not ready" on precision, no design change):

- `UART-PINS` follows the run's own snapshot of the settings (`RESET` reuses the plan's).
- Invalid saved pins: defaults fill what is missing, the panel keeps the error, Start sends a
  bare `{"enabled":false}`; valid names with the terminal off travel separately
  (`uartHint`) to GHDL's existing extra-port warning.
- The UART paths are recorded before spawning and kept after the run; a source may not take
  one of their names (`sourceNames.ts`).
- The last read: unread data only, missing files empty, one `LOG` for a cut, an incomplete
  record or a failed read; a last `UART-SENT` may come from it; the socket-cap claim
  qualified.
- `UART-SEND`'s checks in order; an id is used up even when refused; run numbers 1–15 digits.
- The page state's parts and lifetimes listed (§ 4.3); a placeholder for a missing tx pin;
  `busy`'s wording covers a run that has sent all it may.
- Corrected: the runtime detaches a killed simulator's output listeners (`runtime.ts`), so
  none of its last lines reach the console; that note is gone. Tests: run numbers, items
  independent of how frames split them, the 4096-item split, current labels.

**Round 5** (Codex, a short final check of the UI section and round 4; no design change):
the status table for every pin combination and run state, with the running run's names; the
status line's priority; wire names (`IDLE`, `F`, `X`, `L`) beside the screen's; where `FULL`
shows and that *Clear receive* keeps it in the status row; saved pins — defaults for missing
or malformed ones, board-dependent errors kept and shown; the menu's keyboard and *Line
ending* as radio items; *Use defaults* changes the draft only. With that the plan is final;
the code gets its own review rounds.

**Browser test** (Chrome, the Default board, `keyUartTx` and the textbook echo, both themes):
a design that sends zeros without pause made the card as wide as one line of them, and the
board scaled every panel down to fit; the card's width is now contained, and the panes draw a
run of bytes as one element. The menu shows Rx and Tx on separate lines, so it never needs a
horizontal scrollbar. The framing-error hint has a line of its own under the row.

**Code review, round 1** (Codex, 15 findings; the author's dispositions):

- Fixed: the terminal's files are opened non-blocking and without following a link where
  the system has the flags, and only a regular file is read; a `UART` body over 512
  characters is refused unread, so no refusal quotes megabytes; a VHDL port's position is
  worked out only when a message names it; received bytes are drawn at most every 100 ms and
  the panes are memoised, so a flood does not render the Workbench at every poll; the text
  being typed survives collapsing the card; `FULL` is a red line in both panes, as § 4.3
  says, besides the status row; the view and send-mode switches are one Tab stop each, the
  arrow keys choosing; the dialog gives the focus back to `•••`; trimming no longer counts its
  own notice; the panes follow every change of the items, not their count; the page clock
  stops once the done line has gone.
- Not changed: a retired run's file recreated by its dying simulator goes with the session
  directory (§ 7.2 already says so); a superseded socket's close handler is older than the
  terminal and affects the whole board run, a fix of its own; disk-full errors in Icarus's
  `$fwrite` are not checked (the board's own output file is not either); VHDL extended
  identifiers and selected type names are the existing port parser's, and a wrong match ends
  in a GHDL error, not a wrong run; other inline verbs ignore a body too, and the page trusts
  its server's frame sizes.

**Code review, round 2** (Codex, 5 findings, all fixed): a VHDL extended identifier
(`\TX\`) is no candidate for a pin, since the port parser reads it as `TX`, which names
another port (this corrects round 1's reason: it could connect the wrong port, not only fail);
a run's files are only those of the pins with a model, so a testbench run reads and removes no
file a testbench may write under such a name; every start counts toward the run number, the
terminal on or not, as § 3 says; the panes follow the bottom when *Both* halves their height;
the menu shows the mapping in effect — the running run's, else the next Start's — and the
status row already says when they differ.

**Code review, round 3** (Codex, 4 findings, all fixed): the queue's temporary file is removed
and created new (`wx`) at each write, so nothing left at its path is opened for writing; a
word anywhere inside an extended identifier (`\Other UART_TXD\`) is no candidate either
(`inExtendedIdentifier`, `vhdlPorts.ts`); a testbench run removes the retired runs' files
before its simulator is spawned, as a board run does; the card's width rules apply to the
expanded card only, not to its collapsed button.

**Code review, round 4** (Codex, verification of round 3): the fixes hold. Its two findings,
not changed: an extended identifier that itself contains `;` or `--`
(`\Other; UART_TXD\`) can still mislead the backward scan. No student design names a port
so, the worst outcome is a refused Start or an amber *not in your design*, never a wrong run,
and covering it needs a full VHDL lexer for the port clause. With that the code review loops
are closed.

**The examples, and the owner's second proposal** (after the first commit): *Key to UART Tx*
sends to the terminal only; *UART Rx to LEDs* and *UART Rx Testbench* are new; opening an RS232
example turns the terminal on (§ 12). The owner asked for a simple, educational receiver and
gave its VHDL, which `UART_Rx` now is (only start values added on its three outputs, so the
LEDs read 0, not unknown, before the first byte); asked that the review loops not
over-engineer the code; and gave the Both view as a table (§ 4.3). The code follows the
team's clean-code rules: small functions, one job a file, named constants, comments for intent.

**Review of the examples** (Codex, 6 findings; the code-review skill, 6 more; the owner's
guidance against over-engineering applied):

- Fixed: the per-board header comments name the board's own USB-UART pins; a project whose
  terminal is mapped to other pins than the examples' gets a console line with a link,
  *Use UART_RXD and UART_TXD*, when such an example is opened; a send that could not go out
  keeps its text in the field; a testbench of `UART_Rx` now runs in the integration tests,
  besides the LEDs example.
- Not changed, as over-engineering for a teaching receiver the terminal drives cleanly: a
  break released after a framing error can read as a byte `00` (the terminal never sends a
  break; the owner's receiver waits for a low level, as textbooks do); clock-to-baud ratios
  far below 50 MHz / 115200; the queue's rename with the stimulus file's 50 synchronous
  retries (round 2 chose one attempt per poll; Windows sends complete in the measured times);
  counting the pins as board ports for a design with no clock (round 2 dropped it); a killed
  run's files recreated after cleanup (round 1: they go with the session directory); tying an
  extra `UART_RXD` high with the terminal off (opening the example turns the terminal on).
- Not changed, older than the terminal: a custom board of the Default shape with another
  clock gets the examples' 50 MHz constants, as it gets every other example's.

**Review of the table and the receiver** (Codex, 5 findings, told not to over-engineer): fixed
— the *Use UART_RXD and UART_TXD* link changes only the pins of the project as it is when
clicked; both `UART_Rx_tb` count the `Valid` and `FrameError` pulses and check one of each;
a red cell of the table has the same tooltip as in the other views; the status line stays one
line, cut short, its tooltip holding all of it. Not changed: when trimming cuts through a run,
the table's rows regroup and are drawn again (the bytes stay; only a reader scrolled far up
can lose their place).

**Clean-code review** (Codex against the team's rules in `temp/clean_code.md`, 15 findings,
all applied, none adding a layer): the session's `endUart(read)` flag became `finishUart()` and
`retireUart()`; the run's files no longer start the terminal as a side effect, and refusals in
`settingsForRun` return at once; `handleUartSend` reads a named `isCurrentRun`; `UartRun` keeps
no second copy of a send's progress; the card hands over the bytes it already checked instead
of encoding them twice; one set of send-mode and line-ending types, the project's, with a typed
menu; a table cell says what kind of error it is; the ASCII view's line breaks need no flag
argument; the client's `UART` frame is a pure function, and the call that may tell the page the
backend is too old says so in its name; `captureRunSettings` names what it does; descriptive
names, a named constant, a comment that no longer repeats constants, short lines in the menu.
The author's own find: `useUartTerminal`, one function with five jobs, is now three hooks —
`useUartReceived` (the data and the marked byte), `useUartSends` (the send and its clock), and
`useUartTerminal` composing them with the settings and the run.
