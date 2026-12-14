// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on top of Icarus Verilog's messages — docs/editor_diagnostics_verilog_research.md
 * § 3. The GHDL rules keep their letters, but Icarus prints no column, so every
 * rule works on whole lines: the reported line, and the previous line of code,
 * because Icarus often reports a mistake one code line late (§ 1, F3). The
 * compiler's text is never replaced: advice is added next to it. Pure.
 *
 * Only the files the snapshot names as Verilog come here (diagnosticAdvice.ts
 * picks the rules by file extension).
 */

import type { Advice, AdvisedDiagnostic } from './diagnosticAdvice';
import type { LocatedDiagnostic, RunSnapshot } from './diagnosticLocation';
import { adviceText, verilogAdviceText } from './diagnosticText';
import { assignmentAdvice, functionCallAdvice } from './icarusAssignmentAdvice';
import { icarusMessageAdvice } from './icarusMessageAdvice';
import { icarusSyntaxAdvice } from './icarusSyntaxAdvice';
import { sourceTokens, type SourceToken } from './symbols/sourceTokens';
import { VerilogModuleLookup } from './verilogModuleLookup';
import { nearestInGroups, uniqueNearest } from './nearestWord';
import { verilogDeclaredNames } from './verilogDeclaredNames';
import { tokenizeVerilog } from './verilogHighlight';
import {
  shapeMistakeAdvice, codeOf, insidePortList, isConsequence, messageAdvice, openCommentLine,
  portListMessageAdvice, writtenMistakeAdvice, WRONG_SEPARATOR, type MistakePlace, type SourceView,
} from './verilogMistakes';
import { drivingPort } from './verilogMistakes/instanceOutput';
import { adviseInputAssignedInAlways } from './verilogPortAdvice';
import { modulePorts, type ModulePorts } from './verilogPorts';
import type { Token } from './vhdlHighlight';
import { SUGGESTED_VERILOG_KEYWORDS, SYSTEMVERILOG_WORDS, VERILOG_JOINED_KEYWORDS } from './verilogWords';

/** How the tooltip names the tool, and the headlines the language. */
const COMPILER = 'Icarus';
const LANGUAGE = 'Verilog';

/** Shorter words are "corrected" only to a keyword of their own length: `rge` → `reg`, `edn` → `end` (§ 7 #2). */
const MIN_KEYWORD_TYPO_LENGTH = 4;
const SHORT_KEYWORD_LENGTH = 3;
const SHORT_KEYWORDS: readonly string[] = SUGGESTED_VERILOG_KEYWORDS.filter((w) => w.length === SHORT_KEYWORD_LENGTH);
/** Rules C and G take names from 3 letters on, as GHDL's Rule C does. */
const MIN_NAME_TYPO_LENGTH = 3;

// ------------------------------------------------------------ Rule F (§ 3)

/** Icarus's wording when it could not parse a line, from the measured corpus. */
const SYNTAX_ERROR_PATTERNS: readonly RegExp[] = [
  /^syntax error$/, /^Syntax error /, /^Invalid module (instantiation|item\.)$/, /^Malformed /,
  /^Invalid event control\.$/, /^generate else is missing matching if\.$/,
];

/**
 * What Icarus prints while it skips ahead to find its place again. The first two
 * are also what a real second mistake produces (two-mistakes: a missing `;` on
 * line 41 is reported as `45: Invalid module item.`), so they are muted only when
 * the line above them looks finished — otherwise Rule D explains them.
 */
const LOST_PLACE_PATTERNS: readonly RegExp[] = [
  /^Invalid module instantiation$/, /^Invalid module item\.$/, /^generate else is missing matching if\.$/,
  /^Incomprehensible case expression\.$/,
];

/**
 * Printed on line 1 after a syntax error in a declaration further down
 * (semicolon-decl), whatever line 1 holds. Only this measured message: a real
 * error can be on line 1 too. (`Errors in port declarations.` also goes to line
 * 1, but has no `error:` word, so the parser never makes a diagnostic of it.)
 */
const LINE_ONE_PATTERNS: readonly RegExp[] = [/^Syntax error in variable list\.$/];

const matchesAny = (patterns: readonly RegExp[], message: string): boolean => patterns.some((p) => p.test(message));

function isSyntaxError(message: string): boolean {
  return matchesAny(SYNTAX_ERROR_PATTERNS, message);
}

/** Mistakes Icarus names, but after which it misreads what follows: that is no mistake of its own. */
const MISREAD_FROM_HERE: ReadonlySet<string> = new Set([WRONG_SEPARATOR, 'Missing closing quote for string.']);

function breaksParsing(message: string): boolean {
  return isSyntaxError(message) || MISREAD_FROM_HERE.has(message);
}

function isBogusLineOne(diagnostic: LocatedDiagnostic): boolean {
  return diagnostic.line === 1 && matchesAny(LINE_ONE_PATTERNS, diagnostic.message);
}

function isError(diagnostic: LocatedDiagnostic): boolean {
  return diagnostic.severity === 'error';
}

// ---------------------------------------------------------------- context

interface PositionedToken {
  readonly text: string;
  readonly type: Token['type'];
  readonly start: number;
  readonly end: number;
}

interface SourceFile {
  /** The file as Icarus saw it, one entry per line, without a trailing `\r`. */
  readonly lines: readonly string[];
  /** Its modules' ports, for an input port assigned. */
  readonly ports: readonly ModulePorts[];
  readonly significant: readonly SourceToken[];
  /** One entry per line, without whitespace; comments kept, so a code line can be told apart. */
  readonly tokens: readonly (readonly PositionedToken[])[];
  /** Names declared in this file, as written (the suggestions of Rules C and G). */
  readonly declared: readonly string[];
  /** The file as the rules for beginners' mistakes read it. */
  readonly view: SourceView;
}

interface Project {
  /** Every message of the run. */
  readonly located: readonly LocatedDiagnostic[];
  /** Built on first use: only an unknown module, port or parameter needs it. */
  readonly modules: () => VerilogModuleLookup;
  /** Every name declared anywhere in the project, lower case (Rule B's exclusions). */
  readonly declared: ReadonlySet<string>;
  /** Per file, the lines with an error that is not muted. */
  readonly errorLines: ReadonlyMap<string, ReadonlySet<number>>;
}

function positioned(line: readonly Token[]): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  let start = 0;
  for (const { text, type } of line) {
    if (type !== 'whitespace') tokens.push({ text, type, start, end: start + text.length });
    start += text.length;
  }
  return tokens;
}

function sourceFileOf(content: string): SourceFile {
  const lines = content.split('\n').map((line) => line.replace(/\r$/, ''));
  const tokenLines = tokenizeVerilog(lines);
  const significant = sourceTokens(tokenLines);
  const declared = verilogDeclaredNames(content);
  const view = { code: tokenLines.map(codeOf), tokens: significant, declared: new Set(declared), openComment: openCommentLine(content) };
  return { lines, ports: modulePorts(significant), tokens: tokenLines.map(positioned), significant, declared, view };
}

function codeTokens(file: SourceFile, line: number): PositionedToken[] {
  return (file.tokens[line - 1] ?? []).filter((token) => token.type !== 'comment');
}

/** The nearest line above `line` that holds code; comments and blank lines are skipped, however many. */
function previousCodeLine(file: SourceFile, line: number): number | undefined {
  for (let above = line - 1; above >= 1; above--) if (codeTokens(file, above).length > 0) return above;
  return undefined;
}

/**
 * The words after which a `)` ends a header that goes on on the next line:
 * `always @(posedge clk)`, `if (x)`, `case (sel)`.
 */
const HEADER_WORDS: ReadonlySet<string> = new Set([
  'if', 'else', 'for', 'while', 'repeat', 'forever', 'always', 'initial', 'case', 'casex', 'casez', 'wait', '@', '#',
]);
/** Tokens a statement cannot end with, so the line is unfinished when it stops there without a `;`. */
const VALUE_TYPES: ReadonlySet<Token['type']> = new Set(['identifier', 'number', 'string', 'system']);
const CLOSING = new Set([')', ']', '}']);

/**
 * A line that should have ended with `;` (§ 3, Rule D): it ends in a name, a
 * number or a closing bracket. It is not unfinished when it ends in `;`, a
 * keyword (`begin`, `end`, `else`), an operator or `,` (the statement goes on),
 * or the `)` of an `if` or `always` header — also after a case label, as in
 * `0: case (inner_sel)`; a compiler-directive line never is.
 */
function looksUnfinished(tokens: readonly PositionedToken[]): boolean {
  const [first] = tokens;
  const last = tokens[tokens.length - 1];
  if (last === undefined || first.type === 'directive' || endsInBlockName(tokens)) return false;
  if (VALUE_TYPES.has(last.type)) return true;
  if (!CLOSING.has(last.text)) return false;
  const statementStart = statementAfterLabel(tokens)[0];
  return !(last.text === ')' && HEADER_WORDS.has(statementStart?.text));
}

/** `begin : Receiver`: the name of a block, with the block's statements on the next lines. */
function endsInBlockName(tokens: readonly PositionedToken[]): boolean {
  const [word, colon] = tokens.slice(-'begin : name'.split(' ').length);
  return word?.text === 'begin' && colon?.text === ':';
}

/** The nearest line below `line` that holds code. */
function nextCodeLine(file: SourceFile, line: number): number | undefined {
  for (let below = line + 1; below <= file.tokens.length; below++) if (codeTokens(file, below).length > 0) return below;
  return undefined;
}

function previousLineUnfinished(file: SourceFile, line: number): boolean {
  const previous = previousCodeLine(file, line);
  return previous !== undefined && looksUnfinished(codeTokens(file, previous));
}

const ASSIGNMENT_START: ReadonlySet<string> = new Set(['=', '<', '[']);

/**
 * The line starts a statement (§ 3, Rule D): a keyword (`assign`, `always`,
 * `end`, `reg`, …), a system task, a name being assigned or instantiated, or
 * a case item.
 */
function startsStatement(tokens: readonly PositionedToken[]): boolean {
  const [first, second] = tokens;
  if (first === undefined) return false;
  if (first.type === 'keyword' || first.type === 'type' || first.type === 'system') return true;
  if (startsCaseItem(tokens)) return true;
  return first.type === 'identifier' && second !== undefined && (ASSIGNMENT_START.has(second.text) || second.type === 'identifier');
}

/**
 * `4'd5: seg = …;` or `IDLE: led = …;`: a case value and its `:`. After a case
 * item without its `;`, Icarus blames the next item's line ("Syntax in assignment
 * statement l-value.") — measured with Icarus 13.0, case_item_semicolon.
 */
function startsCaseItem(tokens: readonly PositionedToken[]): boolean {
  return statementAfterLabel(tokens) !== tokens;
}

/** A case item's value and `:` — `4'd5:`, `IDLE:`, `default:` — are a label, not its statement. */
const CASE_LABEL_LENGTH = 2;

/** The statement on a line, after its case label when it has one: `case (inner_sel)` in `0: case (inner_sel)`. */
function statementAfterLabel(tokens: readonly PositionedToken[]): readonly PositionedToken[] {
  const [value, colon] = tokens;
  const isCaseValue = value?.type === 'number' || value?.type === 'identifier' || value?.text === 'default';
  return isCaseValue && colon?.text === ':' ? tokens.slice(CASE_LABEL_LENGTH) : tokens;
}

/** Icarus's words for any continuous assignment it could not parse, whatever was wrong in it. */
const BROKEN_ASSIGNMENT = /^Syntax error in (?:left side of )?continuous assignment\.?$/;

/**
 * The line of the statement an `assign` without its `;` ran into, when that is
 * what Icarus is blaming on the assignment's "left side" (semicolon-assign,
 * de1soc-semicolon): the assignment's line looks unfinished and the next code
 * line starts a statement. Icarus reports that next line as a `syntax error`.
 */
function statementAfterUnterminatedAssign(diagnostic: LocatedDiagnostic, file: SourceFile): number | undefined {
  if (!BROKEN_ASSIGNMENT.test(diagnostic.message) || !looksUnfinished(codeTokens(file, diagnostic.line))) return undefined;
  const next = nextCodeLine(file, diagnostic.line);
  return next !== undefined && startsStatement(codeTokens(file, next)) ? next : undefined;
}

// ------------------------------------------------------------ muting

/** Words that only continue or close a block: after an earlier syntax error, Icarus has lost the block itself. */
const BLOCK_REMAINDER: ReadonlySet<string> = new Set(['else', 'end', 'default', 'endcase', 'endfunction', 'endtask', 'endmodule', '}']);

/** A later message that the file's first syntax error explains. */
function isLostPlace(error: LocatedDiagnostic, primary: LocatedDiagnostic, file: SourceFile): boolean {
  if (isSyntaxError(error.message) && MISREAD_FROM_HERE.has(primary.message)) return true;
  if (previousLineUnfinished(file, error.line)) return false;
  if (matchesAny(LOST_PLACE_PATTERNS, error.message)) return true;
  if (!isSyntaxError(error.message)) return false;
  const [first] = codeTokens(file, error.line);
  return BLOCK_REMAINDER.has(first?.text);
}

/** What Icarus adds about a line whose own message comes first, such as the expression around an undeclared name. */
function consequences(located: readonly LocatedDiagnostic[]): ReadonlySet<LocatedDiagnostic> {
  const placeOfError = (d: LocatedDiagnostic) => `${d.fileId}:${d.line}`;
  const explained = new Set(located.filter((d) => isError(d) && !isConsequence(d.message)).map(placeOfError));
  return new Set(located.filter((d) => isConsequence(d.message) && explained.has(placeOfError(d))));
}

/**
 * The muted follow-on errors, each with the line of its file's first error.
 * After a syntax error: a later error on a line that already has one, a
 * lost-place message the line above does not explain, the bogus line-1
 * messages, and the syntax error of the statement an unterminated `assign` ran
 * into. After any error, what Icarus repeats about the same line (`consequences`).
 * Nothing else, so an independent mistake stays visible.
 */
function followOns(located: readonly LocatedDiagnostic[], files: ReadonlyMap<string, SourceFile>): ReadonlyMap<LocatedDiagnostic, number> {
  const muted = new Map<LocatedDiagnostic, number>();
  for (const diagnostic of consequences(located)) muted.set(diagnostic, diagnostic.line);
  for (const [fileId, file] of files) {
    const errors = located.filter((d) => d.fileId === fileId && isError(d)).sort((a, b) => a.line - b.line);
    const primary = errors.find((d) => !isBogusLineOne(d));
    if (primary === undefined || !breaksParsing(primary.message)) continue;
    const ranInto = statementAfterUnterminatedAssign(primary, file);
    errors.forEach((error, i) => {
      if (error === primary) return;
      const lineHasEarlierError = i > 0 && errors[i - 1].line === error.line;
      const lostPlace = isLostPlace(error, primary, file);
      const afterUnterminatedAssign = error.line === ranInto && isSyntaxError(error.message);
      if (lineHasEarlierError || lostPlace || afterUnterminatedAssign || isBogusLineOne(error)) muted.set(error, primary.line);
    });
  }
  return muted;
}

function projectOf(
  located: readonly LocatedDiagnostic[],
  files: ReadonlyMap<string, SourceFile>,
  muted: ReadonlyMap<LocatedDiagnostic, number>,
): Project {
  const errorLines = new Map<string, ReadonlySet<number>>();
  for (const fileId of files.keys()) {
    const shown = located.filter((d) => d.fileId === fileId && isError(d) && !muted.has(d));
    errorLines.set(fileId, new Set(shown.map((d) => d.line)));
  }
  const declared = [...files.values()].flatMap((file) => file.declared.map((name) => name.toLowerCase()));
  return { located, declared: new Set(declared), errorLines, modules: lazy(() => moduleLookupOf(files)) };
}

function lazy<T>(build: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= build());
}

/** `files` holds only Verilog files: `byLanguage` hands this advisor a Verilog-only snapshot. */
function moduleLookupOf(files: ReadonlyMap<string, SourceFile>): VerilogModuleLookup {
  return new VerilogModuleLookup(new Map([...files].map(([id, file]) => [id, file.significant])));
}

// ------------------------------------------------------------ the rules

/** One message and the lines it is about. */
interface Place {
  readonly diagnostic: LocatedDiagnostic;
  readonly file: SourceFile;
  /** The reported line's code tokens. */
  readonly tokens: readonly PositionedToken[];
  readonly previousLine: number | undefined;
}

type Rule = (place: Place, project: Project) => Advice | undefined;

function spanOf(token: PositionedToken | undefined): Advice['span'] {
  return token && { start: token.start, end: token.end };
}

function tokenNamed(tokens: readonly PositionedToken[], name: string): PositionedToken | undefined {
  return tokens.find((token) => token.text === name);
}

/** A line Rules B and E look at, and whether it is the reported line. */
interface Looked {
  readonly line: number;
  readonly tokens: readonly PositionedToken[];
  readonly reported: boolean;
}

/**
 * The reported line, then the previous code line — but only when that line does
 * not end in `;`: a finished line would have been reported itself (research § 3, point 2).
 */
function linesToLook({ diagnostic, file, tokens, previousLine }: Place): Looked[] {
  const looked: Looked[] = [{ line: diagnostic.line, tokens, reported: true }];
  if (previousLine === undefined) return looked;
  const previous = codeTokens(file, previousLine);
  if (previous[previous.length - 1]?.text !== ';') looked.push({ line: previousLine, tokens: previous, reported: false });
  return looked;
}

/** The advice about a word on a looked-at line: underlined there, or pointed at from the reported line. */
function aboutWord(looked: Looked, token: PositionedToken, headlines: { here: string; there: string }): Advice {
  return looked.reported
    ? { headline: headlines.here, span: spanOf(token) }
    : { headline: headlines.there, relatedLine: looked.line };
}

function isStudentsName(token: PositionedToken, project: Project): boolean {
  return project.declared.has(token.text.toLowerCase()) || SYSTEMVERILOG_WORDS.has(token.text);
}

/** Rule E: `endif`, `elseif` on the reported line or the one before; the table is certain, so it goes first. */
const joinedKeyword: Rule = (place, project) => {
  if (!isSyntaxError(place.diagnostic.message)) return undefined;
  for (const looked of linesToLook(place)) {
    const token = looked.tokens.find((t) => VERILOG_JOINED_KEYWORDS.has(t.text) && !isStudentsName(t, project));
    const wanted = token && VERILOG_JOINED_KEYWORDS.get(token.text);
    if (token && wanted) {
      const headline = adviceText.joinedKeyword(token.text, looked.line, wanted, LANGUAGE);
      return aboutWord(looked, token, { here: headline, there: headline });
    }
  }
  return undefined;
};

/** Rule B's candidate test: a name the student did not declare, near exactly one keyword. */
function suggestedKeyword(token: PositionedToken, project: Project): string | undefined {
  if (token.type !== 'identifier' || isStudentsName(token, project)) return undefined;
  if (token.text.length >= MIN_KEYWORD_TYPO_LENGTH) {
    return uniqueNearest(token.text, SUGGESTED_VERILOG_KEYWORDS, { caseSensitive: true });
  }
  if (token.text.length === SHORT_KEYWORD_LENGTH) return uniqueNearest(token.text, SHORT_KEYWORDS, { caseSensitive: true });
  return undefined;
}

/**
 * Rule B: a misspelled keyword, which Icarus reads as a module instance
 * (`alwyas` → "Invalid module instantiation", § 1, F2). Every word of the
 * reported line, left to right; the previous code line only when the reported
 * line has none (begin-typo: `begn` on 31 is reported on 32).
 */
const misspelledKeyword: Rule = (place, project) => {
  if (!isSyntaxError(place.diagnostic.message)) return undefined;
  for (const looked of linesToLook(place)) {
    for (const token of looked.tokens) {
      const keyword = suggestedKeyword(token, project);
      if (keyword) {
        return aboutWord(looked, token, {
          here: adviceText.keywordTypo(token.text, keyword, LANGUAGE),
          there: adviceText.keywordTypoOnLine(token.text, looked.line, keyword, LANGUAGE),
        });
      }
    }
  }
  return undefined;
};

/** Undeclared names: 13.0 and 12.0 say `Unable to bind`; with `default_nettype none`, `is not defined`. */
const UNDECLARED: readonly RegExp[] = [
  /^Unable to bind wire\/reg\/memory `(?<name>[a-zA-Z_][\w$]*)(?:\[.*\])?' in `/,
  /^Net (?<name>\S+) is not defined in this context\.$/,
];

function nameIn(patterns: readonly RegExp[], message: string): string | undefined {
  for (const pattern of patterns) {
    const name = pattern.exec(message)?.groups?.name;
    if (name !== undefined) return name;
  }
  return undefined;
}

/** Only offer names in the enclosing module when several share a file. */
function namesAt(file: SourceFile, line: number): readonly string[] {
  if (file.ports.length <= 1) return file.declared;
  const module = file.ports.find((m) => m.firstLine <= line && line <= m.lastLine);
  return module ? verilogDeclaredNames(file.lines.slice(module.firstLine - 1, module.lastLine).join('\n')) : [];
}

/** Prefer exact spelling with different case, even for short names such as SW. */
function suggestedName(name: string, declared: readonly string[], groups: readonly (readonly string[])[]): string | undefined {
  const sameSpelling = declared.filter((word) => word.toLowerCase() === name.toLowerCase());
  if (sameSpelling.length === 1 && sameSpelling[0] !== name) return sameSpelling[0];
  if (name.length < MIN_NAME_TYPO_LENGTH) return undefined;
  return nearestInGroups(name, [declared, ...groups], { caseSensitive: true });
}

/** Rule C: "did you mean" for a name Icarus could not bind. */
const undeclaredName: Rule = ({ diagnostic, file, tokens }) => {
  const name = nameIn(UNDECLARED, diagnostic.message);
  const declared = namesAt(file, diagnostic.line);
  // Spelled right, so it is declared too late, or a macro: messageAdvice tells which.
  if (!name || declared.includes(name)) return undefined;
  const suggestion = suggestedName(name, declared, [SUGGESTED_VERILOG_KEYWORDS]);
  if (!suggestion) return undefined;
  return { headline: adviceText.undeclared(name, suggestion), span: spanOf(tokenNamed(tokens, name)) };
};

const IMPLICIT_WIRE = [/^implicit definition of wire '(?<name>[^']+)'\.$/];

/**
 * Rule G: a misspelled name on the left of `assign` compiles — Icarus makes a new
 * wire and warns with -Wall (§ 1, F4). Explain the implicit declaration without
 * assuming it is unintended; suggest a spelling only when a close name exists.
 */
const implicitWire = ({ diagnostic, file, tokens }: Place): Advice | undefined => {
  const name = nameIn(IMPLICIT_WIRE, diagnostic.message);
  const suggestion = name && suggestedName(name, namesAt(file, diagnostic.line), []);
  if (!name) return undefined;
  return { headline: adviceText.implicitWire(name, suggestion), span: spanOf(tokenNamed(tokens, name)) };
};

const compilerMessage = ({ diagnostic, tokens }: Place): Advice | undefined => {
  const advice = icarusMessageAdvice(diagnostic);
  if (!advice) return undefined;
  return { headline: advice.headline, span: advice.name ? spanOf(tokenNamed(tokens, advice.name)) : undefined };
};

const sourceSyntax: Rule = ({ diagnostic, file }) =>
  isSyntaxError(diagnostic.message) ? icarusSyntaxAdvice(diagnostic, file.significant) : undefined;

const UNKNOWN_MODULE = /^Unknown module type: (?<name>\S+)$/;
const UNKNOWN_PORT = /^port ``(?<name>[^']+)'' is not a port of (?<instance>.+)\.$/;
const UNKNOWN_PARAMETER = /^parameter `(?<name>[^`]+)` not found in `(?<instance>[^`]+)`\.$/;

const unknownModule: Rule = ({ diagnostic, tokens }, { modules }) => {
  const name = UNKNOWN_MODULE.exec(diagnostic.message)?.groups?.name;
  if (!name) return undefined;
  return { headline: verilogAdviceText.unknownModule(name, modules().suggestModule(name)), span: spanOf(tokenNamed(tokens, name)) };
};

const unknownMember: Rule = ({ diagnostic, tokens }, { modules }) => {
  const port = UNKNOWN_PORT.exec(diagnostic.message)?.groups;
  const member = port ?? UNKNOWN_PARAMETER.exec(diagnostic.message)?.groups;
  if (!member) return undefined;
  const kind = port ? 'port' : 'parameter';
  const suggestion = modules().suggestMember({ fileId: diagnostic.fileId, line: diagnostic.line, instance: member.instance, kind, name: member.name });
  return {
    headline: verilogAdviceText.unknownMember(kind, member.name, member.instance, suggestion),
    span: spanOf(tokenNamed(tokens, member.name)),
  };
};

/** 13.0: `Variable 'x' cannot be driven by a continuous assignment/module.`; 12.0: `reg x; cannot be driven by …` (§ 2.3). */
const REG_DRIVEN_BY_ASSIGN: readonly RegExp[] = [
  /^Variable '(?<name>[^']+)' cannot be driven by a (?:continuous assignment|primitive)/,
  /^reg (?<name>[^;\s]+); cannot be driven by primitives or continuous assignment/,
];
const DRIVEN_BY_GATE = / cannot be driven by a primitive\.$/;
/** 13.0: `'x' is not a valid l-value …`; 12.0: `x is not a valid l-value …`. */
const NOT_AN_L_VALUE = [/^'?(?<name>[^'\s[]+)(?:\[.*\])?'? is not a valid l-value/];
/** The note under it, when the name is a wire: `'x' is declared here as a wire.` (12.0: `as wire.`). */
const DECLARED_AS_WIRE = /is declared here as (a )?wire\.$/;

/**
 * Rule H: Icarus's own words, rewritten for a beginner. Its note for `assign` to a
 * `reg` says SystemVerilog would allow it (§ 1, F6), which is no help; and
 * "l-value" is compiler vocabulary. It says the same of a `reg` connected to an output of
 * an instance, where an `always` block is no way out.
 */
const regOrWireMisuse: Rule = ({ diagnostic, tokens }, { located }) => {
  const reg = nameIn(REG_DRIVEN_BY_ASSIGN, diagnostic.message);
  if (reg) {
    const driver = drivingPort(reg, diagnostic, located);
    const byItself = DRIVEN_BY_GATE.test(diagnostic.message) ? verilogAdviceText.regDrivenByGate(reg) : adviceText.regDrivenByAssign(reg);
    return { headline: driver === undefined ? byItself : verilogAdviceText.regDrivenByPort(reg, driver), span: spanOf(tokenNamed(tokens, reg)) };
  }
  const wire = nameIn(NOT_AN_L_VALUE, diagnostic.message);
  if (wire && diagnostic.details.some((detail) => DECLARED_AS_WIRE.test(detail))) {
    return { headline: adviceText.wireAssignedInAlways(wire), span: spanOf(tokenNamed(tokens, wire)) };
  }
  return undefined;
};

/**
 * Rule D: Icarus noticed the problem at the start of a statement, and the code
 * line before it looks unfinished — a missing `;`, reported one code line late
 * (§ 1, F3). Not when that line already shows an error of its own: that error is
 * the explanation.
 */
const causeOnPreviousLine: Rule = ({ diagnostic, file, tokens, previousLine }, project) => {
  if (!isSyntaxError(diagnostic.message) || !startsStatement(tokens) || previousLine === undefined) return undefined;
  if (project.errorLines.get(diagnostic.fileId)?.has(previousLine)) return undefined;
  const previous = codeTokens(file, previousLine);
  if (!looksUnfinished(previous)) return undefined;
  const last = previous[previous.length - 1];
  const location = { relatedLine: previousLine, insertionIndex: last.end };
  if (insidePortList(file.significant, diagnostic.line)) {
    if (last.type !== 'identifier' || !['input', 'output', 'inout'].includes(tokens[0].text)) return undefined;
    return { headline: verilogAdviceText.portComma(previousLine, last.text), ...location };
  }
  return { headline: adviceText.missingAtEnd(';', previousLine), ...location };
};

/**
 * Rule D on the reported line itself: Icarus blames the "left side" of an
 * `assign` whose only fault is the missing `;` at its end.
 */
const unterminatedAssign: Rule = ({ diagnostic, file }) =>
  statementAfterUnterminatedAssign(diagnostic, file) === undefined
    ? undefined
    : { headline: adviceText.missingAtEnd(';', diagnostic.line), insertionIndex: codeTokens(file, diagnostic.line).at(-1)?.end };

/**
 * An input port assigned in `always`. Before Rule H, whose "a procedural assignment
 * needs a `reg`" is wrong for an input, though Icarus's note calls `input wire SW` a wire.
 */
const inputAssignedInAlways: Rule = ({ diagnostic, file }) =>
  adviseInputAssignedInAlways(diagnostic.message, file.lines[diagnostic.line - 1] ?? '', diagnostic.line, file.ports);

const mistakePlace = ({ diagnostic, file }: Place): MistakePlace =>
  ({ message: diagnostic.message, line: diagnostic.line, view: file.view });

/** A rule for the lines Icarus could not read. */
const onSyntaxError = (rule: (place: Place) => Advice | undefined): Rule =>
  (place) => (isSyntaxError(place.diagnostic.message) ? rule(place) : undefined);

/** Tried in order; the first advice wins. The certain table (E) before the guesses. */
const RULES: readonly Rule[] = [
  inputAssignedInAlways,
  (place) => portListMessageAdvice(mistakePlace(place)),
  compilerMessage, unknownModule, unknownMember, joinedKeyword,
  functionCallAdvice,
  onSyntaxError((place) => writtenMistakeAdvice(mistakePlace(place))),
  onSyntaxError(assignmentAdvice),
  misspelledKeyword, sourceSyntax, undeclaredName, implicitWire,
  (place) => messageAdvice(mistakePlace(place)),
  regOrWireMisuse, unterminatedAssign, causeOnPreviousLine,
  onSyntaxError((place) => shapeMistakeAdvice(mistakePlace(place))),
];

// ------------------------------------------------------------ public

function placeOf(diagnostic: LocatedDiagnostic, file: SourceFile): Place {
  return {
    diagnostic,
    file,
    tokens: codeTokens(file, diagnostic.line),
    previousLine: previousCodeLine(file, diagnostic.line),
  };
}

function adviceFor(place: Place, project: Project): Advice | undefined {
  for (const rule of RULES) {
    const advice = rule(place, project);
    if (advice) return { ...advice, compiler: COMPILER };
  }
  return undefined;
}

/** Every file of the snapshot: Rule B's exclusions are the names declared anywhere in the project. */
function filesOf(snapshot: RunSnapshot): Map<string, SourceFile> {
  return new Map(snapshot.files.map((file) => [file.id, sourceFileOf(file.content)]));
}

/**
 * Adds advice to Icarus compile messages: a headline when a rule is confident
 * (B, C, D, E, G, H), the word to underline when it names one, and the muting of
 * follow-on errors (F). Keeps the input order; messages without advice come back
 * unchanged.
 */
export function adviseIcarusDiagnostics(located: readonly LocatedDiagnostic[], snapshot: RunSnapshot): AdvisedDiagnostic[] {
  if (located.length === 0) return [];
  const files = filesOf(snapshot);
  const muted = followOns(located, files);
  const project = projectOf(located, files, muted);
  const advised = located.map((diagnostic) => {
    if (diagnostic.fromReport) return diagnostic;
    const file = files.get(diagnostic.fileId);
    if (file === undefined) return diagnostic;
    const primaryLine = muted.get(diagnostic);
    if (primaryLine !== undefined) {
      const headline = primaryLine === diagnostic.line ? adviceText.followOnSameLine() : adviceText.followOn(primaryLine);
      return { ...diagnostic, advice: { headline, followOnOf: primaryLine, compiler: COMPILER } };
    }
    const advice = adviceFor(placeOf(diagnostic, file), project);
    return advice ? { ...diagnostic, advice } : diagnostic;
  });
  return withoutRepeats(advised);
}

const isFollowOn = ({ advice }: AdvisedDiagnostic): boolean => advice?.followOnOf !== undefined;

/**
 * Mutes a message about a mistake another message already explains: one that points at a
 * line with an error of its own, or that says the same as an earlier one about one line
 * (an instance's first line, and the line where Icarus stopped reading it).
 */
function withoutRepeats(advised: readonly AdvisedDiagnostic[]): AdvisedDiagnostic[] {
  const shown = advised.filter((d) => isError(d) && d.advice?.headline !== undefined && !isFollowOn(d));
  return advised.map((diagnostic) => {
    const explained = shown.includes(diagnostic) ? explainedBy(diagnostic, shown) : undefined;
    if (explained === undefined) return diagnostic;
    return { ...diagnostic, advice: { headline: adviceText.followOn(explained.line), followOnOf: explained.line, compiler: COMPILER } };
  });
}

function explainedBy(diagnostic: AdvisedDiagnostic, shown: readonly AdvisedDiagnostic[]): AdvisedDiagnostic | undefined {
  const { fileId, line, advice } = diagnostic;
  const others = shown.filter((d) => d.fileId === fileId && d !== diagnostic);
  const pointedAt = others.find((d) => d.line === advice?.relatedLine && d.advice?.relatedLine === undefined);
  if (pointedAt !== undefined) return pointedAt;
  const earlier = new Set(shown.slice(0, shown.indexOf(diagnostic)));
  // The same words about two lines are two mistakes, unless they point at one cause.
  return others.find((d) => earlier.has(d) && d.advice?.headline === advice?.headline && (d.line === line || advice?.relatedLine !== undefined));
}

/**
 * Successful compiles send warnings as LOG lines. Only known compiler messages
 * get advice here; runtime assertions keep the student's own wording.
 */
export function adviseIcarusLog(located: readonly LocatedDiagnostic[], snapshot: RunSnapshot): AdvisedDiagnostic[] {
  // Every simulation output line arrives here; most locate nothing and need no tokenizing.
  if (located.length === 0) return [];
  const files = filesOf(snapshot);
  return located.map((diagnostic) => {
    if (diagnostic.fromReport) return diagnostic;
    const file = files.get(diagnostic.fileId);
    const place = file && placeOf(diagnostic, file);
    const advice = place && (implicitWire(place) ?? messageAdvice(mistakePlace(place)) ?? compilerMessage(place));
    return advice ? { ...diagnostic, advice: { ...advice, compiler: COMPILER } } : diagnostic;
  });
}
