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
- **The number of bits changes.** `u * u` has twice as many bits: the message shows the
  conversion, but there is no Quick Fix.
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
  them keep every bit and are the only choice. Only those become a Quick Fix.
- **`vhdlOperations.ts`**: a value as a tree of operators, with VHDL's precedence.
- **`operationTypes.ts`**: the type and number of bits of each node, from § 1.3's rules.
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

- **Widths set by generics.** When a width is not known, the Quick Fix is offered: it
  never changes how many bits a value has, and fails at run time only where the same
  assignment between equal types would (`N - 1 downto 0` to `M - 1 downto 0`).
- **A value on more than one line**, or after `else` in a conditional assignment, gets
  no conversion for its operators.
- **`division by 0`**: GHDL prints no place, so there is no line to mark.
- **Other GHDL back ends.** Linux packages and the Docker image may use the LLVM or GCC
  back end; their run-time text was not measured. A message in another shape is shown
  as before, without advice.
- **Values.** GHDL does not print the value that failed, and the advice does not
  simulate: it says *"went above 3"* from the expression `value + 1`, never *"was 4"*.
- **Scope.** Declarations are found by pattern, not resolved: the nearest declaration
  above the line is taken, and a name declared in a package is not found (no advice).
