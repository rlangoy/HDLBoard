# Bracket matching in the code editor, and advice for an extra `)`

Status: implemented 2026-12-11 (plan reviewed by Codex; review log at the end).

## 1. Goal

Rune's request (2026-12-11), two parts:

1. **Advice bug.** In a testbench, `LEDR(0) <= SW(1));` has one `)` too many. GHDL says
   `missing ";" at end of statement` with its caret on the extra `)`, and the editor shows
   only that. A student reads it as "add a `;`" — but the line already ends with one. The
   editor should say the `)` is the mistake, and underline just that character.
2. **Bracket matching.** When the text cursor is next to `(`, `)`, `[`, `]` (and in
   Verilog `{`, `}`), the editor highlights the bracket that pairs with it, so a novice can
   see where a bracketed "block" starts and stops. "The most important thing is that a
   novice user gets help with visually identifying the start and stop."

## 2. Facts (measured 2026-12-11)

- GHDL (winInstaller/vendor/ghdl, `-a --std=08`) on an extra closing bracket:

  | Code | GHDL says | Caret on |
  |---|---|---|
  | `LEDR(0) <= SW(1));` | `missing ";" at end of statement` | the extra `)` |
  | `LEDR <= (others => SW(1)));` | `missing ";" at end of statement` | the extra `)` |
  | `assert (SW(0) = '1')) report "x";` | `missing ";" at end of statement` | the extra `)` |
  | `LEDR(0)) <= SW(1);` | `"<=" or ":=" expected instead of ')'` | the extra `)` |
  | `signal LEDR : std_logic_vector(9 downto 0));` | `missing ";" at end of object declaration` | the extra `)` |

  The missing-closer cases are already clear: `SW(1;` gives `')' is expected instead of ';'`,
  `(SW(1);` gives `missing ')' for opening parenthesis at line 13:19.`
- No rule in `diagnosticAdvice.ts` fires for the first row: the anchor token is the
  punctuation run `));` (the VHDL tokenizer joins neighbouring punctuation), which is
  underlined whole, and GHDL's text stands alone.
- The editor is a transparent `<textarea>` over a highlighted `<pre>` (`EditorSurface.tsx`).
  Per-line tokens come from `analyzeFile` (`symbols/fileSymbols.ts`), built once per edit.
  `decorateLine` (`symbols/decorateLine.ts`) cuts a line's tokens at range boundaries for the
  diagnostic underline, symbol occurrences and search matches; the caret is tracked by
  `useCaretSymbol` (`onSelect`, `useFileScopedState`).
- The tokenizers mark comments, strings and VHDL character literals (`'('`) as their own
  tokens, so brackets in them are not code. Brackets sit inside punctuation runs (`));`).

## 3. How other editors do it (research, 2026-12-11)

- **VS Code** (read from its bundled `workbench.desktop.main.js` on this machine):
  `editor.matchBrackets` defaults to `"always"`: the bracket at the caret is matched; if there
  is none, the innermost pair *enclosing* the caret is shown (`findEnclosingBrackets`). Both
  brackets get `.bracket-match`: a 1 px border box (`#B9B9B9` light, `#888` dark) and a faint
  background (`#0064001a`). An adjacent match is also marked in the scrollbar's overview
  ruler. Bracket pair colorization (on by default since 1.67) colours each nesting level and
  colours an *unexpected* bracket red (`editorBracketHighlight.unexpectedBracket.foreground`,
  `rgba(255,18,18,.8)`). Ctrl+Shift+\ jumps to the matching bracket.
- **JetBrains IDEs**: highlight the matched brace when the caret is next to one; an unmatched
  brace is highlighted pink and underlined with a red wavy line when the caret is next to it.
  When the opening brace is above the visible lines, a popup at the top of the editor shows
  the opener's line.
- **Emacs** `show-paren-mode`: highlights the pair, a separate face for a mismatch;
  `show-paren-context-when-offscreen` shows the off-screen opener's line (echo area or an
  overlay).
- **DrRacket** (built for teaching): shades the whole region between the parenthesis next to
  the caret and its match in grey — its manual says this is "especially useful when
  balancing parentheses to finish an expression". It also corrects a typed closer to match
  its opener.
- **IDLE** (Python's teaching IDE): when a `)` is typed, the matching `(` is flashed.
- **BlueJ** scope highlighting (a coloured background for every block): an eye-tracking study
  (ICER 2023, 62 participants) found it changed where novices looked but not how well they
  understood the code — permanent colouring of *every* block is no clear win; the active
  pair is what helps.

Common ground: (a) match on caret adjacency, before or after the bracket; (b) a box, not only
a colour; (c) unexpected brackets in red; (d) help when the partner is off screen.

## 4. Design

Pure logic in a new folder `src/components/workbench/brackets/` (added to `NEW_CODE` in
`eslint.config.js`); React only wires it.

### 4.1 Pairing — `brackets/bracketPairs.ts`, `brackets/bracketLanguage.ts`

`pairBrackets(tokenLines, language)` reads every code bracket of the file (characters
`()[]{}` inside punctuation tokens; never in comments, strings, character literals, or
between the backslashes of a VHDL extended identifier such as `\a(b\`) and pairs
them with a stack, as VS Code does:

- An opener is pushed.
- A closer pairs with the nearest open bracket of its own kind; open brackets above that one
  are left *unclosed*. A closer with none of its kind open is *unexpected*.
- **Statement barrier:** a code word that can never stand inside brackets leaves every open
  bracket unclosed. VHDL (any case): `begin`, `end`, `then`, `loop`, `elsif`, `process`,
  `architecture`, `entity`, `wait`. Verilog (case-sensitive): `begin`, `end`, `module`,
  `endmodule`, `always`, `initial`, `assign`, `endcase`, `endfunction`, `endtask`.
  Without it a `(` left open on line 13 pairs with some `)` far below, and the student is
  shown a false match. `is`, `package` and `function` are left out: VHDL-2008 generic lists
  hold them (`generic (package p is new …)`, `function f … is <>`).
  Known limits (Codex, rejected as a reason to drop the barrier, because novices do not write
  them): VHDL-2019 conditional analysis (`` `if … then`` inside a list), Verilog macro
  arguments holding `begin`/`end`, and VHDL-2008 `/* … */` comments, which the VHDL tokenizer
  does not know.

The result is a `BracketMap`: `pairAt(cell)`, `unmatchedAt(cell)`, `enclosing(caret)` and the
lists of unmatched brackets. It is built once per edit in `analyzeFile` (`FileSymbols.brackets`),
so both panes of a split share it.

### 4.2 The brackets to show — `brackets/shownBrackets.ts`

From a collapsed caret (none while text is selected):

1. **Next to a bracket.** The bracket just before the caret, else the one just after it (the
   one before wins: it is the one just typed, as IDLE flashes on typing `)`). Paired: the
   *matched pair*. Unmatched: that bracket, as *unmatched*.
2. **Inside a pair.** Otherwise the innermost pair enclosing the caret, as the *enclosing
   pair* (VS Code's default `"always"`), so the student always sees which brackets they are in.

### 4.3 What the student sees

- **Matched pair** (caret next to a bracket): both brackets tinted, lined above and below
  (inset 1 px), and in the accent colour. The code between them gets a faint shading (DrRacket), across
  lines when the pair spans lines (characters only: a blank line stays blank). No bold: a bold
  glyph can be wider and push the drawn text away from the textarea's caret (Codex).
- **Enclosing pair** (caret inside, not next to a bracket): both brackets boxed, nothing else.
- **No side edges where the caret can be.** The caret next to a bracket is drawn on the
  bracket's edge; a 1 px box edge there hid it (Rune, 2026-12-11). Every mark the caret can
  stand next to has lines above and below only; the enclosing box keeps its sides, as the
  caret is never next to it.
- **Unexpected closer** (a `)` with nothing to close): red, lined above and below, always, not
  only at the caret, so the extra `)` of the bug report shows before the student compiles.
  Typing never leaves one behind for a moment, and VS Code marks these red by default too.
- **Unclosed opener**: only while the caret is next to it (JetBrains), and in amber, lined
  above and below, not red: an open `(` is the normal state while a line is being typed, and red
  there read as "you did something wrong" in the Chrome test (2026-12-11). The compiler
  reports one left open (Codex).
- **Partner off screen**: when the matched pair's other bracket is above or below the visible
  lines, a one-line strip at that edge of the code shows `Line 28: uut : entity … port map (`.
  A click on it puts the caret at that bracket. Ctrl+Shift+\ does the same from the keyboard
  (VS Code's Go to Bracket), whether or not the strip shows.
- Search matches and symbol occurrences paint over the shading (CSS); the diagnostic wavy
  underline, the current search match's gold lines and the bracket's lines can all show at once.
- Light and dark themes get their own values (`--wb-bracket-*` in `src/theme/themes/*.css`).

### 4.4 Rendering

- `brackets/bracketMarks.ts`: per line, the ranges to mark and their kind (`match`,
  `enclosing`, `unmatched`, `region`). The always-on marks (unexpected closers) are built once
  per edit; the caret's marks only for the lines they touch, so every other line keeps the same
  array and its memoised `HighlightedLine` is not drawn again on a caret move (Codex).
- `decorateLine` takes one `LineMarks` object instead of five arguments, plus the bracket
  ranges; a `DecoratedPiece` gets `bracket?: BracketMarkKind`. `TokenPiece` wraps a bracket
  piece innermost in `<span class="wb-editor__bracket is-…">`.
- `brackets/useBracketMatch.ts`: keeps the caret per file (`useFileScopedState`) from the
  textarea's `onSelect`, gives the marks per line, the off-screen partner, and the jump.
- Only the focused pane of a split shows the caret's brackets (`highlightsCursor`); the
  unexpected closers show in both.

### 4.5 The advice — rule `unmatchedClosingBracket` in `diagnosticAdvice.ts`

For a GHDL syntax error whose caret character (via `ghdlColumnToIndex`) is a closing bracket
the file's `BracketMap` calls unexpected. Not when GHDL itself names a bracket it expected
(`')' is expected instead of ']'` says it already). The underline is that one character.
Two wordings, chosen locally (Codex: the file-wide verdict alone does not prove "delete it"):

Both start with Rune's words, `` Unexpected `)` ``:

- A doubled closer: the brackets before it on its line all pair among themselves, and the
  last of them closes just before it (`LEDR(0) <= SW(1));`). Most likely one too many, but
  not proven (`a * b + c(1))` may mean `a * (b + c(1))`), so it says "probably":
  `` Unexpected `)`: no `(` is open for it to close. Probably one `)` too many — delete it. ``
- Otherwise (`x <= a + b);`, where `(a + b)` may be meant; `b));` ending a multi-line expression):
  `` Unexpected `)`: no `(` is open for it to close. Delete it, or add the missing `(` before it. ``

Placed after the rules read from GHDL's own words and before the typo rules (Rule E onwards).
GHDL's text stays in the card, as for every rule.

## 5. Tests

Unit tests, one assert each (clean_code.md): pairing (nested, mixed kinds, comment/string/
char literal ignored, barrier, unexpected closer, unclosed opener), active pair (before wins,
after, enclosing, selection gives none, unmatched), decor ranges across lines, decorateLine
with bracket marks, the advice rule on every row of § 2 and a balanced line that must get no
bracket advice. Then the app in Chrome (light and dark): the bug-report testbench, a
multi-line port map, Verilog `{a, b[3:0]}`.

## 6. Out of scope

Keyword blocks (`if … end if`, `process … end process`, `begin … end`): a later feature on the
same `activePair` idea. Auto-closing brackets, rainbow colours per nesting level.

## 7. Review log

**Plan, Codex round 1.** Taken: no bold (glyph advance); unclosed openers marked only at the
caret; the advice made local, with a softer wording when deletion is not proven, and limited
to messages that do not name a bracket themselves; per-line mark arrays kept stable across caret
moves; the map built once per edit and shared by the panes; CSS rules for overlapping marks;
the off-screen strip plus a keyboard jump. Rejected: dropping the statement barrier. Its
counterexamples (VHDL-2019 conditional analysis, Verilog macros) are not novice code, while
without it an unclosed `(` shows a false far-away partner; the limits are written down in
§ 4.1. Kept: unexpected closers red at all times (VS Code's default; never a transient state
while typing).

**Code, Codex round 1.** Taken: "delete it" only for a doubled closer (`x <= a + b);` may lack
its `(` instead); the partner strip acts on pointer-down and stops the event, so the editor no
longer dismisses the diagnostics under it before the jump, and the jump clears extra rows first
(as a caret key does). Kept: the strip measures the textarea while rendering. It re-renders on
every scroll (the scroll metrics are state), reads nothing it writes, and Codex found no failure.

**Chrome test, 2026-12-11.** Found and fixed: Go to Bracket left the old pair shown, because a
caret moved by code fires no React `onSelect`; the hook now also listens to the textarea's own
`selectionchange` (Find and Quick Fix move the caret by code too). The "shows the caret" flag
argument of the hook became two views the pane picks from (clean_code.md: no flag arguments).
Typing `f(` turned the `(` error-red at once: an unclosed opener is now amber.

**Code, Codex round 2.** Taken: the doubled-closer wording says "probably" (a missing opener
is never ruled out); two older `decorateLine` tests split to one assert each. Rejected: a
callback ref for the `selectionchange` listener, for a textarea that is replaced or mounted
late: `EditorSurface` renders its textarea unconditionally and keeps it, and Codex found no
such path. Measured: a caret move in a 3 000-line file costs about 30 ms over a frame (the
pane re-renders; every unchanged line is memoised); student files are a few hundred lines.

**Code, Codex round 3.** Taken: a VHDL extended identifier (`\end\`, `\a(b\`) is split by the
editor's tokenizer, so its word acted as a barrier and its brackets as code. First fixed in the
tokenizer; reverted after round 4.

**Code, Codex round 4.** The tokenizer fix moved the names whole into every other user of
`tokenizeVhdlLine` (`codeShape`, `vhdlScopes`, the symbol index), which read their contents
as code or fold their case. The fix now stays in the bracket code: `bracketLanguage.ts` gives
each language its barrier words and its name quote (VHDL `\`), and the pairing skips what
two name quotes on one line enclose. Verilog's tokenizer already keeps `\escaped` names whole.

**Code, Codex round 5.** Taken: the VHDL tokenizer runs a string that follows punctuation
into that punctuation (`f("(")` is one punctuation token), so its brackets and words were
read as code. The VHDL `"` is now a quote too: the pairing skips up to the next `"` on the
line. A string token holds an even number of quotes, so the count stays right when a string
is split differently. Rejected: an extended identifier holding `--` (`\a--b\(0)`), which the
tokenizer reads as a comment start; no novice writes one, and the colouring breaks there too.

**Code, Codex round 6.** Taken: in `report("error -- retry");` the tokenizer starts a comment
inside the string it ran into punctuation, so the closing `)` was lost; and `[...text]`
counted an emoji as one character where the textarea counts two. The line scan now reads
such a "comment" on while a quote is open, ends the line's code at a `--` the tokenizer ran
into punctuation (`y;-- end (todo`), and steps by UTF-16 unit. `BracketLanguage` takes its
rules as one object (barrier words, case key, quote characters, line comment).

**Code, Codex round 7.** The round 5 and 6 patches treated a symptom: a string token can also
hold the code *between* two strings (`report("v: " & integer'image(x) & " done");`). The
cause is the VHDL tokenizer, whose run of punctuation swallowed a `"` or `--` after it, which
also mis-coloured `("abc")` and `y;-- note`. Fixed there: a run of punctuation stops before
`"` and `--` (strings and comments are what every user of the tokenizer already skips). The
bracket scan lost its string and comment handling again; it keeps the `\` name quote and
the UTF-16 stepping. Full suite, lint and build pass.

**Code, Codex round 8.** Taken: a string still being typed (`report("hello )`) has no closing
quote, so the tokenizer leaves its `"` alone and the `)` in it paired with `report(`. The VHDL
`"` is a quote of the bracket scan again: a `"` in punctuation is now always one with no
partner, so the rest of its line is string. The tokenizer and its other users are unchanged.

**Code, Codex round 9.** NO FURTHER CHANGES NEEDED.

**Caret fix, 2026-12-11.** Rune: the caret vanished next to a bracket. It was drawn on the
bracket box's 1 px side edge. The match, unmatched and unclosed marks now have lines above
and below only (inset box-shadow), no sides; the dashed outlines went with them.
Codex, caret round 1: the current search match's gold outline had the same side edges
(search for `)`, caret beside it); it is lined above and below now too.
Codex, caret round 2: the doc's "search match's outline" wording updated. Rejected: bold
keywords and italic comments could shift the caret in a font whose bold face is wider; that
predates this change, and the editor's monospace font measured 0 px drift (Chrome test).
Codex, caret round 3: a current search match on a single `)` lost its gold lines under the
bracket's own. The gold lines are 2 px now, so 1 px of gold stays inside the bracket's 1 px.
