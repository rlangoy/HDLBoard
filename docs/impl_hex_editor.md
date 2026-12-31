# HEX editor and memory files

The guide for students is [MEMORY_FILES.md](MEMORY_FILES.md); this page is about how it is built.

GitHub issue #54. A student who builds a CPU, a ROM or a lookup table puts its bytes in a
memory file (`program.hex`), edits them in a HEX editor, and loads them with one line. In VHDL the bytes
come from the package that *Generate HDL* makes (§ 4), in Verilog from the file:

```vhdl
signal program_mem : program_mem_t := PROGRAM_DATA;
```
```verilog
$readmemh("program.hex", program_mem);
```

The path is **New File → Memory → type bytes → Generate HDL → paste → Start**: no settings, no
file paths.

## 1. What other tools do

| Source | What it does | What HDLBoard takes |
|---|---|---|
| VS Code Hex Editor | Inserts by default, with a mode switch; data inspector; go to offset | The value of the byte, and go to address. Not insert: in a memory it moves every later address |
| HexEd.it | Editable grid, undo, Intel HEX | The same |
| Quartus Memory Editor | Asks for the number of words when a file is made | A memory has a size, asked for once |
| W3C ARIA grid pattern | Arrows, Home/End, Ctrl+Home/End, PageUp/PageDown, one tab stop | The keyboard |

The mockup in the issue differs in two ways. A byte is edited with one click, not two. There are no
Open and Save buttons: Upload File and Save project do that for every file.

## 2. The editor

- Address, bytes, characters. 16 bytes to a row, 00 to 0F, with a gap between 07 and 08, when the editor is wide
  enough; 8 to a row when it is not (`rowLayout.ts`). The width that counts is the editor's, not the screen's: it
  changes when a pane is dragged. The 16 cells are a little narrower, so that they fit beside the board on a
  1920-pixel screen at 125 %. Home, End and the arrows follow the rows on the screen. The generated package keeps
  8 values per line in either view, or a wider window would make it out of date.
- The ASCII column is edited too, for text such as a UART message. Click a character and type: each key writes
  one byte. The column that is typed in has the framed cursor; the other marks the same byte. Ctrl+Space
  switches column. Backspace takes back the last character. Copy and paste are text there: `41` pastes as `34 31`.
  A character outside ASCII (`æ`) is refused, and bytes that are not text are not copied as dots.
  After a key that waits for a letter (`^`, `~`, `´` on a Norwegian keyboard) the browser does not tell which
  character is meant, so nothing is written and the editor gives the hex bytes to type.
- Click a byte and type. Two digits overwrite it and move on; Enter accepts a single digit; Escape
  cancels it. A character that is no hex digit is explained, not ignored.
- Shift or dragging selects. Ctrl+C copies hex text. Ctrl+V overwrites from the selection on, and
  goes in whole or not at all. Delete writes `00`. Ctrl+Z and Ctrl+Y undo and redo, per file, also
  after looking at another file.
- Status bar: go to an address, the byte in hex, decimal, binary and as a character, and the size.
- Size: 1 to 65,536 bytes. Growing adds `00`; shrinking asks first when it drops other bytes. The size
  is written in the HDL code, so the editor says to copy the code again.
- Only the rows in view are drawn. The grid keeps the focus and names the current byte with
  `aria-activedescendant`, since a focused cell would disappear when scrolled away.

## 3. The file

Text in `VhdlFile.content`, folder kind `memory`; on disk in the source folder like other files.
Written as **RAW HEX**: two capital digits per line. Read more freely: several bytes on a line, blank
lines, one digit, CRLF. The text is rewritten only when a byte is edited.

- The file starts with its first byte, not with an empty line. IEEE 1364-2005 § 17.2.9 counts a line break as
  white space between numbers, so `$readmemh` accepts an empty first line, with LF or CRLF (tried in Icarus), but has
  no use for it. A byte order mark is another matter: Icarus refuses the file and leaves the memory `x`. When the
  file is plain bytes a run sends neither, as it writes the bytes anew (§ 5); any other file goes as it is.
- **Intel HEX** is recognised and converted when the student asks (`intelHex.ts`), never silently.
- Anything else (comments, `@address`, 16-bit words) is shown as text, with the first line that is
  not a byte. `$readmemh` may still read it, so a run sends it unchanged.

A `.hex` file cannot be renamed to an HDL file or the other way, and is never the top file.

## 4. Generate HDL

`program.hex` gives `program_mem`, `program_mem_t`, `program_pkg` and `PROGRAM_DATA`.

| Choice | Works in |
|---|---|
| Create VHDL memory package | Simulation and FPGA |
| Copy Verilog `$readmemh` code | Simulation and FPGA |

Neither choice changes the student's own code, which is easy to miss. So each opens a dialog that says what was
done and what is left: `PasteVerilogDialog.tsx` shows the copied code and the steps to paste it,
`PastePackageDialog.tsx` the two lines that use the package, and where each goes.

Quartus does not read a file with TEXTIO, so the package is the VHDL way to the board. It is a copy:
when the bytes change the editor says that it is out of date, with *Update*. A file of the same name
that HDLBoard did not write is never changed.

There is no choice that copies a VHDL `load_hex` function: it works in simulation only, and is hard to use for
a beginner. Code that has such a function still runs (`tests/fixtures/memory/load_hex.vhd`). It can be
short because a run sends one byte per line (§ 5).

## 5. A run

- `filesForRun` sends the memory files with every run, in either language. `memoryTextForRun` writes one
  byte per line.
- What reads code gets `sourceFilesOf(files)`: the checks before a run, the waveform's
  declarations, the synthesis check's targets. A changed memory file still makes a cached synthesis
  answer old, and still counts as changed code for the waveform.
- The server (`engines/memoryFiles.ts`) splits them from the sources, so no compiler gets them as an
  argument. The session folder outlives a run, so each run first removes the last run's `.hex` files:
  a deleted file must not load. This is done in the serialized prepare step.
- The synthesis check's own folder gets a copy.
- At Start, a console line names a `.hex` file the code reads and the project lacks
  (`missingMemory.ts`): Icarus only warns and then simulates an empty memory.

## 6. Limits

65,536 bytes: GHDL 6.0.0 on Windows loads that in about 4 s with `load_hex` and 0.3 s as a package.
Not in this version: insert and delete in the middle, find, 16- and 32-bit words, `.mif`, and the memory's contents during a run.

## 7. Example and tests

*ROM to LEDs*, in both languages and for every board with examples: the switches choose an address of
`pattern.hex`, the LEDs show the byte. The VHDL one uses the package, `pattern_pkg.vhd`, which comes
with it; a test keeps that file equal to what *Generate HDL* writes.

The generated code is stored in `tests/fixtures/memory/` and `tests/fixtures/vhdl/pattern_pkg.vhd`. A unit test keeps it equal to what the
generator writes (`generatedCode.test.ts`), and the server's `integration/memoryFiles.test.ts` compiles
and runs it in GHDL and Icarus. Quartus has not been run on it.

## 8. Review log

- Plan, round 1 (Codex): one paste block instead of three; a package for the FPGA; one byte per line
  in a run instead of a parser in the student's code.
- Plan, round 2 (Codex): `.hex` must not reach the synthesis targets or the waveform's sources; stale
  size after a resize; remove old files inside the serialized step; no split controls for a memory file.
- Code, round 1 (Codex): undo no longer reaches past a file replaced from outside; Intel HEX that is cut or
  joined is refused; histories of deleted files are dropped; `tb.hex` gives `data_tb_pkg.vhd`, since a project
  refuses `tb_` files; no `aria-activedescendant` for a row that is not drawn. Not taken: the `@@FILE` framing of a
  RUN (older, own session only), and a check result that stays until the next Start after a byte changes.
- Code, round 2 (Codex): typing starts at the selection's first byte, like paste; Intel HEX records that
  disagree are refused; a rename in case only keeps the package; comments and messages name no missing file.
- ASCII column (Codex): Backspace after the last byte takes back that byte; keys that wait for a letter;
  AltGr only for characters; the column typed in is scrolled into view; copied text also carries its exact
  bytes, since the clipboard may change line breaks.
- 16 bytes to a row, and a clean-code review of the whole feature (Codex, `temp/clean_code.md`): the package's
  state is told in one place; undo steps no longer return when a replaced file gets its old text back; an Intel HEX end,
  base or start record of a wrong length is refused; only a drag that began on a byte selects; the synthesis tests ask
  for a successful check. Not taken: looking for `.hex` names only in `$readmemh`, `load_hex` and file opens
  (`missingMemory.ts`), since a student's function can have any name, and a constant may hold the file's.
- Chrome: `useScrollMetrics` stopped listening in development (StrictMode), which left the grid blank after a scroll;
  the *out of date* line moved below the grid, where it does not move the bytes; Enter in Size
  no longer answers the question it opens.
