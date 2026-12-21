# Editor Diagnostics — Advice on range and type errors

> Licensed under the [GNU General Public License v2.0](../LICENSE).

**Status: built 2026-11-14; § 1.3 and its advice 2026-12-01.** It extends the advice of
[`editor_diagnostics_improvement_plan.md`](editor_diagnostics_improvement_plan.md) (*the
advice plan*), whose § 4.12 left run-time messages without advice, to the two kinds of
mistake a beginner makes most after syntax: a value outside its range, and a value of
the wrong type. Every message below was produced by **GHDL 6.0.0**, both the Windows
app's bundled `ghdl.exe` and the winget build, which printed identical text, with the
backend's flags (§ 1).

## 1. What was measured

`tools/ghdl-range-corpus.mjs` runs 61 small designs the way the backend runs a portless
design: `ghdl -a --std=08 <file>`, `-e`, `-r`, bare file names, the file's directory as
cwd. It keeps the text the browser gets about the step that failed, and writes
`src/components/workbench/rangeAndType.corpus.ts`:

```
node tools/ghdl-range-corpus.mjs capture --ghdl ghdl > ghdl-6.json
node tools/ghdl-range-corpus.mjs generate ghdl-6.json          # --check: only compare
```

The cases are the five student examples of `GHDL-tests/range-checks.hdlboard.json`
(kept as written, hint comments included), 20 more run-time mistakes and 36 analysis
mistakes. `rangeAndType.golden.test.ts` holds what the student reads for each one.

### 1.1 Three facts the measurement showed

1. **A run's failed check goes to stdout, not stderr.** The backend forwards stdout one
   line per `LOG` frame; the `ERROR runtime` frame only says that the simulation exited.
   Each `LOG` line is parsed alone, so anything spread over lines was lost.
2. **`overflow detected` names no place.** Its line is the first frame of the backtrace
   printed under it:

   ```
   ghdl:error: overflow detected
     instance: /slice_bounds/P0
     from: process work.slice_bounds(test).P0 at slice_bounds.vhd:14
     from: [unknown caller]
     from: process work.slice_bounds(test).P0 at slice_bounds.vhd:12
   ghdl:error: simulation failed
   ```

   Together with fact 1, this is why `slice_bounds.vhd` showed no marker at all.
3. **A successful analysis prints its warnings to nobody.** GHDL warns
   `value constraints don't match target ones [-Wruntime-error]` at analysis, but the
   backend sends `-a`'s output only when it fails. The advice therefore reads the
   failing line and its declarations itself; it never relies on those warnings.

### 1.2 GHDL's words

| GHDL says | Mistakes behind it in the corpus |
|---|---|
| `bound check failure at f.vhd:11` | integer range passed (+1, −1), `natural` below 0, vectors of different lengths (`a`, `a & b`, `u + 1`, `to_unsigned(5, 8)`, a slice), slice starting below 0, `'succ` of the last value, a function's return value, `to_integer` into a range |
| `overflow detected` + backtrace | slice past the top, slice in the wrong direction (`v(0 to hi)` of a `downto` vector), 32-bit integer overflow |
| `index (8) out of bounds (7 downto 0) at f.vhd:15` | index past the end (variable, loop, `to_integer(addr)`) |
| `division by 0` | division by zero: **no place at all**, so nothing can be marked |
| `can't match "count" with type array type "STD_ULOGIC_VECTOR"` | integer, `unsigned`, `std_logic` … where a `std_logic_vector` is needed (GHDL names the base type, which the student never wrote) |
| `no function declarations for operator "="` | `led <= (a = b)` (a condition as a bit), `sw = 5` (a vector compared with a number) |
| `no function declarations for operator "+"` | arithmetic on `std_logic_vector`, and every mistake of § 1.3 |
| `direction of the range mismatch` (analysis) | a slice with constant ends in the wrong direction, `a(0 to 3)` of a `downto` vector |
| `string length does not match that of anonymous integer subtype defined at …` | a start value with the wrong number of bits |
| `actual constraints don't match formal ones` | a port map connecting 8 bits to a 4-bit port |

### 1.3 `no function declarations for operator` (2026-12-01)

`LEDR <= test ror 1;`, with `test` a `bit_vector`, gives `no function declarations for
operator "ror"`. There is a `ror` for `bit_vector`; none gives a `std_logic_vector`.
VHDL picks an operator by its result too, and GHDL prints this one message whether the
operands or the target rule every version out.

Measured with `--std=08`: every binary operator `and or nand nor xor xnor + - * / mod
rem ** sll srl sla sra rol ror = /= < <= > >= ?= &` with every pair of `std_logic_vector`,
`unsigned`, `signed`, `bit_vector`, `integer`, `std_logic`, `bit`, `boolean` and a literal,
and the unary operators, assigned to each of the eight types: 24 640 statements. Of the 23 885 that fail, 23 871
fail with this message, always exactly one per statement. With more than one operator
(`sw and (bv ror 1)`) GHDL names the outermost. The conversions that make them compile:

| The value is | and the target | Write | For |
|---|---|---|---|
| `bit_vector` | `std_logic_vector` | `to_stdlogicvector(…)` | `and` … `xnor`, `not`, all six shifts, `&` |
| `std_logic_vector` | `bit_vector` | `to_bitvector(…)` | the same, without `sla` and `sra`, which it does not have |
| `bit` / `std_logic` | the other | `to_stdulogic(…)` / `to_bit(…)` | `and` … `xnor`, `not` |
| `unsigned`, `signed` | `std_logic_vector` | `std_logic_vector(…)` | all of the above, `+ - * / mod rem`; `-` and `abs` in front of a `signed` |
| `std_logic_vector` | `unsigned`, `signed` | `unsigned(…)`, `signed(…)` | `and` … `xnor`, `not`, the four shifts, `&` |
| `unsigned`, `signed` | `integer` | `to_integer(…)` | message only: the result may already have wrapped (vectors without the operator: § 1.4) |

Wrapping the whole value is not enough when:

- **The operands differ.** `sw and bv` has no type; the odd one is converted:
  `sw and to_stdlogicvector(bv)`.
- **A bit vector is calculated with.** `bit_vector` and `std_logic_vector` have no
  arithmetic: `std_logic_vector(unsigned(sw) + 1)`. `unsigned(bv)` is *not* allowed
  ("conversion allowed only between closely related types"), so a `bit_vector` needs
  `unsigned(to_stdlogicvector(bv))`. The advice used to suggest `unsigned(bv) + 1`,
  `bv = 5` and `to_integer(unsigned(bv))`; none of them compiles.
- **The number of places is not an `integer`.** `leds <= "0000000001" rol sw;` needs
  `rol to_integer(unsigned(sw))` (an `unsigned` or a `signed` only `to_integer`). A
  string literal in front of the shift takes its type from the target. It cannot be a
  `std_logic_vector` in `sla` or `sra`, so those get no advice with a literal.
- **A cast gets a value whose type depends on its use.** `unsigned(a & b)` is ambiguous
  once the design has an array of vectors, for `a & b` may be one of those;
  `signed(enable nand "0001")` always is. A function's parameter settles it, a cast does
  not, so such operands are converted one by one.
- **The number of bits changes.** `u * u` has twice as many bits. Into a target with
  more bits the calculation is widened (§ 1.5); into one with fewer the message shows
  the conversion, but there is no Quick Fix.
- **A number is negative.** `-1 + u` compiles and fails when it runs.

`to_bit` and `to_bitvector` make `X`, `Z` and the other values that are neither 0 nor
1 a 0, for a `bit` has no others. They are still offered: no other conversion exists.

When a conversion needs `numeric_std` and the file's entity does not use it, the one
Quick Fix also adds `use ieee.numeric_std.all;`. An architecture in a file of its own
gets no clause, for the entity's clauses apply to it. Beside `std_logic_arith`,
`std_logic_unsigned`, `std_logic_signed` or `numeric_bit`, whose `unsigned` or operators
are others, there is no Quick Fix with a `numeric_std` function. Clauses right above the
architecture count too. A function in the file with the name of a library function may
do something else, so its calls have no known type and no conversion uses that name.

`to_integer` fails at run time above 2147483647, so a number of places with more than 31
bits, or a number of bits that is not known (set by a generic), gets the message without
the Quick Fix.

Comparisons are not included: their result is a `boolean`, which has its own advice.
Neither are `?=`, `**` and VHDL-2008's one-operand `and`/`or`.

### 1.4 Calculating into an `integer`, and an `integer` onto the LEDs (2026-12-02)

A student wrote, with `signal sum : integer range 0 to 8;`:

```vhdl
sum <= SW(3 downto 0) + SW(7 downto 4);                 -- no function declarations for operator "+"
LEDR <= sum;                                            -- can't match "sum" with type array type "STD_ULOGIC_VECTOR"
```

Both had a message and no Quick Fix. The first message suggested
`to_integer(unsigned(SW(3 downto 0)) + unsigned(SW(7 downto 4)))`, which compiles but adds
in 4 bits: 15 + 15 wraps to 14 before it becomes a number. With an `integer` target each
vector becomes an `integer` on its own, and the numbers are added:

| The value | Fixed |
|---|---|
| `sum <= SW(3 downto 0) + SW(7 downto 4);` | `sum <= to_integer(unsigned(SW(3 downto 0))) + to_integer(unsigned(SW(7 downto 4)));` |
| `LEDR <= sum;` | `LEDR <= std_logic_vector(to_unsigned(sum, 10));` |
| `sum <= SW;` | `sum <= to_integer(unsigned(SW));` |

A `std_logic_vector` or `bit_vector` is read as an `unsigned` (as § 1.3, `signed` when the
value already calculates with one); an `unsigned` or `signed` only needs `to_integer`. The
Quick Fix is offered when every converted vector is known to have at most 31 bits
(`to_integer` fails above 2147483647). A calculation inside the value is split too:
`sw + (u + u)` becomes `to_integer(unsigned(sw)) + (to_integer(u) + to_integer(u))`, for
`to_integer(u + u)` would add in `u`'s bits first. The result may still be outside the target's range (`integer range 0
to 8` gets 30); GHDL then stops the run with a bound check failure, which has its own advice.

From an `integer` the fix is offered only when the number cannot be negative — a
`natural`, or a range with a low end of 0 or more — and the target's number of bits is
known. Measured: `to_unsigned` of a plain `integer` signal stops the run at 0 ns with a
`bound check failure`, for its first value is -2147483648; so does `integer range -4 to
3`. A number too large for the target only gives numeric_std's warning, *vector
truncated*. A plain `integer`, or a range below 0, keeps the message without the fix.

A `std_logic_vector` does not say whether it holds a signed number; into an `integer`
it is read as an `unsigned`, as a beginner's switches are. Until now `n <= sw + 1` had
no Quick Fix for that reason.

The message on a marked line is never cut off with `…` in the editor any more: when it
does not fit after the code whole, it is wrapped onto rows of its own below the line
(the code in backticks stays code font on every row it is wrapped over).

Codex reviewed the change in four rounds. Round 1: a vector whose number of bits is not
known gets no `to_integer` fix (shift counts too); `u + u` inside the value is split; a
long code word is cut by the characters shown, with no empty row. Round 2: the message
names the vector of bits, not an `unsigned` next to it. Round 3: deep code in a narrow
view moves its message rows left so they keep 20 columns; `u + s` has its own message,
for both have a `+`, but none takes the two. Round 4: no changes needed.

### 1.5 A calculation with fewer bits than its target (2026-12-02)

`LEDR <= SW(3 downto 0) + SW(7 downto 4);`, with `LEDR` and `SW` of 10 bits, had the
message of § 1.3 and no Quick Fix. The message suggested
`std_logic_vector(unsigned(SW(3 downto 0)) + unsigned(SW(7 downto 4)))`: that has 4 bits,
and GHDL stops the run at 0 ns with a `bound check failure` when it is assigned to the
10 bits of `LEDR`. `resize` around the sum is not the answer either, for numeric_std adds
in the operands' bits first: `resize(a + b, 10)` makes 15 + 15 = 14. Each number is made
as long as the target before it is calculated with:

| The value | Fixed |
|---|---|
| `LEDR <= SW(3 downto 0) + SW(7 downto 4);` | `LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10));` |
| `LEDR <= SW(3 downto 0) * SW(7 downto 4);` | `LEDR <= std_logic_vector(resize(unsigned(SW(3 downto 0)) * unsigned(SW(7 downto 4)), 10));` |
| `LEDR <= SW(7 downto 4) / SW(3 downto 0);` | `LEDR <= std_logic_vector(resize(unsigned(SW(7 downto 4)), 10) / resize(unsigned(SW(3 downto 0)), 10));` |
| `total <= SW(3 downto 0) + SW(7 downto 4);` (`unsigned(9 downto 0)`) | `total <= resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10);` |
| `LEDR <= count + count;` (`unsigned(3 downto 0)`) | `LEDR <= std_logic_vector(resize(count, 10) + resize(count, 10));` |
| `LEDR <= -level;` (`signed(3 downto 0)`) | `LEDR <= std_logic_vector(-resize(level, 10));` |
| `LEDR <= count;` | `LEDR <= std_logic_vector(resize(count, 10));` |

The rules (`widenedCalculation` in `valueRewrite.ts`):

- **`+`, `-`, `abs`, `/`, `mod`, `rem`** get their operands widened: a sum may need a
  bit more than its operands, and so may `-`, `abs` and `/` for the sign (`-8 / -1` is 8,
  which a 4-bit `signed` cannot hold). A sum inside a calculation that already has the
  target's bits is widened too: in `a + b + SW`, `a + b` would wrap in 4 bits.
- **`*` of vectors and numbers** is exact (its result has both operands' bits) and is
  resized whole: `resize(count * 3, 10)`. A sum inside a `*` is refused, for its carry
  would be lost before it.
- **A number or a literal** stays: it takes the bits of the vector next to it.

Two kinds of number give no Quick Fix, widened or not (`riskyNumberIn`); before, the
calculations of the target's width had one:

- **One that may be below 0, next to an `unsigned`**: an `integer` whose range does not
  start at 0 or above. numeric_std's operators take a `natural`; GHDL stops the run at
  `unsigned + (-1)` with a `bound check failure`. The message adds *`n` may be below 0,
  and an `unsigned` calculates only with a `natural` — make `n` one.*
- **One that may not fit in the bits of the vector next to it, in `*`, `/`, `mod` or
  `rem`**: numeric_std first makes it as long as the vector, so `u * 16` is 0 for a 4-bit
  `u`, and `signed(SW(4 downto 0)) * step` calculates with -12 when the `natural` `step`
  is 20. In `+` and `-` the bits it cuts are bits the sum drops anyway, unless a `/`,
  `mod`, `rem` or `abs` takes the sum: in `SW(3 downto 0) mod (16 - SW(9 downto 8))` into
  4 bits, 16 is cut to 0 and the `mod` divides by the wrong number. A number written with
  digits fits when its value does, a name when its declared range does (a `natural`
  never does); nothing fits a vector whose number of bits is not known (set by a
  generic). The message adds *numeric_std first cuts `16` to the 4 bits of `count`, and
  it may not fit.*
- A `signed` is sign-extended, an `unsigned` filled with zeros; a `std_logic_vector`
  is read as § 1.3 reads it. An `unsigned` that goes below 0 wraps in the target's bits:
  3 - 5 is 1022 in 10 bits, as a 10-bit adder makes it.
- No Quick Fix when a part's number of bits is not known or is more than the target's,
  or the value has other operators (a shift, `and`, `&`). Into a target with as many bits
  as the calculation nothing changes.

The message says why: *calculate with `unsigned` in the 10 bits of `LEDR`*, and for a
value that already has a type, *convert it, with `resize` to its 10 bits*. When the
value cannot be widened and keeps another number of bits than the target, the message
says so (*It has 8 bits, but `LEDR` has 10.*): it used to show such a value as the one
to write. The run-time
advice on `total <= count + count;`, which GHDL only refuses when it runs, now shows
`total <= resize(count, 10) + resize(count, 10);` instead of `resize(count + count, 10)`,
and no example when the carry cannot be kept (`(a + b) * c`) or a number would be cut
(`count * 16`).

Measured: every fixed line in the tests, and the Quick Fixes of 4 000 random statements
(seven seeds; `+ - * / mod rem abs`, unary `-`, slices of `SW`, `unsigned` and `signed`
names, `integer` and `natural` names, numbers up to 600, into `std_logic_vector`,
`unsigned` and `signed` targets of 4, 6 and 10 bits) were compiled and run in GHDL 6.0.0
with random values, and each result compared with the value computed exactly in the
target's bits. All widened fixes were right. The run with `integer` names found the cut
numbers above in fixes of the target's width; they are no longer offered. What is left
that does not match is a fix of a target with as many bits as the calculation whose value
does not fit in those bits before a `/`, `mod`, `rem` or `abs` (`(300 + count) / …` into
4 bits; `4 mod (count + 2)` divides by 0 when `count + 2` wraps), as the student's code
would. An `unsigned` that goes below 0 before a `/`, `mod` or `rem` has no right answer
and was left out.

Codex reviewed the plan, then the code in nine rounds. Plan: `resize(u * 16, 10)` is 0,
`-8 / -1` needs a bit more, a narrower sum inside a wider one wraps too, and the run-time
advice must not fall back to `resize((a + b) * c, 10)`. Round 1: the build, and `u + n`
with a negative `n`. Round 2: the message showed what the Quick Fix refused, and a value
of other bits without saying so; a product with a number that fits is widened. Round 3:
a vector of unknown bits, and the run-time example. Round 4: a call's arguments are
checked too. Round 5: a call that adds inside is not calculated whole. Round 6: no
changes needed; a fuzz run then found `16` cut to 0 before a `mod`. Rounds 7 and 8: a
`natural` name there too, and the same in fixes of the target's width, which moved the
check into `riskyNumberIn` for all of them. Round 9: no changes needed.

### 1.6 A shorter `std_logic_vector` into a longer one, through an `integer` (2026-12-02)

`LEDR <= SW(9 downto 3);`, with `LEDR` and `SW` of 10 bits, is analysed with only a
warning (`value constraints don't match target ones`), and the run stops at 0 ns with
`bound check failure`. The advice said that the two sides need the same number of bits,
with no example and no Quick Fix. It now offers a round trip through an `integer`: the value is read as a whole number and written in the target's bits.

| The value | Fixed |
|---|---|
| `LEDR <= SW(9 downto 3);` | `LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10));` |
| `LEDR(9 downto 2) <= SW(5 downto 0);` | `LEDR(9 downto 2) <= std_logic_vector(to_unsigned(to_integer(unsigned(SW(5 downto 0))), 8));` |
| `LEDR <= up;` (`std_logic_vector(0 to 6)`) | `LEDR <= std_logic_vector(to_unsigned(to_integer(unsigned(up)), 10));` |
| `wide <= word31;` (41 and 31 bits) | `wide <= std_logic_vector(to_unsigned(to_integer(unsigned(word31)), 41));` |

The message: *"`LEDR` has 10 bits but `SW(9 downto 3)` has 7 bits — both sides of an
assignment need the same number of bits. Read `SW(9 downto 3)` as a whole number with
`to_integer`, and write it in 10 bits with `to_unsigned`: `…` — the 3 bits on the left
become 0."* The value is read as an `unsigned`: the bits on the left are zeros, never
copies of a sign bit. The same Quick Fix adds `use ieee.numeric_std.all;` when the file
lacks it.

The rules at the time (now `throughInteger` in `vectorFit.ts`, and fewer: § 1.10; the gates are `rewriteFix` in `assignmentFix.ts`,
shared with the type errors' Quick Fixes):

- both sides are `std_logic_vector` (or `std_ulogic_vector`) of known bits, the value
  has 1 to 31 bits (`to_integer` gives a `natural`), and fewer than the target;
- the value is a name or a slice with numbers for its ends (`SW(9 downto 3)`): a call or a
  calculation may fail itself (`to_unsigned(i, 4)` with `i = -1`), and would after the
  fix too;
- the value is all the statement assigns: a run's failed check names only the line, and
  in `LEDR <= a when s = '1' else b;` it may have been `b`;
- no slice on the line may have left its vector (`SW(i downto 0)`);
- the use clauses allow `to_integer`, `to_unsigned` and `unsigned` (not with
  `std_logic_arith`).

A longer value keeps its example of the low bits (`SW(3 downto 0)`), with no Quick Fix:
`to_unsigned` would cut it, with only a warning.

Measured on GHDL 6.0.0 with `--std=08`: every fixed line above, run for all 1 024 values
of `SW`, gave the value zero-extended. `to_integer` turns a vector with `U`, `X`, `Z`,
`W` or `-` into 0 (and warns, `metavalue detected, returning 0`), so a `U` in a
signal that is never given a value shows as 0, where `resize` would keep the `U`.
HDLBoard's testbench starts the switches at `'0'` (`server/src/engines/vhdlBoardText.ts`),
so `SW` never has one. The round trip was chosen on purpose, as the teacher asked for it;
`resize` stays the fix for `unsigned` and `signed` values (§ 1.5).

### 1.7 A check that fails inside the IEEE library (2026-12-03)

`LEDR <= SW(6 downto 0) and SW(9 downto 5);` is analysed without a word and stops the
run at 0 ns. GHDL names the place of the failed `assert`, which is in its own copy of
`std_logic_1164`, and the design only on a later line:

```
../../src/ieee2008/std_logic_1164-body.vhdl:202:7:@0ms:(assertion failure): STD_LOGIC_1164."and": arguments of overloaded 'and' operator are not of the same length
ghdl:error: assertion failed
  instance: /de1_soc/P0
ghdl:error: simulation failed
```

No project file has that name, so the console showed the message and the editor
nothing. Measured with GHDL 6.0.0 (`--std=08` and `--std=93`):

- every logical operator (`and`, `or`, `nand`, `nor`, `xor`, `xnor`) on two vectors of
  different lengths fails the same way, for `std_logic_vector`, `unsigned` and `signed`
  (in VHDL-2008 numeric_std hands them to `std_logic_1164`), and with severity
  `failure`, so the run stops and the `instance:` line follows;
- `instance:` is the path of the process that ran the operator: the top entity, then
  the label of each instance, generate and block on the way (a for-generate adds its
  index, `g(0)`; the branch of an if-generate adds nothing), then the process. An
  unlabeled concurrent statement is `P<n>`, `n` counting the unlabeled concurrent
  statements of its region from 0 in order (an `assert` and a process too); labeled ones
  are not counted. A board run puts the design under `/hdl_board_tb/uut/`;
- a check with severity `error` lets the run go on and prints no `instance:` line:
  `?=` (and the other matching operators) on vectors of different lengths, which GHDL
  even places at a bare `std_logic_1164.vhdl:58`, and `/`, `mod`, `rem` by zero
  (`NUMERIC_STD.DIVMOD: DIV, MOD, or REM by zero`).

What changes:

- **Recognizing** (`libraryMessages.ts`). Only a message that has both the file name of
  a library source (`std_logic_1164-body.vhdl`, `numeric_std-body.vhdl`, …) and the
  words of a length check is a library check; a project file of that name still wins.
  Library warnings (`metavalue detected`, `vector truncated`) stay in the console, as
  before: they are often harmless at 0 ns, and name no operator.
- **Pairing** (`diagnostics.ts`). One of severity `failure` waits for the `instance:`
  line, as an unplaced run error waits for its backtrace; GHDL's `assertion failed`
  between them is dropped, and any other line ends the wait (the backend's output
  limit may have cut the path), so a later path never places the wrong one. The check
  is then kept without a path: a project file of the printed name still gets its marker.
- **Placing** (`libraryCheck.ts`). The path is followed through the run's files
  (`vhdlConcurrent.ts`: the concurrent statements of each architecture, generate,
  block and branch, with their labels, read with comments and strings blanked) to the
  statement. A board run's `/hdl_board_tb/uut/` leads to the entity of the file that
  ran as top (`RunSnapshot.top`). In the statement, the marker goes on the one line
  whose operator certainly has two sides of different widths; else on the statement's
  first line (a process with two such lines, or the `and` in a function the statement
  calls). A process with `if`, `case`, a loop, `exit`, `next` or `return` is always
  marked at its first line: the line that would fail may be in a branch that never ran.
  So is any statement when a function or procedure of the design uses the operator
  (a call may have failed first), or when it writes the operator more than once, on
  (its widths may not be known, and it may have run first). Two statements the path may mean (an if-generate's
  branches, two architectures) mark nothing. A path that names nothing readable, or
  none at all (a check of severity `error`), is placed only when the whole design
  writes the operator once and that use certainly fails: then nothing else can
  have run it, not even code that never runs or has widths set by generics. A marker on
  the wrong line is worse than none. A check that repeats (`?=` on every clock edge)
  reads the design, and works out its advice, once per run, message and path. An
  ERROR frame that ends right after a library check keeps it, without a path. Division by zero is not placed: no line shows which
  divisor was 0.
- **Advice** (`operandLengthAdvice.ts`). On the operator whose two sides have known
  widths that differ: *"`SW(6 downto 0)` has 7 bits but `SW(9 downto 5)` has 5 bits —
  `and` works bit by bit, so both sides need the same number of bits."*, underlining
  the operation. Otherwise *"The two sides of `and` in this process (or in a function
  it calls) have different numbers of bits — …"*. No Quick Fix: which bits were meant
  is the student's choice.

The corpus (`tools/ghdl-range-corpus.mjs`) has six such runs, measured: the student's
case, a count past a labeled statement and an `assert` (`P2`), a labeled process with
two operators, a for-generate (`g(0)/P1`), an instance (`u1/P0`) and a function.
`?=` lets the run go on (exit 0), which the corpus does not capture; its case is in
`libraryCheck.test.ts`.

### 1.8 Two sides of an operator of different types, anywhere (2026-12-04)

`if antall = "111" then` with an `integer` `antall` got GHDL's own words, *no function
declarations for operator "="*, which do not tell a beginner that the two sides have
different types. Only an operator in an assigned value had advice and a Quick Fix
(§ 1.3); an operator in a condition (`if`, `elsif`, `when`, `while`, `until`,
`assert`), in an index, a port map or a `return` had none. Measured with GHDL 6.0.0
(`--std=08`):

- without `use ieee.numeric_std.all;` every mismatch is *no function declarations for
  operator "="* with the column on the operator, also `antall = "111"`, `antall /=
  x"7"`, `"111" = antall`, `v = bv`, `v = antall`, `b = "1"`, `b = 1`;
- with numeric_std, an `integer` compared with a bit string is *operator "=" is
  overloaded* followed by *possible interpretations are:* and two lines in
  `numeric_std.vhdl` (the literal may be an `unsigned` or a `signed`); `antall = u`
  is then legal, `antall = SW(2 downto 0)` is still *no function declarations*;
- `if antall = 3 and b then` names `and`: its sides are a condition and a `std_logic`.

What changes:

- **Comparisons are read** (`vhdlOperations.ts`, `operationTypes.ts`). The tree of
  operators gets the relational level (`=`, `/=`, `<`, `<=`, `>`, `>=`) between the
  logical and the shift operators, one per relation as in VHDL. Its type is `boolean`
  when both sides have one family (literals take theirs from the other side, as
  before), or an `unsigned`/`signed` with an `integer`; otherwise none.
- **The operation at GHDL's column** (`operandAdvice.ts`). The expression around the
  column is cut at the nearest unmatched parenthesis, `,`, `;`, `=>`, `:=`, the
  assignment's own `<=` and any reserved word that is no operator (`if`, `then`,
  `when`, `else`, …); it is parsed, and the binary operation whose operator is at the
  column gives the two sides.
- **One side converted to the other's type**: the right side first, as the student
  wrote the left side as the thing tested; when the right side cannot be, the left.
  Only where nothing but the type changes: a bit string as the number it holds read as
  an `unsigned` (`"111"` → `7`, `x"7"` → `7`, `b"0_111"` → `7`, below 2³¹, only digits
  of its base), a number as the bits of a `std_logic_vector` or `bit_vector` of known
  width it fits (`5` → `"0101"`; the same length compares as the number does), `"1"`/`1`
  as `'1'` and `'1'` as `1`, the conversions of `typeFamilies.ts` that keep every bit
  (never from an `unsigned` or `signed` to a vector of bits: `"1111" < "0001"` as
  bits is not -1 < 1 as a `signed`), a vector of at most 31 bits as an `integer`
  (`to_integer(unsigned(sw))`), an `integer` name whose declared range fits the
  vector's known width (a `signed` one checked against -2ⁿ⁻¹ to 2ⁿ⁻¹-1), and a
  `std_logic` or `bit` as a condition, in parentheses (`ready and (b = '1')`). The
  original line never compiled, so no meaning of it is lost; metavalues (`X`) in a
  converted vector compare as `to_integer` reads them, which is what a student who
  writes the comparison by hand gets too.
- **Checked before it is offered.** The operation with the change must get a type
  (`operationTypes.ts`), and when the expression is the condition of an `if`, `elsif`,
  `while`, `until`, `when` or `assert`, also inside parentheses that are no call's
  (`if ((v and bv)) then`), the whole condition must not get another type than
  `boolean`: `if v and bv then` would get its `and`, but stay a vector, so it has no
  Quick Fix. The Quick Fix (`convertOperand`) replaces that side on its line, only
  while it is still written there, and adds `use ieee.numeric_std.all;` when the
  conversion needs it; a conversion the file's `use` clauses rule out, or that needs
  two new ones, is neither offered nor shown (the Quick Fix adds one; this holds for
  the assignment's Quick Fixes too).
- **The message** names both types: *"`antall` is an `integer` but `"111"` is a bit
  string — `=` needs two values of the same type, so write `"111"` as an `integer`:
  `antall = 7`."* Without a safe conversion it still names them: *"… — `=` needs two
  values of the same type; convert one of them to the other's type."* Only where the
  two sides have different types and no operator takes them together: `u + antall`
  is fine, and GHDL then means another operator.
- **Order** (`typeAdvice.ts`). The assignment's own advice (§ 1.3–1.5) and *a condition
  where a `std_logic` is needed* stay first; this rule's Quick Fix comes before the
  older advice on a vector compared with a number and a calculation with a vector,
  which stays for what it cannot convert (`sw = 1024` in 10 bits), and the message
  without a fix comes last. Shift operators are left out (their sides differ by
  design).
- **GHDL's next line** (`diagnosticAdvice.ts`). *possible interpretations are:* at the
  place of an *is overloaded* is made quiet: it shows in the tooltip, not under the
  line, where it would stand as a second error next to the advice.

Checked in GHDL 6.0.0: 35 statements with and without numeric_std (67 runs; `u` and
`s` need numeric_std), each run for GHDL's real message and column, put through the
advice, and every file with the Quick Fix made compiled again. All 56 Quick Fixes
compile; the 11 without one are `b = antall`, `v = b`, `u = s`, `not (b = antall)`
and `if v and bv`, also in parentheses. The
student's program and the same with numeric_std are in the corpus
(`integer_equals_bit_string`, `…_no_numeric_std`).

Review (Codex). The plan: same bits do not mean the same comparison (a `signed`
made a vector of bits orders differently: such conversions are now never made), a
`signed` range is checked on its own, a converted condition goes in parentheses, the
assignment's `<=` is told from a comparison by the assignment on the line, parentheses
are followed by depth, and the callers of the parser were re-tested. Taken all. The
point that `to_integer` reads metavalues as 0 is answered above: the line never
compiled. The suggestion to check the whole statement is taken for conditions.

Review of the code (Codex), round 1: a condition in parentheses (`if (v and bv) then`)
was not found as a condition, so its fix left a vector there: parentheses that are no
call's are now followed out to the condition. A conversion needing two packages the
file does not use (`to_integer(unsigned(to_stdlogicvector(bv)))` with no `use`
clause) got a fix that adds one: such a fix is now not offered. Both taken, with tests.

### 1.9 Between `std_logic` and `bit`, one step at a time (2026-12-13)

A beginner with `ABC : bit_vector(2 downto 0)`, `F : bit_vector(7 downto 0)` and the
board's 10-bit `SW` and `LEDR` meets two mistakes in one line: the type and the number of
bits. GHDL tells them one at a time, the second only when the design runs. The advice
showed the conversion but had no Quick Fix for it, since § 1.3 refuses a value with
another number of bits than its target; after the student wrote the conversion, the run
stopped with `bound check failure`, and the advice had no example. A slice or one bit
(`ABC <= SW(2 downto 0);`) got no advice at all: GHDL names no name there.

| The student's line | GHDL 6.0.0 | Quick Fix |
|---|---|---|
| `ABC <= SW;` | `can't match "SW" with type array type "bit_vector"` | `ABC <= to_bitvector(SW);` |
| `ABC <= to_bitvector(SW);` | `bound check failure` (run) | `ABC <= to_bitvector(SW(2 downto 0));` |
| `LEDR <= (F);` | `can't match "F" with type array type "STD_ULOGIC_VECTOR"` | `LEDR <= to_stdlogicvector(F);` |
| `LEDR <= to_stdlogicvector(F);` | `bound check failure` (run) | `LEDR <= std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10));` |
| `ABC <= SW(2 downto 0);` | `can't match slice with type array type "bit_vector"` | `ABC <= to_bitvector(SW(2 downto 0));` |
| `ABC(0) <= SW(0);` | `can't match indexed name with type bit` | `ABC(0) <= to_bit(SW(0));` |
| `LEDR(0) <= F(0);` | `can't match indexed name with type STD_ULOGIC` | `LEDR(0) <= to_stdulogic(F(0));` |

**Two steps, on purpose**: the teacher asked for it. The student first learns that there is
a function for the type, then that the bits have to be chosen. Which bits go where
is the student's to decide: the Quick Fix takes the low ones, and the message asks the
student to check.

The rules:

- **The type first** (`valueFix` in `typeAdvice.ts`, `retypeFix` in `assignmentFix.ts`).
  Between a `std_logic_vector` and a `bit_vector` the conversion is offered also when the
  numbers of bits are known to differ, and the message then says so: *"It has 10 bits,
  but `ABC` has 3."* Every other conversion keeps the check (`rewriteFix`): it has no
  second step.
- **Then the bits** (now `vectorFit.ts`, § 1.10), on a run's failed check. Only when the value
  is one call of `to_bitvector` or `to_stdlogicvector` around a name or a slice with
  numbers for its ends, is all the statement assigns, and both numbers of bits are
  known and differ (the same gates as § 1.6, for the same reasons).
  - *Too many*: the low bits of the argument, `SW(2 downto 0)`; of a slice, its own low
    bits (`SW(9 downto 4)` into 3 bits gives `SW(6 downto 4)`), when it is `downto`.
  - *Too many, ascending* (`std_logic_vector(0 to 5)` into 3 bits): `resize`, which keeps
    the rightmost bits.
  - *Too few*: the value made as long as the target with `resize`, and back; into a
    `bit_vector`, `to_bitvector(std_logic_vector(resize(unsigned(SW), 40)))`. The first
    version put zeros in front (`"00" & to_stdlogicvector(F)`). The teacher asked for a
    conversion from 8 to 10 bits instead: it says what it does and holds for any number
    of bits. It adds `use ieee.numeric_std.all;` when the file lacks it, and is not
    offered where that clashes with another package (`std_logic_arith`).
  - The message ends with *"check that each bit goes where you want it."*
- **A slice or one element** (`partAdvice`): the `name(…)` whose `(` GHDL's column is at
  gets the same advice as a name. GHDL's word has to agree with how it is written:
  `SW(tiny)` with a subtype is a slice that looks like an index, and gets none. Nor does
  a slice GHDL refuses anyway, in the wrong direction or outside its vector.
- **A function that does not fit** (`wrongConversion`): `ABC <= to_bit(SW);` and
  `LEDR <= to_bitvector(F);` (`cannot match function "To_bit" with actuals`), and
  `ABC <= to_stdlogicvector(SW);` (`can't match function call`), get the one that does.
  The casts `bit_vector(SW)` and `std_logic_vector(F)`, which had the advice, get its
  Quick Fix when the cast names the target's type.
- **One bit into a vector, and a vector into one bit** keep their examples, now with the
  conversion the bit needs, and an index the target has: `ABC(1) <= to_bit(L);` for
  `ABC(2 downto 1) <= L;`. They get no Quick Fix: which bit is a choice.
- **An element of an aggregate**: `ABC <= (others => L);` needs a `bit` *there*; the
  message said that `ABC` is a `bit`.
- **Numbers of bits** (`widthOf`): `to_bitvector` and `to_stdlogicvector` keep them, unless
  the file declares a function of that name, and `SW(F'range)` has as many as `F`; it
  was read as one bit.

A longer `std_logic_vector` in a shorter one got its Quick Fix in § 1.10. Not covered: an aggregate by position, `ABC <= (SW(2), SW(1), SW(0));`
(`type of element not compatible with the expected type`).

Checked in GHDL 6.0.0: more than 60 statements, each run for GHDL's real message and column, put
through the advice, and the file with the Quick Fix made run again, until it ran or
nothing was offered. Every Quick Fix compiled.

Review of the plan (Codex): a subtype as a slice, a cast to another type than the
target, a slice GHDL refuses, an example that indexed a slice outside its bits, an
aggregate's element taken for the target, `F'range` read as one bit, and the wrong
function: all taken, with tests. Aggregates by position are left out.

Review of the code (Codex), round 1: two declarations that name the range of each other
ended in endless recursion (`rangeOf` now counts its depth); a subtype in an index's
place, inside a call (`to_bitvector(SW(tiny))`), is a slice of unknown bits; a cast gets
a Quick Fix only when the target's type is known to be the cast's; the one-bit examples
take the element's real type, also of an array type of the student's own, and the slice's
own low end (`SW(i downto 4)` gives `SW(4)`); `SW(F'reverse_range)` is corrected to
`SW(F'range)`. All taken, with tests.

Round 2: a target of no bits (`SW(empty'range) <= '1';`) ended in an error; the example
for a word of a memory had no conversion (`to_bit(mem(0)(0))`); a low end that changes is
named as it is written (`SW(9 downto n)` gives `SW(n)`); `up'range` in the wrong
direction is corrected to `up'reverse_range`; and a cast that is part of a longer value is
not compared with the target's bits. All taken, with tests.

Round 3: the ports of a component declaration hid the entity's ports by the same names, so
`to_bitvector(SW)` took the component's bits: they are now seen only inside the component
(`vhdlScopes.ts`), for every advice. The example for a word of a memory takes the word's own
lowest index (`mem(0)(1)` of `8 downto 1`). Both taken, with tests. Not taken: an
architecture in a file of its own gets no `use ieee.numeric_std.all;`, as for every Quick
Fix (§ 3).

Round 4: a word whose range is not read (`ram_t(0 to 3)(7 downto 4)`) was given the example
`ram(0)(0)`, a bit it does not have. Without a known range the example is now
`ram(0)(ram(0)'low)`, which always exists. Fixed in a commit of its own, after the feature.

### 1.10 Every vector of the wrong length (2026-12-13)

With `ABC : std_ulogic_vector(2 downto 0)`, `ABC <= SW;` is the right type (a
`std_logic_vector` is a `std_ulogic_vector`) and only its length is wrong. When another
line had an error, the student saw GHDL's own `value constraints don't match target ones
[-Wruntime-error]` and nothing else. Two things were missing: GHDL's *warnings* got no
advice, and only converted vectors had a Quick Fix for their bits. Of 71 statements, each
type of vector into each other, shorter and longer, 20 could be fixed by Quick Fixes
until the design ran. Now all 71 can.

| The student's line | Quick Fix |
|---|---|
| `ABC <= SW;` (`std_ulogic_vector`) | `ABC <= SW(2 downto 0);` |
| `total <= count;` (`unsigned`) | `total <= resize(count, 10);` |
| `b10 <= b3;` (`bit_vector`) | `b10 <= "0000000" & b3;` |
| `u3 <= l10;` | `unsigned(l10)`, then `unsigned(l10(2 downto 0))` |
| `s10 <= u3;` | `signed(resize(u3, 10))` |
| `l3 <= l3 when sel = '1' else l10;` | `… else l10(2 downto 0);` |

- **GHDL's warning gets the advice of the run that will fail** (`OTHER_LENGTH` in
  `rangeAdvice.ts`), in an ERROR frame and among the LOG lines. It has a column, so it also
  says which of several values is meant: at the value for `<=`, at the target (or its
  label) for `:=`. The warning on a start value (`default value constraints don't match
  object type ones`) gets the numbers of bits. It matters most there: a design with `l10` after
  `else` *runs*, and stops when `sel` changes. When the run stops at the same line, the
  advice is shown once (`repeated` in `diagnosticStore.ts`).
- **Which value** (`assignmentValue.ts`, `statementText.ts`): every value of `when … else`,
  `with … select` and a waveform, also on a later line than the target. The advice on
  types uses it too. A value that is itself on more than one line gets no Quick Fix. A
  failed run check names no column: of the values on its line, one that is *certain* to
  have other bits is a mistake whichever value failed, so it is the one fixed.
- **How it is made to fit** (`vectorFit.ts`): a list of ways, the first that the file allows.
  1. Too long: the lowest bits of the vector inside the conversions; `up(3 to 5)` of an
     ascending one. `signed` too: `resize` would keep the sign bit and drop others.
  2. A `bit_vector` on its own: zeros in front. It has no `resize`, and four calls to
     get one would hide what happens.
  3. A shorter `std_logic_vector` on its own: through an `integer` up to 31 bits (§ 1.6).
  4. `resize` of the outermost `unsigned` or `signed`, so that the number as written keeps
     its value. In a calculation each number is made longer first (§ 1.5).
  5. `resize` by way of `unsigned`, for other vectors of bits.
  6. Zeros in front, when the file uses `std_logic_arith`.
- **The message says what happens to the bits**: *"the other 7 bits are left out"*, *"the 7
  bits on the left become 0"*, *"copies of the sign bit, so the number stays the same"*.
- **A shorter value without a Quick Fix** (2026-12-20, `selectBitsAdvice` in
  `rangeAdvice.ts`): `SW <= "0001";` gets a short note after the numbers of bits: *"To
  assign only some bits of `SW`, select them, for example `SW(3 downto 0)`."* The example
  has as many bits as the value. Which bits are meant is not guessed. One of several values
  (`when … else`) gets no note: the others need all the bits.
- **One step or two** (`isAssignedAtStart` in `typeAdvice.ts`). The type first and the bits
  after the next run (§ 1.9) holds for all conversions now, but only for the one value of
  a concurrent statement: the next run is then sure to stop there. In a process, or for
  one of several values, `unsigned(l10)` would run for long without a word about the bits,
  so the Quick Fix does both at once, and the message names both.
- **Between `unsigned` and `signed`** there is a Quick Fix now, with the warning that
  `"101"` is 5 as an `unsigned` and -3 as a `signed`. A shorter `unsigned` into a longer
  `signed` needs no warning: every value fits.

Checked in GHDL 6.0.0: the 71 statements and about 45 harder ones, each fixed until it ran,
and the bits of the 50 type pairs compared with what the message promises.

Design advice from Codex: one step where the next run may say nothing, what is lost has to
be said, `resize` of the outermost number, `"0000000" & b3`, and comparing bits, not only
that the design runs. All taken.

Code review (Codex): `resize` of a `signed` slice with an attribute for its end kept the
sign bit and dropped others; an old Quick Fix could still be made after its value got
another target (`target` in `convertValue`); an `alias` that hides an outer name
(`readAliases`); two of GHDL's warnings on one line became one (`column` in
`diagnosticStore.ts`); a warning on a record's element offered a fix for the statement
next to it; a comment after `else`; a value with `after` was done in one step; the slice
of another value held back the Quick Fix; a message that said *"the bits stay the same"*
when some were left out; and every LOG warning read the project again. In the second
round: `resize` of a `signed` word in a memory; a Quick Fix that stayed after the
declaration it was worked out from was changed (`declarationLines`); an `alias` in a
`block` seen outside it; a Quick Fix for the second value next to a message about the
first (`quickFixOf`); a warning without advice that got another's; and the start value of
another declaration on the line.

### 1.11 An argument of the wrong length (2026-12-13)

`l3 <= f(l10);`, with `function f (a : std_logic_vector(2 downto 0))`, showed GHDL's
`actual constraints don't match formal ones` as it is. GHDL has three errors for this:

| The argument | GHDL 6.0.0 | Before |
|---|---|---|
| a name, a slice or a literal, of a function, a procedure or a port map | `actual constraints don't match formal ones` at the argument | raw; for a port by name a message without a Quick Fix |
| with a conversion or an operator, of a subprogram: `f(std_logic_vector(u10))` | `bound check failure` (run), no column | **wrong**: that `l3` needs 3 bits |
| the same, of a port map | `mismatching vector length; got 10, expect 3` (as the run starts) | raw |

All three now say what both have, and get the Quick Fixes of § 1.10: *"`l10` has 10 bits
but parameter `a` of `f` has 3 bits — both need the same number of bits. For example,
take the lowest 3 bits of `l10`: `l10(2 downto 0)` — the other 7 bits are left out …"*

- **Which argument** (`callArguments.ts`): by position or by name, in a call in another
  call, in a port map over several lines. A part of a port (`a(0) => x`) is skipped.
- **Which parameter** (`formalLookup.ts`): in the file itself, else in any file of the
  project, so a function in a package too. Declarations of the same name that disagree on
  the bits, the type or the mode give no advice.
- **For a failed run**, without a column, the first argument that is *certain* to have other
  bits, before the rules about the target. A slice that may have left its vector is named
  next to it, as in § 1.10 (`besideSlices`).
- **An output, or a `signal` parameter**, takes only a signal: a longer one gets a slice, a
  shorter one the explanation and no Quick Fix.
- **The Quick Fix** (`convertArgument`) is made only while the same argument goes to the same
  parameter. `assignmentFix.ts` and `vectorFit.ts` now write to a *slot* (`ValueSlot`), an
  assigned value or an argument, with the same checks.
- A literal gets two errors from GHDL, and is explained once (`withoutRepeats`).

Checked in GHDL 6.0.0: 39 calls, procedure calls and port maps; each Quick Fix was made
until the design ran.

Plan review (Codex): the Quick Fix has to check what is called, declarations have to agree
on more than the bits, a moving slice, one lookup for both ways errors arrive, a part of a
port, an argument over two lines, and the two errors on a literal. Taken. Not taken: zeros
in front instead of the round trip through an `integer`, as § 1.6 is the teacher's choice.

Code review (Codex), all fixed: an entity instance got the ports of a component by the same
name; `entity work.sub` at the start of a line was taken for a new design unit, and the
`use` clause put there; an operator the student declares (`function "+"`) was counted as
numeric_std's, also in the older advice; a changed constant in the parameter's type, or an
argument that now goes on on the next line, left an old Quick Fix; `work.tools.f(x)` was
looked up as the file's own `f` (it is now left as it is); a parameter named `signal_in`;
and two other errors with the same advice became one. Second
round, fixed: a `variable` parameter takes no expression either; a parameter's type on the
next line; a call in a `/* … */` on the line.

Known limits, all rare: a Quick Fix stays when the function is changed in *another* file
after the run; a function declared inside another process goes before one from a package; an
operator that a package in another file declares is counted as numeric_std's; of two failed
values on one line, the argument is explained first; two arguments of one line with the
same message are shown one at a time.

### 1.12 An argument of the wrong type (2026-12-13)

`l3 <= f(u10);` with an `unsigned` gave the student two errors of GHDL's, and no conversion:
`cannot match function "f" with actuals` and `can't associate "u10" with constant interface "a"`.
Now: *"`u10` is an `unsigned`, but parameter `a` of `f` is a `std_logic_vector` — convert it:
`std_logic_vector(u10)`. It has 10 bits, but `a` has 3."*, with a Quick Fix. The same for
procedures and port maps, by position and by name (`argumentTypeAdvice.ts`).

| The argument | Advice | Quick Fix |
|---|---|---|
| a vector, a number or a calculation of another type | the conversion | as for an assigned value: the same choice (`valueConversion.ts`) |
| a single bit for a `boolean` | `sel = '1'` | yes |
| a vector for a single bit | `l3(0)` as an example | no, the student picks the bit |
| a single bit for a vector | `"00" & sel` as an example | no |
| a condition for a single bit | a signal that gets `'1' when ok else '0'` first | no |
| `5`, `'1'`, `"1"` | how it is written | no |
| on an output port, of the same number of bits | `unsigned(y) => u3`: GHDL refuses `y => std_logic_vector(u3)` | yes, for a signal and between the types that VHDL casts |
| on a `signal` parameter, or another output | that only a signal of that type fits | no |

- **One thing at a time**, as § 1.10: when the next run is certain to read the argument, the
  Quick Fix only converts it, and the next advice (§ 1.11) is about the bits. In a process,
  after a `when`, or on a later line of the statement, whose failed run GHDL reports on
  the first, it is made to fit at once.
- **One message for one mistake** (`argumentErrors.ts`): GHDL's other lines about the same
  argument are only in the tooltip when there is advice. Also the parameter's type, which is
  an error of its own when the parameter is declared in another file.
- **`f(l3 + 1)`**: the operator's Quick Fix wrote `f(to_integer(unsigned(l3)) + 1)`, still an
  error. It now knows what the parameter needs: `f(std_logic_vector(unsigned(l3) + 1))`.
- A type that the student's file does not say (`f(g(x))`) is read from GHDL's message, and
  only explained.

- **A sum into an `integer`**, `fi(u3 + u3)`, is only explained, as `i <= u3 + u3;` is: it may wrap
  before it is made a number.

Checked in GHDL 6.0.0: 153 calls and port maps; each Quick Fix was made until the design
compiled and ran, or the next error was about something else.

Plan review (Codex), taken: the operator's Quick Fix in a call, outputs only for something the
design may drive, hiding only messages about the same argument, a type of the student's own is
not a standard one, no fitting of a slice that is outside its vector, and parentheses around a
calculation that is compared. Not taken: refusing a `natural` that may not fit its bits, as an
assignment offers the same `to_unsigned` (§ 1.5).

The code itself has had no finished Codex review: two were cut short.

### 1.13 A vector and a single bit in a logical value (2026-12-15)

A student wrote `LEDR(0) <= NOT ( SW and SW(1) and SW(0) );` and `LEDR(0) <= NOT SW;` and
got only GHDL's *no function declarations for operator "not"*, with the caret on `NOT`,
and no advice. The operator is not wrong: since VHDL-2008 a vector with one of its bits
(`SW and SW(1)`) is allowed and is a vector, so the whole value is a vector, and no
`not` gives the single bit `LEDR(0)` needs. Measured with GHDL 6.0.0 (`--std=08`), all
silent before:

| Line | GHDL |
|---|---|
| `LEDR(0) <= SW and SW(1);`, `SW(0) xor SW(3 downto 0)`, `SW or KEY`, `SW nand KEY(1)` | *no function declarations for operator "…"* naming that operator, at it |
| `LEDR(0) <= SW(0) and SW(1) and SW(2 downto 1);` | the same, on the second `and` |
| `LEDR <= not SW(0);`, `LEDR(1 downto 0) <= SW(0) and SW(1);` | the same: one bit for a vector |
| `v := not SW;` with a `std_logic` variable | the same |
| `when SW and KEY(0) else`, `if SW and KEY(0) then` | *cannot convert expression to boolean (no "??" found)* |
| `if SW = '1' then`, `when SW(0) = SW` | *no function declarations for operator "="*: had § 1.8's *"convert one of them to the other's type"*, which does not help |

Now (`logicWidthAdvice.ts`, hooked into `typeAdvice.ts` before the conversions):

- **A vector where a single bit is needed.** A value made only of `not`, `and`, `or`,
  `nand`, `nor`, `xor`, `xnor`, names, slices and single bits, all bits of one type,
  is a vector when any operand is one. *"`SW` is a vector, so `NOT ( SW and SW(1) and
  SW(0) )` is one too, but `LEDR(0)` is a single bit — pick one bit of `SW`, for example
  `NOT ( SW(2) and SW(1) and SW(0) )`."* The example puts a bit in place of each vector,
  the lowest one the value does not already use, so it shows a new line rather than a
  repeat. The vector is underlined, not the operator; with several vectors, the whole
  value (*"pick one bit of each"*). The same for an argument whose parameter is a bit.
- **All of the target.** When the value has only vectors, of the type and number of
  bits of the vector the target is one bit of, it may be meant for all of it: *"…, or
  give all of `LEDR` the value: `LEDR <= NOT SW;`."*
- **A single bit where a vector is needed**: § 1.9's *"assign it to one bit, `LEDR(0)
  <= not SW(0);`, or to every bit, `LEDR <= (others => not SW(0));`"*.
- **A vector compared with one of its bits** (`operandAdvice.ts`): *"`SW` is a vector,
  but `'1'` is a single bit — compare one bit of `SW`, for example `SW(0) = '1'`."*
- **A logical vector as a condition**: *"`SW and KEY(0)` is a `std_logic_vector`, not a
  condition — compare it, for example `when (SW and KEY(0)) /= "0000000000"`, or test
  one bit: `when (SW(0) and KEY(0)) = '1'`."* The examples now use the condition's own
  keyword (`when`, `elsif`, `while … loop`; a name as condition was always shown with
  `if … then`), and the condition is the one GHDL's caret is in, not the first on the line.
- **No Quick Fix** for any of them: which bit is meant, or whether all of the target is,
  only the student knows. Every example shown was compiled with GHDL 6.0.0.

- **Only where GHDL's caret is on a logical operator of the value**, not inside an
  operand: in `LEDR <= SW(SW + 1);` GHDL means the `+`, and § 1.8's advice stays. An
  operator the student declared, and a character literal that is no bit (`'2'`, `'X'`
  for a `bit`), are left out.
- **What the examples hold to**: a slice with no bits (`SW(1 downto 2)`) or outside its
  vector gets no example bit; a vector of unknown range gets `g(g'low)`; the lowest unused
  bit is found without counting through a vector's range. A value after `when` or in a
  selected assignment is never offered as a statement of its own, which would drop the
  condition: a single bit there gets only `(others => not SW(0))`. A whole vector of more
  than 32 or of unknown bits is compared with `(x'range => '0')`, which compiles for any
  width (`(others => '0')` did not). Two vectors of different lengths in a condition get
  only the one-bit test. The condition is read right after its keyword (`if(not SW) then`)
  and after the last keyword before GHDL's caret, as in `when "0001" => if not SW then`.
- **`b <= SW = '1';`** got § 1.3's *"write it as `b <= '1' when SW = '1' else '0';`"*,
  which keeps the error; that advice now needs a comparison that has a type, and this one
  gets *"compare one bit of `SW`"*.

Not covered: a single bit as an argument for a vector (`f(not SW(0))`, a port map), a
declaration's start value (`variable v : std_logic := not SW;`), `case SW is when '1'`
(GHDL's *can't match character literal*), and aliases and record fields.

Advice on the wording (Codex) taken: explain what the value is before what to do,
underline the vector, no Quick Fix, and the comparison and condition cases. Not taken:
a separate wording for `SW or KEY` that names both lengths, since the advice about a
single bit holds whatever their lengths are.

Code review (Codex), round 1: eight bugs, all fixed (above, and the tests in
`logicWidthAdvice.test.ts` and `operandAdvice.test.ts`); of the cases still silent, those
with a literal, a calculated vector compared with a bit, conditions after `if(`, after a
case choice, of unknown or unequal widths were added; the rest is under *Not covered*.

Round 2: fixed a condition in capitals (`IF NOT SW THEN`), which had lost its advice; a
width below 0 (`resize(u, -1)`) that stopped the advice; `'x'` taken for a `std_logic`
(literals are case-sensitive); a slice outside its vector, turned round or with negative
indexes offered whole; a vector of no bits given a bit to test; an example comparing a
bit with itself (`(not SW(0)) = SW(0)`, now `SW(1)`); and § 1.3's `'1' when … else '0'`
for a comparison that is not the whole value (`b <= not b = '1';`). Added: `assert`, and
`report`, `severity` and `for` ending a condition. Not taken: checking every character
literal in `operationTypes.ts` (all rules read it); writing `b <= '1' when SW(0) = '1'
else '0';` at once for `b <= SW = '1';`, as the next run gives that advice, one thing at
a time; a statement after another on the same line (§ 1.8 reads one per line); and
`not '1'` alone.

Round 3: fixed a comparison on more than one line taken as the whole value; a slice
written `3 downto(0)`, which was not read as a slice (`isRangeText` now finds `to` and
`downto` as words); a slice with one known end below 0 or outside its vector; and a
vector of no bits (`0 downto 1`), which now gets no advice of this kind. Not taken: an
index outside its vector (`not SW(11)`) kept in the example, as the next run says so.

Round 4: fixed a regression of round 1's guard, which took § 1.3's advice from `b <= flag
= true;` and `b <= state = idle;` (it now refuses only sides of known types that no
comparison takes); the declarations' range reader now reads `3 downto(0)` as
`isRangeText` does; a slice is checked against each known end of its vector
(`WIDTH downto 4`); an index too large to count to is no index; and the whole vector is
offered only when every vector in the value has, on its own, the target's number of bits.

Round 5: a bit string is written out only up to 64 bits (`MOST_WRITTEN_BITS`): a vector of
10⁹ bits stopped the advice with *Invalid string length*, in § 1.8 and § 1.12's advice too;
a range is split at its one `to` or `downto` outside parentheses, not at one in its bound;
a comparison or `"="` the student declared is left alone; an array of integers is no
condition to compare with bits; a calculated bit with a literal that is no bit gets no
example.

Round 6: the lowest bit of a vector whose range has another range in its bound is read
with the same top-level split (`rangeParts`); § 1.3's `'1' when … else '0'` is not offered
when the student declared the comparison, as which of the declarations is meant is not
read; and a comparison example never compares a bit with itself (`SW(0 downto 0) = SW(0)`).

Round 7: a calculated vector compared with one of its bits, `(not SW(0 downto 0)) =
SW(0)`, no longer gets that bit in its example; a value of more than 1000 characters is
not read (2000 operands in an `assert` stopped the advice). Not taken: `SW = SW(SW'low)`
gets `SW(0) = SW(SW'low)`, which compiles; no index is worked out from an attribute.

Round 8: round 7's check took the example from `(SW and KEY(0)) = '1'`, as `KEY(0)` is on
the line; only the bits the example picks are checked now. The limit of 1000 characters
moved to `parseOperations` (`vhdlOperations.ts`), so that no rule walks a deeper tree.

Round 9: a comparison example takes only bits neither side uses (`unusedBit`), and none at
all when there are none, as in `(SW(0 downto 0) xor SW(0)) = (SW(0) xor SW(0))`;
`SW'range(1)` is a range, not an index; an array of two dimensions is a type that is not
known; and `conditionAsBit` and `conditionAtCaret` were split to the complexity limit of
the clean-code rules.

Round 10: `SW'range(DIM)` and `A(0)'range` are ranges too; the bits a value uses are
compared by their index's value (`SW((0))` is `SW(0)`), also `g(g'low)` of a vector of
unknown range, which is no longer compared with itself.

Round 11: a range attribute is read with what its parentheses hold left out, so
`SW'range((1))` and `SW((0))'range` are ranges; `g((g'low))` is `g(g'low)`.

Round 12: an `integer_vector` or `boolean_vector` as a condition gets no advice of bits,
as GHDL measured (`if vals then`).

Round 13: a nit only, taken: the test of round 12 checks that there is no advice at all.

### 1.14 A calculation with vectors of bits: numeric_std_unsigned (2026-12-15)

`SUM <= ('0' & A) + ('0' & B);` with `A`, `B` and `SUM` of type `std_ulogic_vector`, and
only `std_logic_1164` used, gave GHDL's `no function declarations for operator "+"` and
no advice: the conversion of § 1.3 cannot be written around a concatenation
(`unsigned('0' & A)` is ambiguous beside an array of vectors), and the fallback read only
a single name on each side of the operator. With `numeric_std` used, `SUM <= A + B;` got
`` `A` is a `std_logic_vector` `` (it is a `std_ulogic_vector`) and
`std_logic_vector(unsigned(A) + unsigned(B))`. The course's starter file uses
`ieee.numeric_std_unsigned`, which gives vectors of bits the arithmetic of unsigned
numbers (VHDL-2008, which the board always compiles), so both now read:

> `A` and `B` are of type `std_ulogic_vector`, so `+` needs a package — add `use
> ieee.numeric_std_unsigned.all;` at the top of the file, and `+` calculates with their
> bits as unsigned numbers.

with a Quick Fix that adds the clause (§ 1.3's placement: under the last clause in front
of the unit, never under a commented one). Code: `unsignedPackageAdvice.ts`, called from
`noOperator` in `typeAdvice.ts` before any conversion.

**When.** GHDL's caret is on `+ - * / mod rem` (numeric_std_unsigned has no `**`, no
`abs` and no `-` in front) of an operation whose sides are each a vector of bits
(`std_logic_vector`, `std_ulogic_vector` or a subtype; a name, a slice or a
concatenation), a bit string of `std_ulogic` values (`"01X"`, `b"…"`, `o"…"`, `x"…"`),
a whole number as written, also in parentheses (the package takes a `natural`: an
`integer` signal may be below 0), a single bit (`'0'`…`'-'` or a `std_logic`) for `+` and
`-` only, or such a calculation; at least one side a vector, none `unsigned`, `signed` or
the student's own type. A whole number must fit in the bits of the vector beside it in
`+`, `-` and `*`, which first make it as long (`A + 16` with four bits adds 0,
`A * 17` gives 3), and left of `/` (the quotient is cut) and of `rem` (GHDL 6 stops on
a bound check); right of `/`, `mod` and `rem`, and left of `mod`, it may be longer
(`A mod 100`, `100 mod A`: measured). A division, `mod` or `rem` by a written 0 stops
the run and gets no package. All of the
calculation is checked, not only the operator GHDL points at (`(A + B) / L` has no `/`). The operation is assigned to a vector of bits, or, in a condition, compared
(`= /= < <= > >=`) with a vector, a bit string or a whole number, maybe after more
calculations (`A + B + 1 /= C`). An operator the student declared steps aside.

**Which packages.** Measured with GHDL 6.0.0 `--std=08 -fsynopsys`, `A + B` with the
package beside: `std_logic_unsigned` and `std_logic_signed` make it ambiguous
(`can't resolve overload for operator "+"`); `numeric_std`, `numeric_bit`,
`numeric_bit_unsigned` and `std_logic_arith` do not. The clause is not offered beside the
first two, nor beside `std_logic_arith`, whose legacy operators are kept apart as for
`numeric_std` (`vhdlPackages.ts`). The package declares no name the "missing package"
advice looks up: `to_integer` stays numeric_std's.

**The bits.** numeric_std_unsigned gives a result the bits numeric_std gives an
`unsigned`'s: `+` and `-` the longer side, `*` both sides (twice the vector's with a
number), `/` the left side, `mod` and `rem` the right side, or the vector's. The Quick
Fix is offered only when the assigned result has the target's bits and no calculation
inside it has fewer (`SW(3 downto 0) + SW(7 downto 4) + SW` would lose the carry of the
first sum); in a condition always. Otherwise § 1.5's conversion, which widens to the
target, is the advice, and when there is none (`LEDR <= ('0' & A) + ('0' & B);`) the
package's message with `The result has 5 bits, but LEDR has 10.` and no Quick Fix:
with the package the run would stop with a bound check failure.

**Beside numeric_std.** A student who uses `numeric_std` may think it is enough, so the
message adds `` `numeric_std` calculates only with `unsigned` and `signed`: to use only
it, convert instead, `std_logic_vector(unsigned(A) + unsigned(B))`. `` The conversion
wraps each vector of the calculation as written, also inside a concatenation
(`std_logic_vector(('0' & unsigned(A)) + ('0' & unsigned(B)))`); in a condition, for
a concatenation of single bits (`L & M`), and when the cast would be around a
concatenation (`(A + B) & C`), whose conversions would be ambiguous, only the first
sentence. Only `use ieee.numeric_std.all;` counts: `use ieee.numeric_std.signed;`
makes no `unsigned` visible.

**What else the clause changes.** With the package, `=` and `/=` between vectors of
different lengths compare numbers: `A /= "11"` with `A = "0011"` is true without it and
false with it (measured). The clause is still the advice: it is what the course's
starter file uses, and a selective `use ieee.numeric_std_unsigned."+";` would be new to
a beginner. Without `numeric_std` the package alone is the simplest step and nothing
is added.

Measured: every Quick Fix above, and each conversion the message shows, compiles,
elaborates and runs with GHDL 6.0.0 (`--std=08`); the teacher's two designs and 40 more
statements. The message of § 1.3 now names the declared type (`std_ulogic_vector`), not
the family's `std_logic_vector`.

Not covered: a calculation inside a call or cast (`std_logic_vector(A + B)` keeps § 1.3's
advice); `to_integer(A)`, `shift_left(A, 1)`, `A sla 1` and `A = 5`, which the package
also gives (§ 1.8's advice stays); a comparison with a single bit (`A + 1 = L`), whose
§ 1.8 conversion fails at the `=` as before.

#### Review

Advice first: Codex read both designs and recommended the clause as the advice and the
Quick Fix where it fits, the conversions where they widen, and a word on numeric_std for
a student who uses it (which the teacher also asked for).

Round 1: the whole calculation is checked (`(A + B) / L`, `A + B + U`); a number that
does not fit in the vector's bits gets no package (`A * 16`, `A + 16`); literals must be
`std_ulogic` values (`'2'`, `"abcX"`); `A + (1)` is a whole number; a product wider than
the remainder around it does not stop the Quick Fix (only a narrower calculation inside
does); `use ieee.numeric_std.signed;` shows no conversion; a concatenation of single
bits is named as a whole and gets no conversion. Not taken: a selective `use` clause in
place of `.all` (see above).

Round 2: the sides are read once each, from the bottom up (a chain of ten `+` took two
seconds); an operator of the student's own anywhere in the calculation, not only at the
caret, means no package; a bit string's letters are upper case as `std_ulogic` has them
(`"000x"` is none), also inside a concatenation (`'2' & B`); an empty vector (`""`) has
no bits to calculate with; the conversion is not shown when `unsigned` would be
ambiguous (numeric_bit in use) or is a name of the student's own. Not taken: `A + 16`
with numeric_std still gets the older conversion (§ 1.5): in `+` and `-` the bits cut
are bits a four-bit sum drops anyway, and it compiles and runs. Left as they were,
before this section too: the older conversion for `A + "000x"` and `A + ""`.

Round 3: no package for a division, `mod` or `rem` by a written 0 (`A / 0`,
`A mod "0000"`), which stops the run; a concatenation whose type only its use gives
(`'0' & '0' & A(1 downto 0)`) is read from its parts; an element of an array of vectors
(`mem(0)`) is not named by the array's type; VHDL-2008 bit strings with `X`, `Z` and
the other letters (`B"01XZ"`); no conversion when `std_logic_vector` is not visible
(`use ieee.std_logic_1164.std_ulogic_vector;`). Left as before: the older conversion
for `A / 0`.

Round 4: the calculation is followed out through a concatenation (`('0' & (A + B)) / L`
has no `/` for a bit); the note on numeric_std takes the conversion, not a flag. Not
taken: holding the Quick Fix back when another statement in the file would lose a
carry with the package (`S5 <= (A + B) + SW(4 downto 0);`). A `use` clause is for the
whole file, which is what the teacher asked for; with it, `A + B` has the bits of `A`
in every statement, as in any design written with the package. That statement's own
widening advice (§ 1.5) is given while the package is not used.

Round 5: the number rules above were measured and made per operator and side (before,
`100 mod A` got no package, and `100 rem A` would have been as wrong as `100 / A`); a
concatenation with a `std_logic` in it is a vector, named as a whole
(`'0' & '0' & SW(1) & SW(0)`); a calculation inside a concatenation keeps its bits for
the note (`LEDR <= '0' & (A + B);` says 5 bits, not 10), while a narrower calculation
inside still holds the Quick Fix back.

Round 6: the conversion keeps a space after an operator written right before a
parenthesis (`A mod(B)` gives `unsigned(A) mod unsigned(B)`); a divisor of zeros written
as a concatenation (`"00" & "00"`) is a written 0.

Round 7: a divisor of zeros is read through its parentheses (`"00" & ('0' & '0')`); a
number above `natural'high`, 2147483647, gets no package; the widening advice names a
slice by its declared type too (`A(3 downto 0)` is a `std_ulogic_vector`), with the
same helper as the package advice; the test helper finds `mod(` and says when the
operator is missing.

Round 8: a name with no bits (`B(0 downto 1)`, a reversed slice) is converted with the
rest, so the conversion has no `std_logic_vector` left next to an `unsigned`.

Round 9: a logical operation that names no vector is named as a whole
(`(L and "0010") + 1`), with no conversion. Left as before: a based integer literal
(`16#0F#`) gets no package, and the older conversion reads it wrong, as it did before
this section; the operation parser does not know based literals.

Round 10: nothing changed. Left as before: a calculation in the same condition as
`clk'event` (`if clk'event and clk = '1' and A + 1 = 5`) gets the older advice, with
no Quick Fix, because the operation parser does not read attributes. Measured: the
course's forms, `rising_edge(clk) and A + 1 = 5` and an `if A + 1 = B` inside
`if rising_edge(clk)`, get the package and its Quick Fix, which compiles and runs.

Round 11: the carry is checked in every calculation of the value, also inside a
concatenation: `(A + B + D) & "00"` and `(A + B + D) & '0' & '0'` get no Quick Fix
(the four-bit `A + B` would lose its carry). Each calculation is held against those it
is made of, so a sum the student pads (`'0' & (A + B)`) is as written and keeps it.

Round 12: no conversion is shown when the cast would be around a concatenation
(`D <= (A + B) & C;`): with an array of `unsigned` in the design, `&` could make either
(§ 1.3). The Quick Fix stays.

Round 13: inside a concatenation, logical operation or shift only the bits and bit
strings are checked as written, so a shift by a constant (`B srl N`) gets the package
as `B srl 1` does; a divisor of `L`s (`"000L"`) is a written 0, as numeric_std reads it.

Round 14: the carry check leaves a shift count out (`B srl (SHIFT - 1)` calculates a
number, not bits), so it gets the package as `B srl SHIFT` does.

Round 15: nothing changed. Left as before: a logical operation around a calculation
(`if ((A + 1) and "0011") = 0`) is not followed, and gets the older advice, whose
conversion of one operand does not compile there, the same gap as `A + 1 = L` above.
Following logical operations would need their own rules for widths; not done in this
section.

Round 16: no findings.

### 1.15 numeric_std, which Quartus Prime Lite compiles (2026-12-15)

§ 1.14's advice does not survive the board's own tool. With `use
ieee.numeric_std_unsigned.all;` Quartus Prime Lite 25.1std stops at the clause:
`Error (10481): … design library "ieee" does not contain primary unit
"numeric_std_unsigned"`, with the file set to VHDL-2008 and with the whole project set
to it. Quartus Lite's VHDL-2008 is a subset: the package's own source, shipped in
`libraries/vhdl/ieee/2008`, does not parse there (`?=` and the other matching operators
are syntax errors), and a copy without them compiles but still gives `std_logic_vector`
no `+`: Quartus Lite keeps `std_logic_vector` and `std_ulogic_vector` as two types, as
VHDL-1993 did. Only Quartus Pro, which has no Cyclone V, has the package. The advice
now writes the calculation with numeric_std instead.

**Measured** with `quartus_map --analysis_and_elaboration`, every case in VHDL-1993 and
VHDL-2008 mode alike, the teacher's `std_ulogic_vector` design and the same with
`std_logic_vector`:

| Written | Quartus Lite |
|---|---|
| `SUM <= std_ulogic_vector(unsigned(A) + unsigned(B));` | compiles |
| `SUM <= std_logic_vector(unsigned(A) + unsigned(B));`, `SUM` a `std_ulogic_vector` | `Error (10409)`: the conversion's type must be the target's |
| `std_ulogic_vector(('0' & unsigned(A)) + ('0' & unsigned(B)))`, `resize`, `mod`, `/`, a number, a bit string | compiles |
| `A when unsigned(A) + 1 = unsigned(B) else B`, `unsigned(A) + unsigned(B) > 5` | compiles |
| `unsigned(A) + SW(9)`, `unsigned(A) - '1'` (a single bit beside an `unsigned`) | `Error (10327)`: no `+`, no `-` (VHDL-2008 added them to numeric_std) |
| `use ieee.std_logic_unsigned.all;` and `A + B` | compiles for `std_logic_vector`, no `+` for `std_ulogic_vector` |

So numeric_std is the advice, with the target's own type around the result, and
`std_logic_unsigned` is not (the course's designs are `std_ulogic_vector`).

**The advice.** For the calculations § 1.14 reads:

> `A` and `B` are of type `std_ulogic_vector`, which has no `+` — calculate with
> `unsigned` from `numeric_std`: `std_ulogic_vector(('0' & unsigned(A)) + ('0' & unsigned(B)))`.

Each vector of the calculation is wrapped as written, also inside a concatenation, and
the result is cast to the target's own vector type: `std_ulogic_vector(…)` for a
`std_ulogic_vector`, also through a subtype (`subtype word_t is std_ulogic_vector(…)`)
or an array's element (`mem(0)` of an array of `std_ulogic_vector` or of such a
subtype), and
`std_logic_vector(…)` for a `std_logic_vector`. A target of any other type gets no
conversion from here. The Quick Fix writes it in place of the value and adds `use
ieee.numeric_std.all;` when the file lacks it (*Convert it and add `use
ieee.numeric_std.all;`*), in one step. It is offered when § 1.14 offered the clause: the
result has the target's bits and no calculation inside loses a carry. Otherwise § 1.5's
conversion, which widens to the target, or, when there is none, the message with `The
result has 5 bits, but LEDR has 10.` and no Quick Fix, as before.

What Quartus Lite needs, beside the cast:
- A single bit beside a vector in `+` or `-` is written as a vector, `('0' & L)`, with
  the parentheses of a calculated bit kept (`('0' & (L xor M))`: `&` binds before
  `xor`); a written `'0'` or `'1'` as the number: `std_logic_vector(unsigned(A) - 1)`.
  `('0' & L)` has two bits, which the bits check counts: a 1-bit vector and a bit
  (`C(0 downto 0) <= A(0 downto 0) + L;`) get no Quick Fix.
- A concatenation of single bits is qualified, `unsigned'(L & M & L & M)`, for
  `unsigned(L & M)` would be ambiguous (§ 1.3); one with a calculation inside is not
  converted.
- A calculation inside a concatenation gets its own cast, so that no cast is around the
  concatenation: `'0' & std_ulogic_vector(unsigned(A) + unsigned(B))`,
  `std_logic_vector(unsigned(C) + unsigned(C)) & C`; a vector of the other type beside
  it is cast as well (`… & std_logic_vector(B)`), for Quartus Lite does not
  concatenate the two types.
- A word right before the rewritten comparison keeps a space: `if(A)+1=B` becomes
  `if unsigned(A)+1=unsigned(B)`.
- Where no Quick Fix compiles, the advice says why, and the older advice (§ 1.5) is
  not given: a single bit beside a vector whatever the target (`U <= A + L;`: write
  it `('0' & L)`; beside a 1-bit vector `unsigned'(0 => L)`), in a function's argument
  too; a logical operation of a vector and a bit, at any depth (`B and L`, `U and L`:
  write it `B and (B'range => L)`), or of a `std_ulogic_vector` and a
  `std_logic_vector` (`B and C`: cast one); numeric_std used only in part
  (`use ieee.numeric_std.unsigned;`: its operators are not visible, use `.all`; an
  architecture with no clause of its own is not that). Other operators keep their
  advice there. Only the calculation at GHDL's caret is looked at, inside an `and` or
  `or` of conditions (not of vectors: `(A + B) and L` is looked at whole); the
  vector types of `B and C` are followed through `not`, logical operations,
  concatenations (`'0' & B`) and casts.
- A number or bits that the older advice would keep as written, where a calculation
  with `unsigned` does not take them, are explained, with no Quick Fix: a division by
  0, bits other than 0 and 1 (`"000x"`), a number with more bits than the result
  (`C <= A + 16;` into 4 bits: numeric_std would cut it to 0; `S5 <= A + 16;` keeps
  its Quick Fix; in an argument or a condition, the parameter's bits or else those of
  the vector or calculation beside it; not the divisor of `mod`, `/` and `rem`; not
  into an `integer`, whose conversion calculates with integers); a character that is
  no `std_logic` value (`'2'`, `'x'`), anywhere in a side (`B(3 downto 1) & '2'`). These
  are checked before any conversion. Only the calculation at GHDL's caret is checked,
  and only what is calculated with (`B = "ZZZZ"` beside it is no calculation); a number
  beside a number (`16 / 2`) or compared with an `integer` (`A + 16 = N`) is not cut.
- A concatenation of bits beside the calculation, `not (L & M)`, has no one type: no
  cast is written around it, and there is no Quick Fix.
- In an argument, the same checks as in an assignment, and a parameter of type
  `std_ulogic_vector` (or a subtype of it) gets the `std_ulogic_vector` cast:
  `g(std_ulogic_vector(unsigned(A) + unsigned(B)))`.
- A bit beside a 1-bit vector is not written `('0' & L)`, in an assignment or a
  comparison: the sum would have two bits (`A(0 downto 0) + L = 0`).
- In a concatenation, every vector of the other type beside the calculation is cast
  (`std_logic_vector(not B)`), and a cast to the other type renamed
  (`std_ulogic_vector(U)` → `std_logic_vector(U)`).
- A word right before or after a rewritten part keeps a space: `A+('1')then` →
  `unsigned(A)+1 then`.
- A logical operation that names no vector (`(L and "0010") + 1`) gets no conversion
  from here.

In a condition the comparison around the calculation is rewritten, every vector of it
converted, a number or bit string left as written: `if (A + 1 = B + C) and L = '1'` gets
`unsigned(A) + 1 = unsigned(B) + unsigned(C)`, with the same Quick Fix on the
comparison; its parentheses and the rest of the condition stay as written.

**When there is no conversion.** No advice from here, and the older advice is given:
numeric_std used only in part (`use ieee.numeric_std.unsigned;` makes the type visible
but not its operators, `use ieee.numeric_std.signed;` not even the type); a package
that clashes with numeric_std (`numeric_bit`); `unsigned`, `std_logic_vector` or
`std_ulogic_vector` a name of the student's own; beside `std_logic_unsigned`,
`std_logic_signed`, `std_logic_arith` or `numeric_std_unsigned`, as in § 1.14. No
sentence on numeric_std "calculating only with unsigned and signed": the headline names
it.

**§ 1.5's conversion.** The older advice made the same cast mistake: `S5 <= A + B;`
with `numeric_std` and a five-bit `std_ulogic_vector` target got
`std_logic_vector(resize(unsigned(A), 5) + resize(unsigned(B), 5))`. When the target of
an assigned calculation is a `std_ulogic_vector` (also through a subtype or an
element), the outermost `std_logic_vector(…)` of that rewrite is now
`std_ulogic_vector(…)`, before the headline and the Quick Fix are made from it.

**Measured.** Every Quick Fix above, applied to a file by the editor's own edit
(`quickFixEdit`), compiles and elaborates with GHDL 6.0.0 (`--std=08`) and compiles with
Quartus Prime Lite 25.1std in VHDL-1993 and VHDL-2008 mode: the teacher's two designs, a
single bit and a written bit, a padded sum, a calculation before a concatenation, a
qualified concatenation of bits, a subtype and an array element as targets, `*`, `mod`,
a number, the widened § 1.5 rewrite, a comparison after `when`, one inside `if (…)
and …` a compact `if(A)+1=B`, `A+('1')then` and `A+'1'and` (those files' `process (all)` is VHDL-2008, so 2008
mode only), a calculated bit `(L xor M)`, a concatenation with a vector of the other
type (`B`, `(not B)`, `std_ulogic_vector(U)`), and an element of an array of a
subtype; and the advised forms `U <= unsigned(A) + ('0' & L);` and
`unsigned(B and (B'range => L))`, and `unsigned(A(0 downto 0)) + unsigned'(0 => L) = 0`;
and an argument of a `std_ulogic_vector` parameter.

**What the advice does not guess.** A rewrite or a Quick Fix is written only where the
advice knows every part; anything else gets a plain explanation, or no advice:
- A call that the advice cannot type, in the condition or value at GHDL's caret, gets
  no advice from here or from § 1.5: a function of the file's own (`val(B)`,
  `zero_word`), a conversion to a type of its own (`word_t(U)`) or one it does not know
  (`std_logic(B(0))`). What it returns is not read. A call in another condition
  (`ready(B) and A + 1 = C`) leaves the advice.
- A single bit beside a vector gets one instruction, never a written-out calculation:
  write the bit as `('0' & L)`, or `'1'` as the number `1`, and each vector as an
  `unsigned`, as `unsigned(A)`. When the result goes to a wider target or parameter
  (`S5 <= A + L;`), the vectors are to be made as wide with `resize`, with an example
  of a narrower one (`resize(unsigned(A), 5)`). When it is used as an `integer`, the
  instruction is to calculate with numbers (`to_integer(unsigned(A))`).
- A concatenation that a `not`, a logical operator or a shift takes beside the
  calculation (`(A + 1) & not (B & C)`, `(A + 1) & ((X & Y) srl 1)`) gets no Quick Fix:
  the cast of the whole does not reach into it.

Code: `vectorCalculationAdvice.ts` (was `unsignedPackageAdvice.ts`), called from
`noOperator` in `typeAdvice.ts` as before; the § 1.5 cast in `typeAdvice.ts`'s
`assignedArithmetic`. `NUMERIC_STD_UNSIGNED` stays in `vhdlPackages.ts` only for what
clashes with it.

Not covered: the § 1.3 conversions of a value that is no calculation (`SUM <= U;` with
`U` an `unsigned` still gets `std_logic_vector(U)`, as does an argument, whose
parameter's declared type the advice does not keep), a logical operation
of a vector and a single bit inside a calculation, is converted as written although
Quartus Lite has no such `and` (nor has it for the student's `B and L`); a student who
already wrote `use ieee.numeric_std_unsigned.all;` gets no message from GHDL, so none
from here: the design check warns about it (`docs/impl_sim_only_warnings.md` § 3.6).
Also not covered: a bit inside arithmetic of its own in the sum (`A + L + (M + 3)`,
whose `('0' & M) + 3` keeps 2 bits); a shift of a `std_logic_vector` in the calculation
(`A + (B srl 1)`), which Quartus Lite does not compile as the student wrote it either.
Not changed: a value the § 1.15 conversion does not read (a number does not fit beside
its vector) keeps the older rewrite of `valueRewrite.ts`, which widens a sum to the
target's bits where it can (`(A + 16) + S5` with `resize`) and takes a number cut in a
`+` as bits the sum drops; its widening stops at a concatenation, so
`S5 <= A + 16 + ('0' & B);` calculates `A + 16` in 4 bits, as § 1.14's
`numeric_std_unsigned` did. The number check uses the target's bits only where the
conversion widens to them.

#### Review

Plan, round 1 (Codex): taken: a single bit beside a vector would have fallen back to
the older `unsigned(A) + L`, which Quartus Lite rejects, so it is written as a vector
instead of being dropped; `use ieee.numeric_std.unsigned;` and `.signed` get no
conversion; a subtype or array-element target is cast by its base or element type, and
a type that is neither gets none; the § 1.5 cast is changed before the headline is
built, not after; the comparison is rewritten in its exact span, with tests for
parentheses and the rest of the condition; logical operations and shifts were measured
(only `unsigned(B) and L` fails). Measured and taken from round 1's suggestion to
qualify: `unsigned'(L & M)`, and a cast per calculation inside a concatenation, so
neither steps aside. Not taken: `to_stdulogicvector` and the § 1.3 conversions of
other values (not calculations, outside this change; see Not covered); an explanation
without an example when numeric_std clashes (as before § 1.14); `(A + B) * C`, where
the older § 1.5 fallback may lose a carry (as before, not changed here).

Code, round 1 (Codex): the older widening advice wrote `resize(unsigned(A), 5) + L`:
with a single bit beside a vector, and with numeric_std used only in part, it gives no
Quick Fix now; a bit and a qualified concatenation no longer overlap (a concatenation
with a calculation inside is not qualified); a calculated bit keeps its parentheses,
and `'1'` is written `1`; `('0' & L)` counts two bits, so a 1-bit vector loses its
Quick Fix instead of a run that would stop on the bits; a vector of the other type in a
concatenation is cast; an array of a subtype is followed to its base; a word before the
comparison keeps a space. Tests that checked the removed sentence (`convert instead`)
check the conversion or the Quick Fix now; with `use ieee.std_logic_1164.std_ulogic_vector;`
the fix is the § 1.5 conversion with the `std_ulogic_vector` cast, which compiles.

Code, round 2 (Codex): a 1-bit vector beside a bit in a comparison kept the two-bit
`('0' & L)`: the bits rule is in the calculation now, wherever it is; `U <= A + L;` and
`A + L + U` still got the older Quick Fix with `+ L`, and `A + (B and L)` one with
`unsigned(B and L)`: both are explained instead, with no Quick Fix; `(not B)` and
`std_ulogic_vector(U)` beside the calculation are cast; a word after the rewrite keeps
a space; numeric_std used in part stopped the advice on `not` and `and` too (it is only
for arithmetic now), and let the older advice show a conversion; one analysis gives
the advice and whether it is the only one.

Code, round 3 (Codex): `not (B and L)` and `U and L` inside the calculation, and
`B and C` of two vector types, still got a Quick Fix: every logical operation in a
side is checked now, and both are explained; the older advice's Quick Fix kept
`A + 16` into 4 bits, `A / 0` and `"000x"` (as before § 1.15): its explanation stays,
its Quick Fix goes; `f(A + L)` got the argument's Quick Fix: the argument is checked
first; the 1-bit advice said `('0' & L)`, which changes the result: it says
`unsigned'(0 => L)` now; a bit in another condition than GHDL's was underlined; an
architecture in a file of its own was said to use numeric_std in part.

Code, round 4 (Codex): `(A + B) and L` still got a Quick Fix (a calculation counts
as a vector in a logical operation now, and an `and` bounds the part at the caret only
between conditions); `(not B) and C` and `B and std_logic_vector(U)` escaped the type
check (followed through now); a `std_ulogic_vector` parameter got a `std_logic_vector`
cast; in an argument, numeric_std in part and unsafe numbers were not checked; unsafe
numbers kept the older headline, which showed the calculation with them: they are
explained now; `'2'` was advised as `('0' & '2')`. Not changed: `to_integer(A + 1)`
and `unsigned(A + 1)` get the older operand advice, `to_integer(unsigned(A)) + 1`
inside the call, which neither compiler takes (as before § 1.15; a call around the
calculation is not read here).

Code, round 5 (Codex): `f(A + B + 16)` was not checked (the bits of a calculation
beside a number are read now); a bit string in `C xor "1111"` hid the other type (it
takes the type beside it); `not (L & M & L & M)` got an ambiguous cast; `'2'` kept the
older Quick Fix (explained now); round 4's number check took `N <= A + 16;`'s Quick
Fix and `U <= A mod 16;`'s, and looked at `B = "ZZZZ"` in another comparison: it is for
an `unsigned` result, the calculation at the caret, and the sides that may not be
longer; the 1-bit advice after `A(0 downto 0) + B(0 downto 0)` said `('0' & L)`.

Code, round 6 (Codex): `f(A + U + 16)` was not checked (the bits of a `+` with an
`unsigned` are read now); `D xor ('0' & B(2 downto 0))` hid its two types (followed
through the concatenation); round 5's number check took the Quick Fix of `A + 16 = N`
and `A + (16 / 2)`; `'2'` inside a concatenation and `"000X"` beside a vector got a
Quick Fix (all of each side is checked, before the conversion); `'x'` was taken as a
`std_logic` value.

Code, round 7 (Codex): `D + "0000_0001"` got a Quick Fix, though only a bit string may
have an `_` (it is explained now, with `B"0000_0001"` to write), and `B"000X"` passed
round 6's check (each notation is checked with its own digits; this also takes round
3's Quick Fix of `C + B"01XZ"`, whose `X` and `Z` are no number); `B xor (C sll 1)` hid
its two types (a shift is of the type of its vector); `f(A * U + 256)` was not checked
(a product's bits are numeric_std's rule for `*`, 8 here, so 256 is cut).

Code, round 8 (Codex): `if D + 1 = "0000_0001"` got a Quick Fix (the other side of the
comparison is checked too); `W <= (A + 16) & U` took the target's 8 bits for `16`,
though a sum in a concatenation keeps its own 4 (only the calculations the conversion
may widen, down from the value through calculations, take the target's bits);
`C <= (D + 16) mod "1010"` lost HEAD's Quick Fix, `16` checked against the target's 4
bits (a number is checked against the larger of the target's bits and those beside
it); `f(A + (U sll 1) + 16)` and `f(A + (not U) + 16)` were not checked (a shift, a
`not` and a logical operation keep their vector's bits).

Code, round 9 (Codex): `if not (D + 1 = "0000_0001")` skipped round 8's check, and
`if not (A + 16 = N)` lost HEAD's Quick Fix (a `not` of a condition is read through,
like `and`); `D <= (A + 16) * 2` took the target's bits for `16` (only the operators
`valueRewrite.ts` widens the operands of pass the target's bits down; the value's own
product keeps the older advice, which says how numeric_std cuts its number);
`A + ('0' & U) + 32` and `f(A + (U & U) + 256)` were not checked (a concatenation has
its sides' bits, a single bit one); `A + (B(3 downto 1) & 'X')` got a Quick Fix (a
`std_logic` bit other than `'0'` and `'1'` is no number either).

Code, round 10 (Codex): `if rising_edge(L) and A + 16 = N` lost HEAD's Quick Fix and
`... and D + 1 = "0000_0001"` got one (`rising_edge` and `falling_edge` are conditions);
`if not (A + U + 16 = 0)` skipped the width check (only an `integer` object, not a
written number, makes the comparison one of integers); `C <= (A(1 downto 0) + 1) & (not
(L & M))` fell back to the older `to_integer` rewrite, which does not compile (the
advice says to give the bits a signal of their own, after which the conversion compiles;
a qualified `std_logic_vector'(L & M)` is not offered, as the parser does not read it);
`f(A + 'X')` was advised as `('0' & 'X')` (the number check comes first in an argument
too). `S5 <= A + 16 + ('0' & B);` is under *Not changed*.

Code, round 11 (Codex): `if A + 16 > 20` lost HEAD's Quick Fix, and `if A + U + 16 = N`
skipped the width check (a comparison with an `integer`, a written number too,
calculates with integers unless an `unsigned` or `signed` is in it, which keeps it an
`unsigned`); `C <= A + K + 16` with `K` a `natural` hid the sum's 4 bits (a named
number has no bits of its own); `if A(1 downto 0) + 1 = not (L & M)` got the older
`to_integer` rewrite (the other side of a comparison is checked for bits of no one
type too); `C <= 16 / A` was said to cut 16 to 0, though GHDL 6's `numeric_std`
divides the whole number and cuts the quotient (said so now); `A1 + U1 + L` with 1-bit
`A1` and `U1` was advised `('0' & L)`, which gives the sum two bits (the bits of the
sum beside the bit are read too: `unsigned'(0 => L)`).

Code, round 12 (Codex): `if A + 16 > U` lost HEAD's Quick Fix (an `integer` compares
with an `unsigned` too: only an `unsigned` or `signed` in the calculation keeps it one);
`if A(1 downto 0) + STEP = not (L & M)` got the older `to_integer` rewrite (bits of no
one type are looked for where the conversion does not read the calculation too), and
`C <= A + (not (L & M))` got no advice (an operand of a calculation that inverts bits
of no one type is explained; a bare `L & M` is still written `unsigned'(L & M)`);
`if T + L + M = 0` with a 1-bit `T` was advised `('0' & M)` (a single bit in `+` or
`-` has no bits of its own); `C <= 16 rem A` was said to cut 16 to 0, where GHDL 6's
`numeric_std` stops the run (said so now).

Code, round 13 (Codex): round 12's check took the padded sum of `SUM <= ('0' & A) +
('0' & B) + 1` for bits of no one type (only a `not` or a logical operation of such
bits is one now), and looked into another condition than the caret's (`if A + 1 = N
and B + (not (L & M)) = 0`: the part at the caret only); `if A + 16 > N + 1` and
`if 16 rem A = N + 1` lost the conversion to integers (the side of the caret and the
other, a calculation too, are told apart); `f(A + (not (L & M)))` got no advice (the
explanation is given in an argument too).

Code, round 14 (Codex): `if S5 + 1 = ('0' & U)` lost its Quick Fix (bits of no one
type are only single bits and bits written alone, not `'0' & U`); `if A - 16 = -1`
lost the conversion to integers (`-1` and `(-1)` are numbers); `if A + 1 = U + 16`
checked no side (the caret's side is calculated with integers, the other keeps its
type, so its `16` is said to be cut); `f((A(1 downto 0) + 1) & (not (L & M)))` got a
Quick Fix that joins an integer with bits (bits of no one type concatenated with the
calculation are explained instead).

Code, round 15 (Codex): `f((A(1 downto 0) + 1) & (L & M))` still got that Quick Fix
(a concatenation in parentheses is one part of the one around it); `if A - 16 = -N`,
`abs N` and `-(N + 1)` lost the conversion to integers (a sign or `abs` keeps the type
it is in front of); `if A(1 downto 0) + 1 = (L & M) sll 1` got a Quick Fix that leaves
the right side of no one type (a shift is read by the bits it shifts).

Code, round 16 (Codex): following round 15's advice for `f((A(1 downto 0) + 1) & (L &
M))`, a signal `bits` for `L & M`, still left a Quick Fix that joins an `integer` with
bits, as did `f((A + 1) & B)` and another pair of parentheses: in an argument, a
calculation joined with `&` is now given a signal of its own (`sum <= A(1 downto 0) +
1;`), whose assignment the conversion then reads; `if A - 16 = -N - 1` lost the
conversion to integers (a calculation of numbers, signs and `abs` included, is one);
`not ((L & M) sll 1)` hid its bits of no one type (a `not` is read through as a shift is).

Code, round 17 (Codex): round 16's rule took away the Quick Fix of `f('0' & (A + 1))`
for an `unsigned` parameter, whose conversion is `unsigned(A) + 1`, and missed `D <=
(not (A + 1)) & C`, whose Quick Fix wrote `not (to_integer(unsigned(A)) + 1)`. The rule
is gone: the Quick Fix itself is read now (`withoutIntegerAmongBits`, for every advice of
the operator rule, in a value and an argument alike). Where the value it leaves has a
calculation with `to_integer` taken by `&`, `not`, a logical operator or a shift, the
advice gives the calculation a signal of its own instead, with no Quick Fix. `if A + U =
"00" & L & M` lost its Quick Fix (an `unsigned` in the calculation types the bits);
`T <= T + ((L & M) sll 1)` got no advice (a shifted operand is read as an inverted one is).

Code, round 18 (Codex): the check of round 17 took `(A + U + to_integer(unsigned(B)))
srl 1` for an `integer` (only the calculation the Quick Fix changed is read now, and
only one with no `unsigned` or `signed` in it is an `integer`); `if A + 1 = T & (not (L
& M))` and `T & ((L & M) sll 1)` got a Quick Fix that compares an `integer` with bits (a
comparison of the changed calculation with bits of no number type is withheld too, with
the advice to give those bits a signal of their own); `if A + U + ((L & M) sll 1) = 0`
and `not (L & M)` lost their Quick Fix (an `unsigned` in the calculation types the bits).

Code, round 19 (Codex): `if A + STEP = not B` and `A + STEP = "0001"` got a Quick Fix
that compares an `integer` with a vector (a comparison with any vector of bits is read
now: the advice says to convert it too, `to_integer(unsigned(not B))`, to write bits as
written as their number, `1`, or, for bits of no one type, to give them a signal; GHDL
and Quartus Prime Lite compile `to_integer(unsigned(T & (not (L & M))))`, but Quartus
finds no `&` for `T & ((L & M) sll 1)` converted, Error 10327, so shifted bits of no one
type get the signal); `if is_zero(B) and A + 16 = N` checked both conditions (a call of
no known type beside the caret's comparison may be a `boolean`); `if A + (not (L & M)) +
U = 0` got only an underline (an `unsigned` types the bits only beside them).

Code, round 20 (Codex): round 19's texts wrote conversions that do not compile or do
not fit: `to_integer(unsigned('1'))`, `to_integer(unsigned(not "0000"))`, `4294967295`
for `x"FFFFFFFF"` (past `integer`), and `=` for `<`. They are one text now, which writes
no conversion: the other side is bits, which the comparison (by its own operator) of an
`integer` does not take, so it must be a number or an `unsigned`; bits of no one type,
shifted ones too, still get a signal of their own. `if not is_zero(B) and A + 16 = N`
checked both conditions (a call that may be a `boolean` is read through `not` and `and`).

Code, round 21 (Codex): `U <= A + L` advised `('0' & L)` alone, which still fails beside
`A`, a `std_ulogic_vector` (the advice writes the whole operation now, `unsigned(A) +
('0' & L)`; compiled in GHDL and Quartus Prime Lite, as `unsigned(A(0 downto 0)) +
unsigned'(0 => L)`); a function of the file is read by the type it returns: `if A + 1 =
double(B)`, a `std_ulogic_vector`, gets no Quick Fix, and `if A + 16 < limit(B)`, a
`natural`, keeps the conversion to integers.

Code, round 22 (Codex): the bit advice wrote too little: `U <= A + B + L` advised
`('0' & L)` beside a sum still of vectors of bits, `T + L + M` left `L` a bit, and `f(A
+ M)` gave an `unsigned` to a `std_ulogic_vector` parameter. It writes the operation
around the bit now, every bit and every `std_(u)logic_vector` in it converted, cast to
the target's or parameter's vector type when it is all the value: `unsigned(A) +
unsigned(B) + ('0' & L)`, `unsigned(T) + unsigned'(0 => L) + unsigned'(0 => M)`,
`f(std_ulogic_vector(unsigned(A) + ('0' & M)))` (each compiled in GHDL and Quartus Prime
Lite, VHDL-1993 and 2008). A function's return type is read past a parameter list with
`;` and through a subtype (`word_t`), and a call's `unsigned` result types the bits it is
in (`not val(B)`).

Code, round 23 (Codex): round 22's rewrite read the leaves, so it wrote `(0 &
unsigned(A))` into a concatenation, `(not ('0' & L))` (3 for `not L` of `'0'`), and left
`twice(B)` and an operand after the bit, `A + L + B`, as they were. It reads the
operands of the arithmetic around the bit now, each whole: `unsigned('0' & A) + ('0' &
L)`, `unsigned(A) + ('0' & (not L)) + ('0' & M)`, `unsigned(A) + unsigned(twice(B)) +
('0' & L)`, `std_ulogic_vector(unsigned(A) + ('0' & M) + unsigned(B))` (each compiled in
GHDL and Quartus Prime Lite, VHDL-1993 and 2008). `(val(B) & '0')`, a concatenation with
an `unsigned` result, compares with an `integer`; a function declared in a comment is not
read.

Code, round 24 (Codex): the rewrite written out since round 21 was still short where
its result goes: a wider target (`U5 <= A + B + L` needs `resize`), a logical operation
around it (`(A + L) xor B`), an integer target (`N <= A + L`). Its length and type depend
on all around it, which is the conversion's work, and the conversion cannot read a
qualified `unsigned'(…)` to take over. So the bit advice no longer writes the operation:
it says to write each bit in the calculation as a vector (`('0' & L)`, `unsigned'(0 =>
L)` beside one bit), each vector of bits as an `unsigned` (`unsigned(A)`, the first one
named), and to convert the result to the type it goes to. A function's return type is
read where a vector's is (`twice(B) + L`, `(not twice(B)) + L`, `parity(B)`, a bit, `val(B)
+ L`, an `unsigned`), and an `unsigned` result in the calculation keeps it one (`A + 1 +
val(B) = "0000"`).

Code, round 25 (Codex): a target wider than the vectors needs them widened before the
sum, or the carry is lost: `W <= A + B + L`, `W` of 5 bits, is advised `resize(unsigned(A),
5)`. A function's return type gives its bits too (`return nibble`, `unsigned(3 downto
0)`: 4), so a number too large for them withholds the Quick Fix (`num(B) + 16`) and a bit
beside a 1-bit result is written `unsigned'(0 => L)` (`low(A) + L`); a function that
returns a `std_logic` is a bit (`U + parity(B)`, `A + parity(B)`). Each advised form
compiled in GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 26 (Codex): `resize` is advised only for a sum or a difference that is all
the value: a product has the bits of both (`D <= A * B + L`, `unsigned(A)`), and `(A + L)
& M` its own; a parameter's bits count as a target's (`g(A + B + M)`, `g` of a 5-bit
`wide_t`: `resize(unsigned(A), 5)`). A function's bit is one through `not` and a logical
operation (`U + (not parity(B))`, `U + (L xor parity(B))`), and through a subtype of
`std_logic` (`return flag_t`); a function's `natural` is a number, so `U + limit(B) + 16`
keeps `U`'s 4 bits and withholds the Quick Fix.

Code, round 27 (Codex): the sum `resize` reads is that of the arithmetic, its operands
whole: `V <= A + B + (not L)` and `A + (not B) + '1'` are sums, `resize(unsigned(A), 5)`.
A conversion written like a call gives the type it names: `std_logic(B(0))` is a bit,
`integer(N)` a number (the Quick Fix of `A + 16 = integer(N)` stays). A calculation of
numbers is one (`U + lim(B) * 2 + 16` keeps 4 bits), and a function's `unsigned` gives
compared bits their type (`A + 1 + val(B) = "000" & L`).

Code, round 28 (Codex): where the conversion cannot widen a sum beside a bit, and says
only that the bits differ, the bit's advice is given: `W <= A + B + (not L)`, `W` a 5-bit
`std_ulogic_vector`, `resize(unsigned(A), 5)`; `2 * N`, a number, is an operand of the
sum. An `unsigned` makes a calculation an `unsigned` beside a concatenation (`A + 16 = V
+ ('0' & L)` keeps the Quick Fix); a conversion to a subtype gives its type (`word_t(U)`,
`count_t(N)`); `abs` of a number is one; a name that is no object may be a function
without parameters (`zero_word`).

Code, round 29 (Codex): the bit's advice replaces the conversion's only where it says how
to get the result's bits (`resize`, or numbers); `C <= S5 + L`, `C` of 4 bits, keeps the
note that they differ. A result that goes to an `integer` is calculated with numbers, or
the carry is lost: `N <= A + L` is advised `to_integer(unsigned'(0 => L))` and
`to_integer(unsigned(A))` (compiled in GHDL and Quartus Prime Lite, 1993 and 2008). `2 *
N + L` is no vector beside a bit; `flag_t(L)`, a conversion to a subtype of `std_logic`,
is a bit; a written `'1'` is advised as the number `1`, not as a vector.

Code, round 30 (Codex): `resize` is advised only where each vector of the sum is narrower
than the result: `S5 <= A + D + L`, `D` of 8 bits, keeps the note that the bits differ,
whichever comes first. Bits of no one type are qualified for a number,
`to_integer(unsigned'(SW(1) & SW(0)))`; the advice is on a bit that needs its conversion,
`L` of `A + L + '1'`, and adds "Write `'1'` as the number `1`."; `(not L)` is a bit, not a
vector; a sum in a concatenation, `N <= (A + L) & M`, is not calculated with numbers.
Each advised form compiled in GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 31 (Codex): a vector as wide as the result leaves the narrower ones to be
widened (`S5 <= A + L + C5`, `resize(unsigned(A), 5)`); the integer advice says to write
each bit as a number (`N <= A + L + M`), and a concatenation of vectors of two types has
each converted, `to_integer(unsigned(A) & unsigned(C))`. Compiled in GHDL and Quartus
Prime Lite, VHDL-1993 and 2008.

Code, round 32 (Codex): a sum to widen is written out, being all the value and its bits
known, each operand as wide as the result: `V <= U + L + W` is advised `resize(U, 5) +
('0' & L) + unsigned(W)`, an `unsigned` resized as a vector of bits is. A concatenation of
vectors of two types, under `not` too, has each converted: `(unsigned(A) & unsigned(C))
+ ('0' & L)`, `to_integer(not (unsigned(A) & unsigned(C)))`; `not(A)` keeps a space, `not
unsigned(A)`. Compiled in GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 33 (Codex): the widened sum is written out only of operands written out
whole, names, calls, slices, concatenations and `not` of them, bits and numbers; an
operand calculated in itself (`(A xor C) + L`, `((A + 1) and B) + L`, `(not (A + L)) +
M`) the advice leaves the student to widen: "each other operand as an `unsigned` of 5
bits, with `resize`". The Quick Fix casts the other vector in a concatenation under `not`,
`not (B & std_ulogic_vector(C))` (compiled in GHDL and Quartus Prime Lite, 1993 and 2008);
`not B` is cast whole, as before.

Code, round 34 (Codex): a calculation of numbers is one operand of the sum, `(N - 1)`, and
one that may be below 0 is noted after the widened sum, as after the conversion
(`negativeNextToUnsigned`, `mayBeNegative` of valueRewrite.ts). A logical operation of
vectors of two types has each converted for a number, `to_integer(unsigned(A) xor
unsigned(C))`, and the Quick Fix casts the other vector in a concatenation under a
logical operator, `(B & std_ulogic_vector(C)) and "11110000"` (both compiled in GHDL and
Quartus Prime Lite, 1993 and 2008).

Code, round 35 (Codex): the widened sum keeps an operand's parentheses as written,
`- (N + 1)` and `+ ('0' & U)`, for `+`, `-` and `&` take their operands in turn. The note
on a number that may be below 0 follows the bit's advice beside a sum of the same bits
too (`U <= A + L + (N - 1)`). The Quick Fix descends into a concatenation under a logical
operator or `not` only where it has a vector of the cast's type, so `('0' & B(2 downto 0))
and A` is cast whole. Compiled in GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 36 (Codex): a sum with a bit compared with a number is calculated with numbers
where a written number does not fit in its vectors' bits: `A + L + 16 = 20` (`A(0 downto
0) + L = 0` keeps its one bit, and the vector advice). The note on a number below 0
follows the wider-sum fallback too, and not `to_integer(U)` or a function's `natural`;
`to_integer(val(B))` is a number, so its Quick Fix stays. Where the Quick Fix converts in
a concatenation under a logical operator, it casts the operation's other operands too:
`(std_logic_vector(B(3 downto 2)) & C(1 downto 0)) xor std_logic_vector(A)`. Compiled in
GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 37 (Codex): a sum compared with an `unsigned` is calculated with numbers too
where a written number is cut (`A + L + 16 = V`); the wider-sum fallback says to resize
each vector, "a number as it is". `resize(val(B), 5)` has the type of what it is given,
and `to_unsigned`, `to_signed` theirs, so their Quick Fix stays. The Quick Fix follows
nested logical operations to a concatenation in them: `not ((std_logic_vector(B) & C) xor
D)`. Compiled in GHDL and Quartus Prime Lite, VHDL-1993 and 2008.

Code, round 38 (Codex): the wider-sum fallback is on each bit, with the note on a written
`'1'`; arithmetic in parentheses with no vector of its own (`A + L + (M + 3)`, whose
`('0' & M) + 3` has 2 bits) is not written out. `resize(sum2(A, B), 5)` reads its first
argument past the comma in it. A shift of a vector of bits beside the calculation, `(A +
1) & ((X & Y) srl 1)`, gets no Quick Fix: Quartus Prime Lite has no `srl` of a
`std_logic_vector`, cast or not (measured, Error 10327, VHDL-1993 and 2008); one in the
calculation, `C + (C srl SHIFT)`, is of its `unsigned` and keeps it.

Simplified, after round 38: the rounds from 21 on had added a reader of the file's own
function return types (`returnedType`, `resizedType`, `LIBRARY_RETURNS`,
`bareFunctionName` and others), a written-out widened sum for a bit (`widenedSum`, with
its rules for simple operands, parentheses and nested arithmetic), a note on numbers
that may be below 0, and a Quick Fix that converted inside `not`, logical operations
and shifts. Each round mostly found a case the previous round's patch missed. All four
are gone: a call the advice cannot type gets no advice; the bit advice is one
instruction, with a `resize` example of a narrower vector; a concatenation under
`not`, a logical operator or a shift beside the calculation gets no Quick Fix. Lost on
purpose: the Quick Fix for a calculation compared with a function that returns a
`natural` or an `unsigned`, and the cast inside `not (B & C)`. Round 39's findings were
against the removed code or are listed under Not covered, except the wording of a
written `'1'` in the wider-target advice, which now says "write it as the number `1`".
Measured: `resize(unsigned(A) xor unsigned(C), 5) + ('0' & L)`, `resize((unsigned(A) +
1) and unsigned(B), 5) + ('0' & L)`, `resize(unsigned(A), 5) + 1` and
`resize(unsigned(A), 5) + ('0' & L) + 1` compile with GHDL and Quartus Lite 1993 and 2008.

Code, round 40 (Codex, with the review scoped to code a beginner writes): an
underscore that no bit string may have (`"00__01"`, `"_0001"`, `"0001_"`) is advised
to be left out (`"0001"`), not given a `B`, which would still not compile.

## 2. How the advice is found

Three pure modules read what advice needs from the source, by pattern, and give up
(`undefined`) rather than guess:

- **`vhdlDeclarations.ts`**: every signal, variable, constant, port, generic,
  parameter and loop variable with its type: a vector with its range, a number with
  its range, an enumeration with its literals, or a scalar. Subtypes, array types and
  `x'range` are followed; widths like `WIDTH - 1 downto 0` are evaluated with the
  file's constants (`staticInteger.ts`). A generic's default counts as its value only
  when no `generic map` in the project could set it (the board testbench sets none).
  A slice that moves keeps its length when its ends differ by a constant
  (`i downto i - 3` has 4 bits). That is proved by algebra, not by trying values:
  the same parser reads the ends as linear forms in the changing names (sums,
  differences, multiples by constants), and the length counts only when every name
  cancels. `i downto j`, `2 * i downto i` and `i / 1024 + 3 downto 0` get none. The nearest declaration above a line wins.
- **`vhdlExpression.ts`**: the assignment on a line (a label or a case choice in front
  is skipped), its `name(…)` parts, and how many bits a value has (`a & b`, `u + 1`,
  `x"AB"`, `to_unsigned(5, 8)`, `a(5 downto 2)`), only when certain.
- **`rangeAdvice.ts`**: one list of rules per GHDL message, tried in order. For
  `bound check failure`: a function's return value, `'succ`/`'pred`, two vector lengths
  that are both known and differ, a slice,
  a vector whose value's width is unknown, a number's range, an overflow, and last a
  general direction. A number "went above" or "below" its range only when the amount
  added or subtracted is known and positive: `count + delta` may go either way. The
  direction is the sign of `value - target`, proved by the same algebra, so a chain is
  read as VHDL reads it: `count - 1 + 2` steps up. For an `integer` overflow GHDL
  checks every intermediate result, so an end is named only for one addition or
  subtraction: `i + 1` went above 2147483647, `i - 1` below -2147483648, and
  `i * 2` or `i - 1 + 2` are only said to be outside what an `integer` can hold.
  GHDL evaluates a slice before it compares widths, so a width mismatch is given
  alone only when every slice on the line is certainly inside its vector; a slice
  that certainly failed is given instead, and one that may have left its vector is
  named next to the mismatch. It points at the
  declaration that sets the limit (`relatedLine`, with the note *"value is declared here:
  integer range 0 to 3"*), or at the loop that runs too far.
- **`typeAdvice.ts`**: the student's own type names and the conversion to write, from
  one table of conversions between families (`std_logic_vector`, `unsigned`, `signed`,
  `integer`, `std_logic`, `bit`, `bit_vector`, `boolean`). The width a conversion needs is
  the target's number of bits when known, else `target'length`. Port widths come from
  the entity's declaration in any file of the project.
- **`typeFamilies.ts`**: the families and the table of conversions, which says which of
  them keep every bit and are the only choice. Only those become a Quick Fix, and
  `unsigned` to `signed` and back, with a warning (§ 1.10).
- **`vhdlOperations.ts`**: a value as a tree of operators, with VHDL's precedence,
  comparisons included (§ 1.8).
- **`operationTypes.ts`**: the type and number of bits of each node, from § 1.3's rules.
- **`operandAdvice.ts`**: the operation at GHDL's column anywhere on a line, and one
  of its sides written as the other's type (§ 1.8).
- **`logicWidthAdvice.ts`**: a value of logical operators that is a vector where a single
  bit is needed, or the other way round, and one bit of each vector in it, for an
  example (§ 1.13).
- **`valueRewrite.ts`**: the conversions written into a value. It works out the type of
  the result again, and returns nothing when that is not the type the target needs.

The last three were checked against GHDL with random values: about 29 000 statements per
run, with slices, indexes, memories, subtypes, array types of the student's own and calls
of the conversions. GHDL's real message for each went through the advice, and each file
with the Quick Fix made was compiled and run, which also checks the number of bits. Two
early fixes of 1 618 did not compile and one of 87 failed when run: the ambiguous casts
and the negative number above. Both were fixed. With the finished code, all 14 451 fixes
of the last four runs compiled and ran. Three fixes of earlier runs compiled but failed
when run, because of the values: a factor `n - to_integer(u)` that was negative, and
twice a number `rem` an `unsigned` too short for it, which fails in numeric_std without
a conversion too (`17 rem` a 4-bit `unsigned`).

Where it plugs in:

- `diagnostics.ts`: a GHDL run error without a place (`unplaced`) waits for the first
  backtrace frame (`callSite`). `DiagnosticParser` carries it from one `LOG` line to the
  next; `useDiagnostics` keeps one parser per run.
- `diagnosticAdvice.ts`: a failed run check (an error with a line but no column whose
  message is a range check) gets `rangeAdvice`'s advice, in a `LOG` line as in an
  `ERROR` frame. A design's own `report`/`assert` text has a column, so it never does:
  the advice plan's § 4.12 concern still holds. Analysis errors get two more rules,
  `rangeError` and `typeError`, first in the list.
- All wording is in `diagnosticText.ts` (`rangeText`, `typeText`).

## 3. Not covered

- **A sum inside a product or a shift** (`(a + b) * c`, `(a + b) sll 1`) is not widened;
  when the whole has as many bits as the target it gets the Quick Fix as before, and
  the sum inside wraps in its own bits, as in the student's code. So does any value
  that does not fit in the target's bits before a `/`, `mod`, `rem` or `abs`.

- **Widths set by generics.** When a width is not known, the Quick Fix is offered: it
  never changes how many bits a value has, and fails at run time only where the same
  assignment between equal types would (`N - 1 downto 0` to `M - 1 downto 0`).
- **A value that is itself on more than one line** gets no Quick Fix.
- **An architecture in a file of its own.** A Quick Fix that needs numeric_std adds its
  `use` clause only in a file with an entity or package above the line: an
  architecture alone takes its context from its entity's file, which the Quick Fix does
  not read. If that file lacks the clause too, the fixed line does not compile. This
  holds for every Quick Fix in this document (`lacksUseClause` in `useClauseFix.ts`).
- **A `signed` word of a memory that is too long** (`s3 <= ram(i);`) gets no Quick Fix:
  `ram(i)(2 downto 0)` is right, but the types of such a name are not read.
- **A function's result of the wrong type**, `u3 <= f(l3);`: GHDL's `can't match function call
  with type …` is shown as it is. So are too many arguments, an overloaded function that takes
  none of them, and the length of a port that a `generic map` sets.
- **A concatenation or a literal of the wrong length** (`y <= a & b;`, `y <= "101";`) gets
  the numbers of bits and no Quick Fix: which part is wrong is not known.
- **`division by 0`**: GHDL prints no place, so there is no line to mark.
- **Other GHDL back ends.** Linux packages and the Docker image may use the LLVM or GCC
  back end; their run-time text was not measured. A message in another shape is shown
  as before, without advice.
- **Values.** GHDL does not print the value that failed, and the advice does not
  simulate: it says *"went above 3"* from the expression `value + 1`, never *"was 4"*.
- **Scope.** Declarations are found by pattern, not resolved: the nearest declaration
  above the line is taken, and a name declared in a package is not found (no advice).
