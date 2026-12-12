# Advice on beginners' mistakes in Verilog

Icarus says only `syntax error` about most of what a beginner types wrong, often one or more lines after the cause. These rules explain the mistake in the student's own words and put the caret where the fix goes. They add to the rules in `verilog_novice_diagnostics_implementation.md`.

## Where the code is

| Place | What it covers |
| --- | --- |
| `src/components/workbench/verilogMistakes/foreignWords.ts` | Words, operators and numbers from VHDL, C and SystemVerilog: `then`, `and`, `:=`, `/=`, `'1'`, `downto`, `{ }`, `0xFF`, `10b01` |
| `verilogMistakes/portListRules.ts` | Commas, semicolons and the closing `);` of a port list |
| `verilogMistakes/instanceRules.ts` | Module instances: missing `,` `;` `)` or `.`, `=>`, an instance inside `always` |
| `verilogMistakes/statementRules.ts` | One line with a part missing: a bracket, `=`, `;`, an operator, a value |
| `verilogMistakes/blockRules.ts` | `begin`/`end`, `;` after a header, `if` outside `always`, an open `/*` |
| `verilogMistakes/messageRules.ts` | Messages that name the mistake in compiler words: out of range, undeclared, dangling port |
| `verilogMistakes/mistakeText.ts` | All the wording |
| `icarusAssignmentAdvice.ts` | Missing `assign`, the wrong assignment operator, `SW(0)` |
| `server/src/verilog/beginnerHints.ts` | Ports the board does not connect, and why a file seems to hold no module |

`icarusAdvice.ts` decides the order. What a line shows for certain (a VHDL word) comes before a guess about the lines around it, and the older rules for misspelled words and a missing `;` come in between.

## Principles

- A message names the student's own code and says what to type. It uses no compiler vocabulary.
- A word the file declares is a name and is never corrected.
- One mistake gives one message. What Icarus adds about the same mistake is muted, and points to the line to fix first.
- When no rule is certain, the compiler's own text stays.

## Tests

- `fixtures/verilog-mistakes.json` holds about 200 small sources, the real Icarus 13.0 output for each, the messages shown and the caret. `verilogMistakes.test.ts` replays them.
- The same test file pretends that Icarus rejected every line of the built-in Verilog examples, which are valid. No rule may say anything there.

## Not covered

- A sensitivity list that lacks a signal compiles and runs. Nothing is said about it. (`always @(CLOCK_50)` without `posedge` compiles too; the design check warns about it, `impl_sim_only_warnings.md` § 3.4.)
- Two mistakes in one statement are explained one at a time.
- Verified with Icarus 13.0 on Windows.
