# Completing a module instance in the Verilog editor

Status: implemented on `main` (2026-12-14).

## 1. Goal

The help a student has for a VHDL port map (`impl_portmap_completion.md`), for Verilog. The editor
writes the left side from the module; the right side is empty, to type or to choose from a list.
Nothing is connected automatically.

```verilog
    half_adder                            // typed; Enter in the list gives:

    half_adder u1 (
        .a    (),
        .b    (),
        .sum  (),
        .cout ()
    );
```

It matters more here than in VHDL. GHDL refuses an input without a signal, a misspelled name and a
wrong width. Icarus runs all three, with a warning at most, and the student sees a wrong result. So
the list also tells what is wrong with a value while it is typed (§ 7).

## 2. One reader

`instanceCompletion/moduleInstance.ts`: the module, the instance's name, its `#( … )` and its `( … )`, and
where each value is. Writing, Tab and the list read it from there, on each key; there is no snippet session, so
all works in an instance written by hand and after an undo.

- An instance stands straight in a module or a generate block (`moduleLevel.ts`): in an `always` or `initial`
  block, a function or a task nothing is offered.
- Structure is read from the blanked `code`, so a comment, a string or an inactive `` `ifdef `` branch is not read.
- Unfinished text is the rule, not the exception: a missing comma, a missing `)` of a value (`.a (x⏎.b ()`),
  or of the list. A `)` on a line of its own is the list's. The statement's `;` ends what is read.
- Connections by position (`half_adder u1 (x, y);`) are the student's choice: nothing is offered there.

## 3. The module

`projectModules.ts`: the Verilog files compiled with this one, and this file. Names are case-sensitive, as in
Verilog. A module in two files is offered from each, and no list opens in its values, since the text does
not say which was meant. A module whose header cannot be read in full is not offered, nor one without ports, such as a testbench, nor
the module inside itself.

## 4. Writing

`instanceOffer.ts`, `instanceText.ts`. After the module's name, the instance's name, or inside an empty `( )`.

- *Ports of x* comes first; *Parameters and ports of x* second, when the module has parameters. Most
  instances keep the defaults, and an empty `.WIDTH ()` is the default too (measured). After `#` or `#(` the
  parameters are meant, and it is the only option.
- The instance's name, when missing, is `u1`, or the first free number. Verilog demands one.
- `;` is added unless one follows. Nothing is written over a comment or a connection.
- Enter or Tab accepts; one native edit, so one Ctrl+Z.

## 5. Tab

`instanceValues.ts`, with the rules of `impl_portmap_completion.md` § 5, shared in `codeCompletion/valueForm.ts`: Tab goes to the next value, from
the parameters on to the ports, and past `);` after the last. Elsewhere it indents.

## 6. What fits

`connectionOffer.ts`, `connections.ts`, `moduleNames.ts`, `bitWidth.ts`.

- **Names** of this module and the generate blocks around the instance, declared above it: Icarus refuses a name used before its
  declaration.
- **An input** takes nets, variables (`reg`, `integer`), the module's inputs and `inout`s, constants with a size, and
  an `output reg`, which the module may read. Its plain outputs are legal but seldom meant.
- **An output** drives a net: a `wire` or a plain `output` of the module. Never a `reg`, which is an error, also when it
  is declared in two lines (`output q; reg q;`). Never an input of the module: Icarus says nothing, and
  both drive it. An `inout` port is as an output.
- **The same width.** The instance's own parameters set the widths of its ports, by name or by position, worked
  out with the constants around the instance; `.W(N+1)` too. A width that is not sure is not told, and any vector is offered
  (`knownConstants.ts`): Icarus has rules of its own for a sum where every number has a size.
- **Parts of a longer vector:** each bit for a port of one bit, and groups for a shorter vector, in the vector's own direction.
- **Fixed values** with their size, `1'b0`, `1'b1`, `4'd0`: a plain `1` has 32 bits, and Icarus warns of the width.
- **Not twice in one instance.** A net that another output of the same instance drives is not offered: two outputs on one wire are legal, and
  make it `x`. Only `inout` ports may share one. Drivers elsewhere are the design check's to find.
- **A parameter** takes constants only: a signal is an error, and a `genvar` has a value only inside its loop.

## 7. What is told

`connectionNotes.ts`, in the popup:

| Place | Text |
|---|---|
| An empty input | An input must be connected. Left empty, `a` has no value (`z`). |
| An empty output | `cout` may be left empty when nothing uses it. |
| An empty parameter | Left empty, `WIDTH` keeps its default, `8`. |
| Nothing declared fits | No signal here fits `q`. Declare `wire [7:0] q;` above the instance first. |
| A name not declared | `sumx` is not declared above. Verilog may then make a wire of 1 bit of it: … |
| A `reg` on an output | `r` is a `reg`. What `sum` drives must be a `wire`. |
| An input on an output | `clk` is an input of this module, so `sum` must not drive it. |
| A wire driven by two outputs of the instance | `w` gets its value from `sum` already. Connect `cout` to another wire. |
| Another width, also with the parts to choose from below it | `two` is `wire [1:0]`, 2 bits, but `nibble` has 4 bits. |

The messages of a run were wrong in two places, and were corrected (`verilogMistakes/instanceOutput.ts`, `messageRules.ts`):

- A `reg` on an output: "drive it inside an `always` block, or declare it as `wire`". The first half does not help here. Now:
  *`r` is a `reg`, but it gets its value from `sum` of `half_adder`. Declare it as a `wire` instead.* The same for an `inout`.
- An empty `.en()`: "Add `.en(...)`", which is there already. Now: *Write a signal between the parentheses of `.en()`.*

## 8. Measured with Icarus 13.0

Default generation, `-Wall`, as HDLBoard runs it.

- **Nothing is said:** an output connected to an input of the module; an empty output; `#()` and `.W()`.
- **A warning, and it runs:** an empty or missing input; a name not declared (a new wire of 1 bit); another width; a plain `1` or a
  `localparam` without a size (32 bits).
- **A sum of numbers that all have a size:** `parameter N = 2'd3 + 2'd1` is 4, and `[W+W:0]` with a `W` of 4 bits wraps.
- **An error:** a name declared further down; a `reg` on an output or an `inout`; a signal for a parameter; a slice the
  wrong way round; an instance without a name, or in an `always` block.

How it was checked, with scripts that ran this code and Icarus on the same text:

- Every option was chosen in turn, for eight modules in four kinds of surroundings, and each result compiled (over 2300
  runs): no error, and no warning about a width.
- The width told was compared with the one Icarus worked out, for 24 parameter lists, 17 ways to set them and 24 ranges (over 3000 that
  it tells): none differed.
- The caret was put at every place of 370 Verilog sources, with the rest of the file and without it: nothing a student
  had written was lost, and the list opened only in module instances.

## 9. Not done, and why

- **Module names while they are typed.** The list opens on the whole name. A name can start any statement.
- **The ports left of a list begun by hand.**
- **Declaring the wires** for the student. The note says what to write.
- **An expression, a concatenation or a hierarchical name.** Typed by hand; the popup stays away.
- **SystemVerilog** (`.clk`, `.*`, `logic` on an output): HDLBoard runs `.v` files as Verilog-2005.

## 10. Review log

- **Round 0 (Codex, design).** Accepted: ports only by default, parameters as a second option or after `#(`; direction
  and storage as separate facts; the widths of the instance, not of the module; scoped names; parts in the vector's own
  direction; the words for a `reg`; nothing written where something is connected by position. Accepted and kept out: completing a name from its first letters.
- **Round 1 (Codex, code).** Ten findings, all accepted: a string by position, and a branch of an inactive `` `ifdef ``, were deleted;
  Tab selected two values in one pair of brackets; a name with `[` in it stopped the advice; a wire that another output of the instance
  drives was offered; a wrong width after a sum of numbers with sizes; a `genvar` offered outside its loop; the list opened in a `for` loop
  of an `initial` block, and after parameters without their `)`; the note said to declare a name that was declared.
- **Round 2 (Codex, code).** Six findings, all accepted: an output on `led[SUM]`, with a constant index, was not seen as driving that bit; parameters
  written into an instance without a name left it without one; the name of a `function integer` was offered as a signal; a
  `localparam integer` was not offered for a parameter; the note could propose a name already used; the message about an empty
  `.a()` was the old one when another statement stood first on the line.
- **Round 3 (Codex, code).** Seven findings, all accepted: an `inout` was offered the wire of an output; the module itself was offered inside
  itself; a module without ports was; a `localparam integer K = 4'd2` counted as 4 bits, not 32; a choice in front of the next
  connection wrote the missing `)` but not the missing comma; a gate on a `reg` got the advice for an `assign`; the message about an empty
  `.a()` in the second of two instances on one line.
- **Round 4 (Codex, code).** Accepted: in `.b(.sum(y))`, with `),` missing, Tab selected `.sum(y)`; an output on `led[i]` was not seen
  as driving `led`; the note said that all of a wire was driven when one bit was; the list opened in an instance of the module itself.
  Rejected: not telling a width that follows a parameter of the module the instance is in, because that one may be set from outside too. Its default is
  what the student sees, and without it vectors of every width would be offered.
- **Round 5 (Codex, code).** Four findings, all accepted: Tab selected `x.sum(y)`, two connections with `),` missing; an output on `(led[0])` or
  `{c, led[0]}` was not seen as driving it; a choice did not write a missing comma after a `)` that is there; parameters and a second list
  of ports were written in front of connections whose `(` is missing.
- **Own check.** One instance with characters taken out or put in, in 24 000 ways: nothing lost, no crash, and Tab never selected two values.
- **Round 6 (Codex, code).** Four findings, all accepted: behind a connection without its dot, what the other outputs drive was not seen; a list was
  written in empty brackets in front of connections outside them; a name on the next line was left over; the message about an empty place
  in `u1 (x, , s, c)` said to add `.b(...)`, which cannot be mixed with it.
- **Round 7 (Codex, code).** Seven findings, all accepted: a space typed in a value forgot the choice made with the arrow keys, in VHDL too
  (made by sharing the code); outputs without their dot or their `)` did not count as drivers; a name alone on the next line, and connections after `();`,
  were left over; a `defparam` was not seen; an empty `.a()` beside an instance by position got the wrong words.
- **Round 8 (Codex, code).** Five findings, all accepted: what drives a wire was read with a pattern of its own, which stopped at a `)` in an index (it
  uses the one reader now); a string in front of a missing `)` was not seen; Tab went past the instance from in front of a connection without its dot; the
  message about an empty input, with nested brackets in the parameters, or with a named and a positional instance on one line.
- **Round 9 (Codex, code).** Asked what stands in the way of a commit: three findings and two smaller ones, all accepted. `LEDR[8:1]` was not offered when `LEDR[0]`
  was taken, and the note said to declare a wire; connections by position whose `(` is missing were left over (one rule now: only a new statement or
  nothing may follow the instance); a parameter without its dot was skipped by Tab, and the width was told as if it were not there.
- **Round 10 (Codex, code).** Two findings, both accepted: Icarus reports an instance with `#( … )` on the line of its name, below the module's, so an empty input in
  the layout the popup writes got the wrong advice (five cases with parameters added, from Icarus's own output); the width was told with a first parameter
  without its dot (now also with `WIDTH = 4` and a misspelled name).
- **Round 11 (Codex, code).** One finding and a smaller one accepted: `.WIDTH(3'd8)`, which is 0 and has no sign, was told as 2 bits; a list was written in front of a `,` that
  goes on with the student's own. Not taken: "high impedance" in place of "its value is unknown" in the message about an empty input: unknown is what the student sees in the results.
- **Round 12 (Codex, code).** One finding accepted: an output below a `;` typed for a `,`, or without its `(`, did not count as a driver. Not taken: adding the `;` the
  student has left out behind ports written already, when only the parameters are asked for; Icarus reports it.
- **Round 13 (Codex, code).** One finding, accepted: with one `)` too many, `.a(x)),`, Tab went past the connections behind it, and a list was written in front of
  connections by position. A `,` behind the instance means another one only with a name and a `(`.
- **Own check after round 13: every typo of one character.** Each `.`, `,`, `;`, `(`, `)` and `#` in twelve ordinary instances left out, doubled or typed as another, with and
  without an empty value, and the caret everywhere: 470 000 places. No text left over, and Tab never left the instance. Corrected: a width told with `#(3 4)`. Left as it is: a `;` typed for a `.`
  (`;cout (c)`), or a `.` for a `(`, hides what that output drives; with a `(` typed for a `)`, Tab may land one connection further on.
- **Round 14 (Codex, code).** Nothing in the way of a commit. One small point, corrected: behind a bit outside its range, `led[0]` of `led[9:2]`, a part could start outside it too.
