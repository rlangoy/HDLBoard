// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on top of GHDL's messages, where the measured output shows GHDL's words
 * mislead but its column does not — docs/editor_diagnostics_improvement_plan.md
 * § 4. The compiler's text is never replaced: advice is added next to it. Pure.
 *
 * GHDL's rules need its column, so they only take GHDL compile errors. Verilog
 * files get Icarus's line-level rules instead (icarusAdvice.ts,
 * docs/editor_diagnostics_verilog_research.md). `useDiagnostics` runs this on
 * ERROR frames; LOG lines get advice for known Icarus compiler messages,
 * GHDL's failed range checks and its warning about a value of other bits than its
 * target (`adviseLogDiagnostics`).
 * A failed range check names a line but no column; its advice comes from
 * rangeAdvice.ts, and type errors get typeAdvice.ts's.
 */

import { bracketLanguageOf } from './brackets/bracketLanguage';
import { openerOf, pairBrackets, type BracketMap } from './brackets/bracketPairs';
import type { ArgumentConversion, ValueConversion } from './conversionFix';
import { declaredNames } from './declaredNames';
import { withOneMessageAnArgument } from './argumentErrors';
import { firstRevealTarget, type LocatedDiagnostic, type RunSnapshot } from './diagnosticLocation';
import { isMuted } from './diagnosticStore';
import { adviceText } from './diagnosticText';
import { languageOfName } from './fileKinds';
import { ghdlColumnToIndex } from './ghdlColumn';
import { illegalNames, nextCodeAfter, unitsIn, type IllegalName } from './illegalNames';
import { adviseIcarusDiagnostics, adviseIcarusLog } from './icarusAdvice';
import {
  architectureAbove,
  architectureBegin,
  architectureMissingBegin,
  DECLARATION_WORDS,
  designUnitEnd,
  loneWord,
  statementRegionHome,
} from './vhdlStructure';
import { nearestInGroups, uniqueNearest } from './nearestWord';
import { adviseInputAssigned, type PortLookup } from './portModeAdvice';
import { adviseLengthCheck } from './operandLengthAdvice';
import { adviseRangeCheck, isConnectionError, isLengthWarning, isRangeCheck, type CheckedFile } from './rangeAdvice';
import { formalLookup } from './formalLookup';
import { emptyValueBefore } from './portMapCompletion/emptyValue';
import { adviseTypeError } from './typeAdvice';
import { splitLines } from './textLines';
import { addUseClause, clashingPackageInUse, failedImportLine, ieeeLibraryLine } from './useClauseFix';
import { GenericsSetByInstances, VhdlDeclarations } from './vhdlDeclarations';
import { namesIn } from './vhdlExpression';
import { tokenizeVhdlLine, type Token } from './vhdlHighlight';
import { packageDeclaring, type VhdlPackage } from './vhdlPackages';
import {
  isLibraryName,
  isReservedWord,
  JOINED_KEYWORDS,
  LIBRARY_NAMES,
  SUGGESTED_KEYWORDS,
} from './vhdlWords';
import { architectureHeaders, entityHeaders, sameName, suggestedEntityName } from './vhdlUnits';

/** A range in one line of the snapshot: 0-based character offsets, end exclusive. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * A change HDLBoard can make for the student, like VS Code's Quick Fix: add the
 * missing `use` clause, or insert the `begin` an architecture's statements lack,
 * or put it in place of the misspelled word written there, or name the entity
 * an architecture meant, or convert an assigned value, an argument, or one side of
 * an operator, to the type or the number of bits it needs.
 */
export type QuickFix =
  | { readonly kind: 'addIeeeLibrary' }
  | { readonly kind: 'addUseClause'; readonly pkg: VhdlPackage }
  | { readonly kind: 'insertBegin' }
  | { readonly kind: 'replaceWithBegin' }
  | { readonly kind: 'replaceEntityName'; readonly written: string; readonly entity: string }
  | ({ readonly kind: 'convertValue' } & ValueConversion)
  | ({ readonly kind: 'convertArgument' } & ArgumentConversion)
  | ({ readonly kind: 'convertOperand' } & ValueConversion);

/** What HDLBoard adds to a compiler message. */
export interface Advice {
  /** One sentence shown after the line in place of the compiler's text (§ 4.9). Absent: underline only. */
  readonly headline?: string;
  /** The word to underline on this line. */
  readonly span?: Span;
  /** Where to type a missing token, on relatedLine when supplied. */
  readonly insertionIndex?: number;
  /** Another line the advice is about (Rule D: the previous code line; Rule E: the `endif`). */
  readonly relatedLine?: number;
  /** The lines that declare what `fix` converts: it is right only while they stay as they are. */
  readonly declarationLines?: readonly number[];
  /** Set on muted follow-on errors (Rule F): the line of the first error. */
  readonly followOnOf?: number;
  /** Who printed the message, as the tooltip names it (`Icarus`); absent for GHDL, whose advice came first. */
  readonly compiler?: string;
  /** Offered next to the message; applied only when the student asks. */
  readonly fix?: QuickFix;
  /** A few words shown on `relatedLine` itself, saying why it is pointed at. */
  readonly relatedNote?: string;
  /**
   * From the live design check (docs/impl_sim_only_warnings.md § 5.2), not from a run:
   * it follows the code as it is edited, so a click or an edit does not clear it.
   */
  readonly liveCheck?: true;
}

export interface AdvisedDiagnostic extends LocatedDiagnostic {
  readonly advice?: Advice;
}

/** Rule B looks this many tokens either side of GHDL's caret, nearest first (§ 4.4). */
const KEYWORD_SEARCH_TOKENS = 3;
/** Shorter words are not "corrected" to a keyword: `rtl` is one edit from `rol`. */
const MIN_KEYWORD_TYPO_LENGTH = 4;
/** Rule C also takes 3-letter words: `inn` → `in`. */
const MIN_UNDECLARED_TYPO_LENGTH = 3;
/** Rules D and E reveal the line they name when it is this close to GHDL's line (§ 4.10). */
const REVEAL_RELATED_WITHIN_LINES = 10;

// ------------------------------------------------------------ Rule F (§ 4.8)

/**
 * GHDL's wording for a syntax error, from the measured corpus. `unit name
 * expected, found …` is what GHDL says for a missing `;` before an assignment.
 */
const SYNTAX_ERROR_PATTERNS: readonly RegExp[] = [
  / expected\b/, /^missing /, /^unexpected token /, /is expected/, /^object class keyword/,
  /must be followed by/, /must have a label/, /^incorrect constraint/, /^misspelling/,
];

/**
 * Messages GHDL prints only while it skips ahead to find its place again after a
 * syntax error. Short on purpose: `misspelling, "x" expected` and `'end' is
 * expected instead of …` also appear in cascades, but a student's own mistake
 * (`end architecture rtll;`) produces them too, so they stay visible.
 */
const LOST_PLACE_PATTERNS: readonly RegExp[] = [
  /^missing entity, architecture, package or configuration$/,
  /in a concurrent statement list$/,
  /^a generate statement must have a label$/,
  /^'generate' is expected instead of /,
  /^missing ";" at end of (architecture|entity|generate statement body)$/,
  /^"end" must be followed by /,
  // GHDL is still in the declarations because of the earlier error (a missing or misspelled `begin`).
  /^'begin' is expected instead of /,
];

/**
 * Follows from an earlier error in the same file whatever that error is
 * (mode-typo) — unless no file declares that entity at all (`unknownEntity`).
 */
const NOT_ANALYSED = /^entity "(?<name>.+)" was not analysed$/;

/** An entity declared in the project: `entity DE1_SoC is` on `line` of file `fileId`. */
interface DeclaredEntity {
  readonly name: string;
  readonly fileId: string;
  readonly line: number;
}

function entitiesOf(snapshot: RunSnapshot): DeclaredEntity[] {
  return snapshot.files.flatMap(({ id, content }) => entityHeaders(content).map((entity) => ({ ...entity, fileId: id })));
}

/**
 * `architecture rtl of DE1_SdddoC`: the entity GHDL names is declared nowhere in
 * the project, so the name is the student's mistake, not a follow-on of an error
 * in the entity. Undefined when the message is not that, or the entity exists.
 */
function unknownEntity(message: string, entities: readonly DeclaredEntity[]): string | undefined {
  const name = NOT_ANALYSED.exec(message)?.groups?.name;
  if (name === undefined) return undefined;
  return entities.some((entity) => entity.name.toLowerCase() === name.toLowerCase()) ? undefined : name;
}

export function isSyntaxError(message: string): boolean {
  return SYNTAX_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

/** `unexpected token 'signal' in a concurrent statement list`: GHDL names the word it stopped at. */
const UNEXPECTED_IN_CONCURRENT = /^unexpected token '(?<word>\w+)' in a concurrent statement list$/;

/** A declaration after `begin`: each one is the student's own mistake, never GHDL losing its place. */
function isMisplacedDeclaration(message: string): boolean {
  const word = UNEXPECTED_IN_CONCURRENT.exec(message)?.groups?.word;
  return word !== undefined && DECLARATION_WORDS.has(word.toLowerCase());
}

/** `architecture rtl2 of …` written inside an open architecture: GHDL stops at its first word. */
const NESTED_DESIGN_UNIT =
  /^unexpected token '(?<unit>architecture|entity|package|configuration|context)' in a concurrent statement list$/;

/**
 * A design unit started inside an architecture. GHDL then reads the rest of the
 * file as nonsense, so every later error in the file follows from this one.
 */
function nestedDesignUnit(message: string): string | undefined {
  return NESTED_DESIGN_UNIT.exec(message)?.groups?.unit;
}

function isLostPlace(message: string): boolean {
  return !isMisplacedDeclaration(message) && LOST_PLACE_PATTERNS.some((pattern) => pattern.test(message));
}

function isAdvisable(diagnostic: LocatedDiagnostic): boolean {
  return diagnostic.severity === 'error' && diagnostic.column !== undefined;
}

function byPosition(a: LocatedDiagnostic, b: LocatedDiagnostic): number {
  return a.line - b.line || (a.column ?? 0) - (b.column ?? 0);
}

/**
 * One file's muted follow-on errors (`errors` in position order), each with the
 * line of the error it follows from: the nearest earlier cause, so
 * that after two mistakes a cascade names the second. Only what cannot be an
 * independent mistake is muted: a later error on a line that already has one,
 * and a lost-place message — measured on 29 captures, this hides no second
 * mistake (§ 2.6). Everything after a design unit started inside an
 * architecture is muted too: GHDL reads the rest of the file wrongly.
 * `ownMistakes` are never muted otherwise.
 */
function followOnsInFile(
  errors: readonly LocatedDiagnostic[],
  ownMistakes: ReadonlySet<LocatedDiagnostic>,
  muted: Map<LocatedDiagnostic, number>,
): void {
  // Errors already muted (the extra errors at an illegal name) are no cause.
  const primary = errors.find((d) => !NOT_ANALYSED.test(d.message) && !muted.has(d));
  if (primary === undefined) return;
  const afterSyntaxError = isSyntaxError(primary.message);
  // After an earlier syntax error, GHDL may meet `architecture` only because it lost its place.
  const nested = errors.find((d) => nestedDesignUnit(d.message) !== undefined && (d === primary || !afterSyntaxError));
  // A cause is the first error or a mistake of its own after it; other errors left shown are no cause:
  // in a cascade GHDL prints some that no pattern mutes. An unknown entity before `primary` is none either.
  const isFollowOn = (error: LocatedDiagnostic, i: number): boolean => {
    if (nested !== undefined && byPosition(nested, error) < 0) return true;
    if (error === primary || ownMistakes.has(error)) return false;
    const lineHasEarlierError = i > 0 && errors[i - 1].line === error.line;
    const cascade = afterSyntaxError && (lineHasEarlierError || isLostPlace(error.message));
    return cascade || NOT_ANALYSED.test(error.message);
  };
  let cause: LocatedDiagnostic = primary;
  errors.forEach((error, i) => {
    if (muted.has(error)) return;
    if (isFollowOn(error, i)) muted.set(error, cause.line);
    else if (ownMistakes.has(error) && byPosition(error, primary) > 0) cause = error;
  });
}

/**
 * The muted follow-on errors of every file: first the extra errors GHDL prints
 * at an illegal name, then Rule F's. GHDL does not print errors in position
 * order (downto-typo prints 13:52 before 13:44), so each file's errors are
 * sorted first.
 */
function followOns(located: readonly LocatedDiagnostic[], own: OwnMistakes): ReadonlyMap<LocatedDiagnostic, number> {
  const muted = new Map<LocatedDiagnostic, number>(own.illegalNameFollowOns);
  for (const fileId of new Set(located.map((d) => d.fileId))) {
    const errors = located.filter((d) => d.fileId === fileId && isAdvisable(d)).sort(byPosition);
    followOnsInFile(errors, own.all, muted);
  }
  return muted;
}

// ---------------------------------------------------------------- context

interface PositionedToken {
  readonly text: string;
  readonly type: Token['type'];
  readonly start: number;
  readonly end: number;
}

interface SourceFile {
  /** Lines where GHDL could not resolve the library name in a use clause. */
  readonly failedIeeeUses: ReadonlySet<number>;
  /** The file as GHDL saw it, one entry per line, without a trailing `\r`. */
  readonly lines: readonly string[];
  /** Names declared in this file, as written (Rule C's suggestions). */
  readonly declared: readonly string[];
  /** Its objects and types, for the advice on ranges and types. */
  readonly declarations: VhdlDeclarations;
  readonly formals: CheckedFile['formals'];
  /** Lines with an error that is not muted. */
  readonly errorLines: ReadonlySet<number>;
}

interface Project {
  readonly files: ReadonlyMap<string, SourceFile>;
  /** Every name declared anywhere in the project, lower case (Rule B's exclusions). */
  readonly declared: ReadonlySet<string>;
  /** Every `entity … is` in the project: an architecture of another is an unknown entity. */
  readonly entities: readonly DeclaredEntity[];
  /** Mistakes found from the source before any error was muted (`ownMistakesOf`). */
  readonly own: OwnMistakes;
  /** Which way a port of any entity in the project goes. */
  readonly ports: PortLookup;
}

/** One error, with its line's tokens and the token GHDL's column points at. */
interface Place {
  readonly diagnostic: LocatedDiagnostic;
  readonly file: SourceFile;
  /** The line's tokens, without whitespace. */
  readonly tokens: readonly PositionedToken[];
  /** The character GHDL's column falls on (§ 4.2). */
  readonly index: number;
  /** Index into `tokens` of the anchor (§ 4.3), or -1. */
  readonly anchor: number;
}

/** The generics an instance anywhere in the run sets: their defaults are not their values. */
function genericsSetIn(snapshot: RunSnapshot): GenericsSetByInstances {
  return new GenericsSetByInstances(snapshot.files.map((file) => file.content));
}

function projectOf(
  located: readonly LocatedDiagnostic[],
  snapshot: RunSnapshot,
  muted: ReadonlyMap<LocatedDiagnostic, number>,
  entities: readonly DeclaredEntity[],
  own: OwnMistakes,
): Project {
  const files = new Map<string, SourceFile>();
  const genericsSet = genericsSetIn(snapshot);
  const formals = formalLookup(() => [...files.values()].map((file) => file.declarations));
  for (const file of snapshot.files) {
    const errorLines = located.filter((d) => d.fileId === file.id && isAdvisable(d) && !muted.has(d));
    const lines = splitLines(file.content);
    files.set(file.id, {
      lines,
      failedIeeeUses: failedIeeeUses(lines, errorLines),
      declarations: new VhdlDeclarations(lines, genericsSet),
      formals,
      declared: declaredNames(file.content),
      errorLines: new Set(errorLines.map((d) => d.line)),
    });
  }
  const declared = [...files.values()].flatMap((file) => file.declared.map((name) => name.toLowerCase()));
  return { files, declared: new Set(declared), entities, own, ports: portLookup(files, entities) };
}

/** Finds `port` in the declaration of `entity`, in whichever file declares it. */
function portLookup(files: ReadonlyMap<string, SourceFile>, entities: readonly DeclaredEntity[]): PortLookup {
  return (entity, port) => {
    const declaring = entities.find((e) => sameName(e.name, entity));
    const declarations = declaring && files.get(declaring.fileId)?.declarations;
    const object = declaring && declarations?.portAfter(declaring.line, port);
    if (object === undefined || declarations === undefined) return undefined;
    return object.mode;
  };
}

function positionedTokens(line: string): PositionedToken[] {
  const positioned: PositionedToken[] = [];
  let start = 0;
  for (const { text, type } of tokenizeVhdlLine(line)) {
    if (type !== 'whitespace') positioned.push({ text, type, start, end: start + text.length });
    start += text.length;
  }
  return positioned;
}

/**
 * The token GHDL's column is on; else the one that ends exactly there, because
 * for `missing ";" at end of …` GHDL points just after the last token it
 * accepted (§ 1). A column on whitespace between two unrelated tokens has none.
 */
function anchorToken(tokens: readonly PositionedToken[], index: number): number {
  const on = tokens.findIndex((token) => token.start <= index && index < token.end);
  return on >= 0 ? on : tokens.findIndex((token) => token.end === index);
}

function placeOf(diagnostic: LocatedDiagnostic, file: SourceFile): Place {
  const line = file.lines[diagnostic.line - 1] ?? '';
  const tokens = positionedTokens(line);
  const index = ghdlColumnToIndex(line, diagnostic.column ?? 1);
  return { diagnostic, file, tokens, index, anchor: anchorToken(tokens, index) };
}

function spanOf(token: PositionedToken | undefined): Span | undefined {
  return token && { start: token.start, end: token.end };
}

const WORD_TYPES: ReadonlySet<Token['type']> = new Set(['keyword', 'type', 'identifier']);

function isWord(token: PositionedToken): boolean {
  return WORD_TYPES.has(token.type);
}

// ------------------------------------------------------------ suggestions

/** Rule B's candidate test (§ 4.4). */
function suggestedKeyword(token: PositionedToken, project: Project): string | undefined {
  const { text } = token;
  const excluded = isReservedWord(text) || isLibraryName(text) || project.declared.has(text.toLowerCase());
  if (!isWord(token) || excluded || text.length < MIN_KEYWORD_TYPO_LENGTH) return undefined;
  return uniqueNearest(text, SUGGESTED_KEYWORDS);
}

/**
 * Rule C (§ 4.5): the nearest of the same file's names, the library names and
 * the keywords. A tie between groups goes to the earlier group; a tie inside the
 * winning group gives no suggestion.
 */
/**
 * The package table holds everyday words (`input`, `width`, `line`): a near miss of a
 * name the student declared (`input` for `inputs`) is a typo, not a forgotten `use`.
 */
function isNearDeclaredName(word: string, file: SourceFile): boolean {
  return word.length >= MIN_UNDECLARED_TYPO_LENGTH && nearestInGroups(word, [file.declared]) !== undefined;
}

function suggestedName(word: string, file: SourceFile): string | undefined {
  if (word.length < MIN_UNDECLARED_TYPO_LENGTH) return undefined;
  return nearestInGroups(word, [file.declared, LIBRARY_NAMES, SUGGESTED_KEYWORDS]);
}

// ------------------------------------------------------------ the rules

type Rule = (place: Place, project: Project) => Advice | undefined;

/** Rule E stops at the start of the design unit the error is in. */
const DESIGN_UNIT_KEYWORDS: ReadonlySet<string> = new Set(['architecture', 'entity', 'package', 'configuration']);

/** Rule E (§ 4.7): `endif` as the first word of a line, from the error line up to the start of its design unit. */
const joinedKeyword: Rule = ({ diagnostic, file }) => {
  if (!isSyntaxError(diagnostic.message)) return undefined;
  for (let line = diagnostic.line; line >= 1; line--) {
    const [first] = positionedTokens(file.lines[line - 1]);
    const word = first?.text ?? '';
    const wanted = JOINED_KEYWORDS.get(word.toLowerCase());
    if (wanted) return { headline: adviceText.joinedKeyword(word, line, wanted), relatedLine: line };
    if (DESIGN_UNIT_KEYWORDS.has(word.toLowerCase())) return undefined;
  }
  return undefined;
};

/** The anchor, then its neighbours nearest first; on a tie the one after the anchor first. */
function aroundAnchor({ tokens, anchor }: Place): PositionedToken[] {
  if (anchor < 0) return [];
  const order = [anchor];
  for (let step = 1; step <= KEYWORD_SEARCH_TOKENS; step++) order.push(anchor + step, anchor - step);
  return order.flatMap((i) => (tokens[i] ? [tokens[i]] : []));
}

/** Rule B (§ 4.4): a misspelled keyword near GHDL's caret. */
const misspelledKeyword: Rule = (place, project) => {
  if (!isSyntaxError(place.diagnostic.message)) return undefined;
  for (const token of aroundAnchor(place)) {
    const keyword = suggestedKeyword(token, project);
    if (keyword) return { headline: adviceText.keywordTypo(token.text, keyword), span: spanOf(token) };
  }
  return undefined;
};

const NO_DECLARATION = /^no declaration for "(?<name>.+)"$/;

function failedIeeeUses(lines: readonly string[], errors: readonly LocatedDiagnostic[]): ReadonlySet<number> {
  const failed = errors.filter(({ message, line }) =>
    NO_DECLARATION.exec(message)?.groups?.name.toLowerCase() === 'ieee' && ieeeLibraryLine(lines, line) !== undefined,
  );
  return new Set(failed.map(({ line }) => line));
}

const missingLibrary: Rule = ({ file, diagnostic }) => {
  const failed = file.failedIeeeUses;
  if (failed.size === 0) return undefined;
  const name = NO_DECLARATION.exec(diagnostic.message)?.groups?.name;
  if (!name) return undefined;
  const isLibrary = name.toLowerCase() === 'ieee';
  const use = isLibrary ? diagnostic.line : failedImportLine(file, diagnostic.line, name);
  if (use === undefined || !failed.has(use)) return undefined;
  const first = ieeeLibraryLine(file.lines, use);
  const cause = first !== undefined && failed.has(first) ? first : use;
  if (isLibrary && cause === diagnostic.line) {
    return { headline: adviceText.missingIeee(), fix: { kind: 'addIeeeLibrary' } };
  }
  return { headline: adviceText.followOn(cause), followOnOf: cause };
};

/** The name GHDL could not find, as the student wrote it, and where (when it is near GHDL's caret). */
function undeclaredWord(place: Place): { readonly word: string; readonly span?: Span } | undefined {
  const name = NO_DECLARATION.exec(place.diagnostic.message)?.groups?.name;
  if (name === undefined) return undefined;
  const written = aroundAnchor(place).find((token) => token.text.toLowerCase() === name.toLowerCase());
  return { word: written?.text ?? name, span: spanOf(written) };
}

/**
 * The missing package: `unsigned` without `use ieee.numeric_std.all;`. Offers the
 * `use` clause as a Quick Fix, or, when the file uses a package that clashes with
 * it (`std_logic_arith`), says so instead. No advice when the package is used
 * already: then the name is missing for another reason.
 */
const missingPackage: Rule = (place) => {
  const undeclared = undeclaredWord(place);
  const pkg = undeclared && packageDeclaring(undeclared.word);
  if (undeclared === undefined || pkg === undefined || isNearDeclaredName(undeclared.word, place.file)) return undefined;
  const { word, span } = undeclared;
  const { line } = place.diagnostic;
  const content = place.file.lines.join('\n');
  const clash = clashingPackageInUse(content, pkg, line);
  if (clash) return { headline: adviceText.packageClash(word, pkg, clash), span };
  if (addUseClause(content, pkg, line) === undefined) return undefined;
  return { headline: adviceText.missingPackage(word, pkg), span, fix: { kind: 'addUseClause', pkg } };
};

/** Rule C (§ 4.5): "did you mean" for an undeclared name, named as the student wrote it. */
const undeclaredName: Rule = (place) => {
  const undeclared = undeclaredWord(place);
  const suggestion = undeclared && suggestedName(undeclared.word, place.file);
  return suggestion ? { headline: adviceText.undeclared(undeclared.word, suggestion), span: undeclared.span } : undefined;
};

/**
 * A line may legitimately end with these and go on on the next line; any other
 * ending without `;` is unfinished (§ 4.6). Punctuation other than `)` counts as
 * going on: `(`, `,`, `=>`, `<=`, `+`, `&`.
 */
const CONTINUING_WORDS: ReadonlySet<string> = new Set([
  'is', 'begin', 'then', 'else', 'generate', 'loop',
  'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'not', 'mod', 'rem', 'abs',
  'sll', 'srl', 'sla', 'sra', 'rol', 'ror',
]);

function isCodeLine(line: string): boolean {
  return positionedTokens(line).some((token) => token.type !== 'comment');
}

/** The nearest line above `line` that holds code; comments and blank lines are skipped, however many. */
function previousCodeLine(file: Pick<SourceFile, 'lines'>, line: number): number | undefined {
  for (let above = line - 1; above >= 1; above--) if (isCodeLine(file.lines[above - 1])) return above;
  return undefined;
}

/** The nearest line below `line` that holds code; comments and blank lines are skipped. */
function nextCodeLine(file: Pick<SourceFile, 'lines'>, line: number): number | undefined {
  for (let below = line + 1; below <= file.lines.length; below++) if (isCodeLine(file.lines[below - 1])) return below;
  return undefined;
}

function looksUnfinished(line: string): boolean {
  const code = positionedTokens(line).filter((token) => token.type !== 'comment');
  const last = code[code.length - 1];
  if (last === undefined || last.text.endsWith(';')) return false;
  if (last.type === 'punctuation') return last.text.endsWith(')');
  return !CONTINUING_WORDS.has(last.text.toLowerCase());
}

const EXPECTED_WORD = /^['"](?<symbol>[^'"]+)['"] is expected/;
const MISSING_SEMICOLON = /';' expected|missing ";"|unit name expected/;

function previousLineHeadline(message: string, line: number): string {
  const symbol = EXPECTED_WORD.exec(message)?.groups?.symbol ?? (MISSING_SEMICOLON.test(message) ? ';' : undefined);
  return symbol ? adviceText.missingAtEnd(symbol, line) : adviceText.checkEndOfLine(line);
}

/**
 * Rule D (§ 4.6): GHDL's caret is on the first word of its line, and the code
 * line before it looks unfinished. Not when that line already shows an error of
 * its own: that error is the explanation, and a second one would contradict it
 * (process-typo would add "missing `<=` at the end of line 38" under the
 * `proces` advice on line 38).
 */
const causeOnPreviousLine: Rule = ({ diagnostic, file, tokens, index }) => {
  const caretStartsLine = tokens[0]?.start === index;
  if (!isSyntaxError(diagnostic.message) || !caretStartsLine) return undefined;
  const previous = previousCodeLine(file, diagnostic.line);
  if (previous === undefined || file.errorLines.has(previous)) return undefined;
  if (!looksUnfinished(file.lines[previous - 1])) return undefined;
  return { headline: previousLineHeadline(diagnostic.message, previous), relatedLine: previous };
};

/** How the advice names a declaration, from the word that starts it. */
function declarationKind(word: string): string {
  const lower = word.toLowerCase();
  if (lower === 'shared') return 'shared variable';
  if (lower === 'impure' || lower === 'pure') return `${word} function`;
  return word;
}

/** The advice, pointing at `line` (the `begin`) when there is one. */
function pointingAt(headline: string, line: number | undefined): Advice {
  return line === undefined ? { headline } : { headline, relatedLine: line };
}

// ------------------------------------------------- how the code is nested
// A declaration after `begin`, a design unit inside an architecture, an unknown
// entity: read from GHDL's own words and the shape of the code (vhdlStructure.ts).

/** `word` as the student wrote it, when GHDL's caret is on it; else `word` as GHDL printed it. */
function asWritten({ tokens, anchor }: Place, word: string): string {
  const atCaret = tokens[anchor]?.text;
  return atCaret?.toLowerCase() === word.toLowerCase() ? atCaret : word;
}

/** A declaration among an architecture's statements (`unexpected token 'signal' in a concurrent statement list`). */
const declarationInArchitectureBody: Rule = (place) => {
  const word = UNEXPECTED_IN_CONCURRENT.exec(place.diagnostic.message)?.groups?.word;
  if (word === undefined || !isMisplacedDeclaration(place.diagnostic.message)) return undefined;
  const written = asWritten(place, word);
  if (written.toLowerCase() === 'variable') return { headline: adviceText.variableInArchitecture() };
  const begin = architectureBegin(place.file.lines, place.diagnostic.line);
  return pointingAt(adviceText.declarationAfterBegin(declarationKind(written), 'is', begin), begin);
};

const VALUE_EXPECTED = 'primary expression expected';

/** `port map (A => , B => x)`: the port still has no value. GHDL points at what comes after it. */
const emptyMapValue: Rule = ({ diagnostic, file, index }) => {
  if (diagnostic.message !== VALUE_EXPECTED) return undefined;
  const empty = emptyValueBefore(file.lines, { line: diagnostic.line, index });
  if (empty === undefined) return undefined;
  const headline = adviceText.emptyMapValue(empty.kind, empty.formal);
  return { headline, insertionIndex: empty.index, ...(empty.line !== diagnostic.line && { relatedLine: empty.line }) };
};

const DECLARATION_IN_STATEMENTS = 'declaration not allowed within statements';

/** A declaration among a process's or subprogram's statements. */
const declarationInStatements: Rule = ({ diagnostic, file, tokens, anchor }) => {
  const written = tokens[anchor]?.text;
  if (diagnostic.message !== DECLARATION_IN_STATEMENTS || written === undefined) return undefined;
  if (!DECLARATION_WORDS.has(written.toLowerCase())) return undefined;
  const home = statementRegionHome(file.lines, diagnostic.line);
  if (home === undefined) return undefined;
  if (written.toLowerCase() === 'signal' && home.region === 'process') {
    const begin = architectureBegin(file.lines, diagnostic.line);
    return pointingAt(adviceText.signalInProcess(begin), begin);
  }
  const opener = home.region === 'process' ? 'process' : 'is';
  return pointingAt(adviceText.declarationAfterBegin(declarationKind(written), opener, home.beginLine), home.beginLine);
};

const OBJECT_CLASS_EXPECTED = "object class keyword such as 'variable' is expected";
/** GHDL still reads the architecture's declarations and meets a statement. */
const BEGIN_EXPECTED = /^'begin' is expected instead of /;

/** The first pattern a line's code matches names the statement it starts, in the advice's words. */
const STATEMENT_KINDS: readonly (readonly [RegExp, string])[] = [
  [/^\s*(\w+\s*:\s*)?(postponed\s+)?process\b/i, 'process'],
  [/^\s*\w+\s*:\s*(entity|component|configuration)\b|\bport\s+map\b/i, 'instance'],
  [/^\s*\w+\s*:\s*(if|for|case)\b|\bgenerate\b/i, 'generate statement'],
  [/^\s*(\w+\s*:\s*)?(postponed\s+)?assert\b/i, 'assertion'],
  [/^\s*(\w+\s*:\s*)?with\b|<=/, 'assignment'],
];

/** The statement a line starts (`assignment`, `process` …); undefined when the line does not look like one. */
function statementKind(line: string): string | undefined {
  const code = line.replace(/--.*$/, '');
  return STATEMENT_KINDS.find(([pattern]) => pattern.test(code))?.[1];
}

/** What the advice calls the line GHDL asked for `begin` on when it starts no statement it knows. */
const ANY_LINE = 'line';

/**
 * How an architecture's `begin` went missing: never written before the first
 * statement (`assignment`, `process` …), or written wrong (`begisasa`).
 */
type MissingBegin =
  | { readonly kind: 'notWritten'; readonly beforeStatement: string }
  | { readonly kind: 'misspelled'; readonly word: string };

/** A line that ends what is open: here, the architecture with no statements yet. */
const STARTS_WITH_END = /^\s*end\b/i;

/**
 * The word alone on `line` where `begin` belongs: the next code line starts a
 * statement, or ends the architecture. Any word, however far from `begin`.
 */
function misspelledBeginOn(lines: readonly string[], line: number): string | undefined {
  const lone = loneWord(lines[line - 1] ?? '');
  if (lone === undefined || isReservedWord(lone.word)) return undefined;
  const next = nextCodeLine({ lines }, line);
  const nextText = next === undefined ? '' : lines[next - 1];
  const beginBelongsHere = statementKind(nextText) !== undefined || STARTS_WITH_END.test(nextText);
  return beginBelongsHere ? lone.word : undefined;
}

/**
 * An architecture's `begin` that is missing where GHDL reports `error`: it still
 * reads declarations, so it asks for an object class keyword such as
 * `variable`, or for `begin`. Only the first error in the architecture
 * (`earlier`, all the file's errors before this one): after another one, that
 * one explains it.
 */
function missingBeginAt(
  error: LocatedDiagnostic,
  lines: readonly string[],
  earlier: readonly LocatedDiagnostic[],
): MissingBegin | undefined {
  const asksForBegin = BEGIN_EXPECTED.test(error.message);
  if (!asksForBegin && error.message !== OBJECT_CLASS_EXPECTED) return undefined;
  const header = architectureMissingBegin(lines, error.line);
  if (header === undefined || earlier.some((d) => d.line >= header)) return undefined;
  const statement = statementKind(lines[error.line - 1] ?? '');
  if (statement !== undefined) return { kind: 'notWritten', beforeStatement: statement };
  const misspelled = misspelledBeginOn(lines, error.line);
  if (misspelled !== undefined) return { kind: 'misspelled', word: misspelled };
  return asksForBegin ? { kind: 'notWritten', beforeStatement: ANY_LINE } : undefined;
}

/** The missing `begin`, with a Quick Fix that inserts it, or puts it in place of the misspelled word. */
const missingArchitectureBegin: Rule = ({ diagnostic }, project) => {
  const missing = project.own.missingBegins.get(diagnostic);
  if (missing === undefined) return undefined;
  switch (missing.kind) {
    case 'misspelled':
      return { headline: adviceText.misspelledBegin(missing.word), fix: { kind: 'replaceWithBegin' } };
    case 'notWritten':
      return { headline: adviceText.missingBegin(missing.beforeStatement), fix: { kind: 'insertBegin' } };
  }
};

/**
 * `architecture rtl2 of …` inside `rtl`, which has no `end architecture;` yet:
 * says so on the inner `architecture`, and points at the outer one's header.
 */
const designUnitInsideArchitecture: Rule = ({ diagnostic, file }) => {
  const unit = nestedDesignUnit(diagnostic.message);
  if (unit === undefined) return undefined;
  const outer = architectureAbove(file.lines, diagnostic.line);
  const headline = adviceText.unitInsideArchitecture(unit.toLowerCase(), outer?.name);
  if (outer === undefined) return { headline };
  return { headline, relatedLine: outer.line, relatedNote: adviceText.alreadyInsideArchitecture() };
};

/**
 * `architecture rtl of DE1_SdddoC` when no file declares that entity. Suggests
 * the nearest entity name, or the project's only entity, and points at its
 * declaration when it is in the same file, with a Quick Fix that writes that name.
 */
const entityNotFound: Rule = (place, project) => {
  const name = unknownEntity(place.diagnostic.message, project.entities);
  if (name === undefined) return undefined;
  const written = asWritten(place, name);
  const entity = suggestedEntity(written, project.entities);
  const lineInThisFile = entity?.fileId === place.diagnostic.fileId ? entity.line : undefined;
  const advice = pointingAt(adviceText.unknownEntity(written, entity?.name, lineInThisFile), lineInThisFile);
  if (entity === undefined || !namesEntityAfterOf(place, written)) return advice;
  return { ...advice, fix: { kind: 'replaceEntityName', written, entity: entity.name } };
};

/** The Quick Fix's line holds the whole `architecture rtl of <written> is`: only there can it change the name. */
function namesEntityAfterOf({ file, diagnostic }: Place, written: string): boolean {
  return architectureHeaders(file.lines[diagnostic.line - 1] ?? '').some((header) => sameName(header.entity, written));
}

/** The entity the student probably meant: the nearest name, else the project's only entity. */
function suggestedEntity(written: string, entities: readonly DeclaredEntity[]): DeclaredEntity | undefined {
  const name = suggestedEntityName(written, entities.map((entity) => entity.name));
  return entities.find((entity) => entity.name === name);
}

/** An integer inside square brackets cannot be a VHDL subprogram signature. */
const squareIndex: Rule = ({ diagnostic, file, index }) => {
  if (!diagnostic.message.startsWith("']' is expected")) return undefined;
  const line = file.lines[diagnostic.line - 1] ?? '';
  const name = /\b([a-z]\w*)\s*\[\s*$/i.exec(line.slice(0, index));
  const subscript = /^(\d+)\s*\]/.exec(line.slice(index));
  if (!name || !subscript) return undefined;
  const span = { start: name.index, end: index + subscript[0].length };
  return { headline: adviceText.squareIndex(name[1], subscript[1]), span };
};

/** A real conditional generate needs a label. Only "then" tells us the student meant a sequential if. */
const sequentialIf: Rule = ({ diagnostic, tokens, anchor, file }) => {
  if (diagnostic.message !== 'a generate statement must have a label') return undefined;
  if (tokens[anchor]?.text.toLowerCase() !== 'if') return undefined;
  for (let line = diagnostic.line; line <= file.lines.length; line++) {
    const condition = line === diagnostic.line ? tokens.slice(anchor + 1) : positionedTokens(file.lines[line - 1]);
    for (const token of condition) {
      if (token.text.toLowerCase() === 'then') return { headline: adviceText.sequentialIf() };
      if (/^(generate|end|if)$/i.test(token.text) || (token.type === 'punctuation' && token.text.includes(';'))) return undefined;
    }
  }
  return undefined;
};

// ------------------------------------- an extra `)` (docs/impl_bracket_matching.md § 4.5)

/** GHDL names the bracket it wanted itself (`')' is expected instead of ']'`): its words say it already. */
const NAMES_A_BRACKET = /^'[()[\]{}]' is expected/;

const VHDL_BRACKETS = bracketLanguageOf('vhdl');

function bracketsOf(lines: readonly string[]): BracketMap {
  return pairBrackets(lines.map(tokenizeVhdlLine), VHDL_BRACKETS);
}

/** A closing bracket, perhaps after spaces, at the end of the code before the extra one. */
const ENDS_WITH_CLOSER = /[)\]}]\s*$/;

/**
 * A closer doubled (`SW(1))`): the brackets before it on its line all pair among
 * themselves and the last of them closes just before it. Then it is one too many;
 * after `a + b)` an opener may as well be missing (`(a + b)`).
 */
function isDoubledCloser(line: string, index: number): boolean {
  const before = line.slice(0, index);
  return ENDS_WITH_CLOSER.test(before) && bracketsOf([before]).unmatched.length === 0;
}

/**
 * GHDL's caret on a closing bracket with nothing to close (`LEDR(0) <= SW(1));`):
 * it says `missing ";"`, but the bracket is the mistake. "Delete it" only for a
 * doubled closer; otherwise an opener may be what is missing.
 */
const unmatchedClosingBracket: Rule = ({ diagnostic, file, index }) => {
  if (!isSyntaxError(diagnostic.message) || NAMES_A_BRACKET.test(diagnostic.message)) return undefined;
  const line = file.lines[diagnostic.line - 1] ?? '';
  const closer = line.charAt(index);
  const opener = openerOf(closer);
  const unexpected = opener !== undefined && bracketsOf(file.lines).unmatchedAt({ line: diagnostic.line - 1, offset: index });
  if (opener === undefined || !unexpected) return undefined;
  const headline = isDoubledCloser(line, index)
    ? adviceText.extraClosingBracket(closer, opener)
    : adviceText.unmatchedClosingBracket(closer, opener);
  return { headline, span: { start: index, end: index + 1 } };
};

const NO_DESIGN_UNIT = 'missing entity, architecture, package or configuration';

interface ExtraEnd {
  /** The line that closed the design unit. */
  readonly closedLine: number;
  /** What it closed, as that line says (`architecture`). */
  readonly kind?: string;
}

/**
 * An extra `end architecture;`: GHDL finds no design unit to close, and the code
 * line before it is the error-free end of one — or another extra `end`
 * (`extraBefore`, by line). `errorLines`: every line of the file with an error.
 */
function extraEndAt(
  error: LocatedDiagnostic,
  lines: readonly string[],
  errorLines: ReadonlySet<number>,
  extraBefore: ReadonlyMap<number, ExtraEnd>,
): ExtraEnd | undefined {
  if (error.message !== NO_DESIGN_UNIT || designUnitEnd(lines[error.line - 1] ?? '') === undefined) return undefined;
  const previous = previousCodeLine({ lines }, error.line);
  const closing = previous === undefined ? undefined : designUnitEnd(lines[previous - 1]);
  if (previous === undefined || closing === undefined) return undefined;
  const genuine = errorLines.has(previous) ? undefined : { closedLine: previous, kind: closing.kind };
  return extraBefore.get(previous) ?? genuine;
}

/** The code of a line, without its comment, to underline. */
function codeSpan(line: string): Span | undefined {
  const code = positionedTokens(line).filter((token) => token.type !== 'comment');
  return code.length === 0 ? undefined : { start: code[0].start, end: code[code.length - 1].end };
}

/** The extra `end`, underlined whole, pointing at the line that closed the design unit. */
const extraEnd: Rule = ({ diagnostic, file }, project) => {
  const extra = project.own.extraEnds.get(diagnostic);
  if (extra === undefined) return undefined;
  const span = codeSpan(file.lines[diagnostic.line - 1] ?? '');
  return { headline: adviceText.extraEnd(extra.closedLine, extra.kind), relatedLine: extra.closedLine, ...(span && { span }) };
};

/**
 * The student's own mistakes, read from the source before any error is muted:
 * each is a cause the follow-ons after it are named after, and is never muted
 * as a cascade itself.
 */
interface OwnMistakes {
  /** The line each extra `end`'s design unit was closed on, and its kind. */
  readonly extraEnds: ReadonlyMap<LocatedDiagnostic, ExtraEnd>;
  /** How the `begin` went missing, for each error it explains. */
  readonly missingBegins: ReadonlyMap<LocatedDiagnostic, MissingBegin>;
  /** The illegal name each error is the first of: the one that says what is wrong with the name. */
  readonly illegalNames: ReadonlyMap<LocatedDiagnostic, IllegalName>;
  /** GHDL's other errors at an illegal name, muted, each with the line of the name. */
  readonly illegalNameFollowOns: ReadonlyMap<LocatedDiagnostic, number>;
  /** These three, the misplaced declarations and the unknown entities. */
  readonly all: ReadonlySet<LocatedDiagnostic>;
}

/** A line whose code (without its comment) ends with `;`: nothing is missing at its end. */
function endsWithSemicolon(line: string): boolean {
  return line.replace(/--.*$/, '').trimEnd().endsWith(';');
}

/**
 * The illegal name GHDL's caret is on (`on`), or just before, with only spaces
 * and comments between. Before it on an earlier line only when that line ends
 * with `;`: then GHDL's `missing ";"` there is the name's doing, while on a line
 * without one it is a mistake of its own and stays shown.
 */
function illegalNameAt(
  error: LocatedDiagnostic,
  lines: readonly string[],
  names: readonly IllegalName[],
): { readonly name: IllegalName; readonly on: boolean } | undefined {
  const index = ghdlColumnToIndex(lines[error.line - 1] ?? '', error.column ?? 1);
  const on = names.find((name) => name.line === error.line && name.start <= index && index < name.end);
  if (on !== undefined) return { name: on, on: true };
  const next = nextCodeAfter(lines, error.line, index);
  const before = next && names.find((name) => name.line === next.line && name.start === next.index);
  if (before === undefined || (before.line !== error.line && !endsWithSemicolon(lines[error.line - 1] ?? ''))) return undefined;
  return { name: before, on: false };
}

/**
 * Ties each of one file's errors (`errors`, in position order) to the illegal
 * name it is at: GHDL prints up to four errors for one (`1KHz`), and its words
 * do not say what is wrong. The first error on the name says it, else the first
 * just before it; the others are muted. `namesOf` reads the file's illegal
 * names, only when it has errors.
 */
function claimIllegalNames(
  errors: readonly LocatedDiagnostic[],
  lines: readonly string[],
  namesOf: () => readonly IllegalName[],
  leads: Map<LocatedDiagnostic, IllegalName>,
  followOnsOf: Map<LocatedDiagnostic, number>,
): void {
  if (errors.length === 0) return;
  const names = namesOf();
  if (names.length === 0) return;
  const claims = new Map<IllegalName, { error: LocatedDiagnostic; on: boolean }[]>();
  for (const error of errors) {
    const at = illegalNameAt(error, lines, names);
    if (at === undefined) continue;
    const claimed = claims.get(at.name) ?? [];
    claimed.push({ error, on: at.on });
    claims.set(at.name, claimed);
  }
  for (const [name, claimed] of claims) {
    const lead = (claimed.find((claim) => claim.on) ?? claimed[0]).error;
    leads.set(lead, name);
    for (const { error } of claimed) if (error !== lead) followOnsOf.set(error, name.line);
  }
}

function ownMistakesOf(
  located: readonly LocatedDiagnostic[],
  snapshot: RunSnapshot,
  entities: readonly DeclaredEntity[],
): OwnMistakes {
  const extraEnds = new Map<LocatedDiagnostic, ExtraEnd>();
  const missingBegins = new Map<LocatedDiagnostic, MissingBegin>();
  const illegalNameLeads = new Map<LocatedDiagnostic, IllegalName>();
  const illegalNameFollowOns = new Map<LocatedDiagnostic, number>();
  // A package in one file can declare the physical unit another file writes (`2cm`).
  let units: ReadonlySet<string> | undefined;
  const unitsOfProject = (): ReadonlySet<string> => (units ??= unitsIn(snapshot.files.map((file) => file.content)));
  for (const { id, content } of snapshot.files) {
    const lines = splitLines(content);
    const errors = located.filter((d) => d.fileId === id && isAdvisable(d)).sort(byPosition);
    claimIllegalNames(errors, lines, () => illegalNames(content, unitsOfProject()), illegalNameLeads, illegalNameFollowOns);
    const errorLines = new Set(errors.map((d) => d.line));
    const extraByLine = new Map<number, ExtraEnd>();
    errors.forEach((error, i) => {
      const extra = extraEndAt(error, lines, errorLines, extraByLine);
      if (extra !== undefined) {
        extraByLine.set(error.line, extra);
        extraEnds.set(error, extra);
      }
      const missing = missingBeginAt(error, lines, errors.slice(0, i));
      if (missing !== undefined) missingBegins.set(error, missing);
    });
  }
  const isNamedFromMessage = (d: LocatedDiagnostic): boolean =>
    isMisplacedDeclaration(d.message) || unknownEntity(d.message, entities) !== undefined;
  const all = new Set([
    ...located.filter(isNamedFromMessage),
    ...extraEnds.keys(),
    ...missingBegins.keys(),
    ...illegalNameLeads.keys(),
  ]);
  return { extraEnds, missingBegins, illegalNames: illegalNameLeads, illegalNameFollowOns, all };
}

/**
 * A name that breaks VHDL's rules (`1KHz`, `_x`, `x_`, `a__b`, `tellerø`),
 * underlined; pointed at when GHDL's caret is on the line before it.
 */
const illegalName: Rule = ({ diagnostic }, project) => {
  const name = project.own.illegalNames.get(diagnostic);
  if (name === undefined) return undefined;
  const headline = adviceText.illegalName(name.text, name.problem);
  if (name.line !== diagnostic.line) return { headline, relatedLine: name.line };
  return { headline, span: { start: name.start, end: name.end } };
};

/** An index, initial value or string length outside its declared range, found by analysis. */
const rangeError: Rule = ({ diagnostic, file, index }) => adviseRangeCheck(diagnostic.message, diagnostic.line, file, index);

/** A value of one type where another is needed. */
const typeError: Rule = ({ diagnostic, file, index }) => {
  const text = file.lines[diagnostic.line - 1] ?? '';
  return adviseTypeError({ ...file, message: diagnostic.message, line: diagnostic.line, text, caret: index, details: diagnostic.details });
};

/** An input port assigned: which way it goes, and the assignment the other way round. */
const inputAssigned: Rule = ({ diagnostic, file }, project) =>
  adviseInputAssigned({ message: diagnostic.message, lines: file.lines, line: diagnostic.line, ports: project.ports });

/**
 * Tried in order; the first advice wins. The tables are certain where distance is a
 * guess, so E is first, and the missing package comes before Rule C's "did you mean".
 * The rules read from GHDL's own words and the shape of the code go before all,
 * and an illegal name, read from the source alone, before those.
 */
const RULES: readonly Rule[] = [
  illegalName,
  missingLibrary,
  emptyMapValue,
  squareIndex,
  sequentialIf,
  rangeError,
  typeError,
  inputAssigned,
  extraEnd,
  entityNotFound,
  designUnitInsideArchitecture,
  declarationInArchitectureBody,
  declarationInStatements,
  missingArchitectureBegin,
  unmatchedClosingBracket,
  joinedKeyword,
  misspelledKeyword,
  missingPackage,
  undeclaredName,
  causeOnPreviousLine,
];

// ------------------------------------------------------------ public

function adviceFor(place: Place, project: Project): Advice | undefined {
  const underline = spanOf(place.tokens[place.anchor]);
  for (const rule of RULES) {
    const advice = rule(place, project);
    if (advice) return { ...advice, span: advice.span ?? underline };
  }
  if (/^(';' expected|missing ";") at end of /.test(place.diagnostic.message)) {
    const previous = place.tokens.find((token) => token.end === place.index);
    if (previous) return { span: spanOf(previous), insertionIndex: place.index };
  }
  return underline && { span: underline };
}

/**
 * Adds advice to GHDL compile errors (§ 4.1): the word to underline (Rule A),
 * a headline when a rule is confident (B–E), and the muting of follow-on errors
 * (F). Keeps the input order; diagnostics without advice come back unchanged.
 */
function adviseGhdlDiagnostics(located: readonly LocatedDiagnostic[], snapshot: RunSnapshot): AdvisedDiagnostic[] {
  const entities = entitiesOf(snapshot);
  const own = ownMistakesOf(located, snapshot, entities);
  const muted = followOns(located, own);
  const project = projectOf(located, snapshot, muted, entities, own);
  const advised = withQuietInterpretations(withQuietRedefinitions(located)).map((diagnostic) => {
    const file = project.files.get(diagnostic.fileId);
    if (file === undefined) return diagnostic;
    if (isRunCheck(diagnostic)) return withAdvice(diagnostic, withDeclarationLines(adviseRunCheck(diagnostic, file), diagnostic.line, file));
    if (!isAdvisable(diagnostic)) return diagnostic;
    const causeLine = muted.get(diagnostic);
    if (causeLine !== undefined) {
      const headline = causeLine === diagnostic.line ? adviceText.followOnSameLine() : adviceText.followOn(causeLine);
      return { ...diagnostic, advice: { headline, followOnOf: causeLine } };
    }
    return withAdvice(diagnostic, withDeclarationLines(adviceFor(placeOf(diagnostic, file), project), diagnostic.line, file));
  });
  return withOneMessageAnArgument(advised);
}

/**
 * A check that failed while the design ran: GHDL names its line, never its column;
 * or one that failed in the IEEE library, placed in the design by libraryCheck.ts.
 */
function isFailedRunCheck(diagnostic: LocatedDiagnostic): boolean {
  if (diagnostic.libraryCheck) return diagnostic.severity === 'error';
  return diagnostic.severity === 'error' && diagnostic.column === undefined && isRangeCheck(diagnostic.message);
}

/** A check that failed in the run, or as it started, or one that will: GHDL's warning at analysis, with a column, about a value of other bits than its target. */
function isRunCheck(diagnostic: LocatedDiagnostic): boolean {
  const isWarned = diagnostic.severity === 'warning' && diagnostic.column !== undefined && isLengthWarning(diagnostic.message);
  const isConnection = diagnostic.severity === 'error' && isConnectionError(diagnostic.message);
  return isWarned || isConnection || isFailedRunCheck(diagnostic);
}

function adviseRunCheck({ message, line, column, libraryCheck, atStatement }: LocatedDiagnostic, file: CheckedFile): Advice | undefined {
  if (libraryCheck) return adviseLengthCheck(message, line, file, atStatement === true);
  const caret = column === undefined ? undefined : ghdlColumnToIndex(file.lines[line - 1] ?? '', column);
  return adviseRangeCheck(message, line, file, caret);
}

function withAdvice(diagnostic: LocatedDiagnostic, advice: Advice | undefined): AdvisedDiagnostic {
  return advice ? { ...diagnostic, advice } : diagnostic;
}

const TYPE_DECLARATION = /\b(?:sub)?type\s+(?<name>\w+)\s+is\b/i;

/** The 1-based lines that declare `name`, as it is seen on `line`: an object or a type, from its first line to the one with its `;`. */
function linesDeclaring(name: string, line: number, { lines, declarations }: CheckedFile): number[] {
  const typeLine = lines.findIndex((text) => TYPE_DECLARATION.exec(text)?.groups?.name.toLowerCase() === name.toLowerCase()) + 1;
  const first = declarations.objectAt(name, line)?.line ?? typeLine;
  if (first === 0) return [];
  const rest = lines.slice(first - 1).findIndex((text) => text.includes(';'));
  return Array.from({ length: Math.max(rest, 0) + 1 }, (_, i) => first + i);
}

/** The advice, with the lines its Quick Fix was worked out from: those of the names it converts, and of the names in their types and in the parameter's (`N - 1 downto 0`). */
function withDeclarationLines(advice: Advice | undefined, line: number, file: CheckedFile): Advice | undefined {
  const fix = advice?.fix;
  if (fix === undefined || !('conversion' in fix)) return advice;
  const formal = fix.kind === 'convertArgument' ? file.formals(fix.callee, fix.formal, file.declarations)?.declaration : undefined;
  const names = new Set(namesIn(`${fix.target ?? ''} ${fix.written} ${formal?.typeText ?? ''}`));
  const declaring = new Set(formal && Array.from({ length: formal.lastLine - formal.line + 1 }, (_, i) => formal.line + i));
  // A Set goes on to the names added while it is read.
  for (const name of names) {
    const object = file.declarations.objectAt(name, line);
    const declaredOn = linesDeclaring(name, line, file);
    const typeText = declaredOn.map((declared) => file.lines[declared - 1]).join(' ');
    declaredOn.forEach((declared) => declaring.add(declared));
    namesIn(object === undefined ? typeText : `${object.typeText} ${object.initial ?? ''}`).forEach((used) => names.add(used));
  }
  return declaring.size === 0 ? advice : { ...advice, declarationLines: [...declaring] };
}

/** GHDL's `operator "=" is overloaded`, then a line that lists the library's operators it might be. */
const OVERLOADED = /^operator ".+" is overloaded$/;
const INTERPRETATIONS = /^possible interpretations are:$/;

/**
 * GHDL's `possible interpretations are:` made quiet (tooltip only): it only goes
 * on from `is overloaded` at the same place, whose advice (typeAdvice.ts) says
 * what is wrong; the interpretations it lists are in numeric_std, not the design.
 */
function withQuietInterpretations(located: readonly LocatedDiagnostic[]): LocatedDiagnostic[] {
  const placeKey = (d: LocatedDiagnostic): string => `${d.fileId}:${d.line}:${d.column}`;
  const overloadedPlaces = new Set(located.filter((d) => OVERLOADED.test(d.message)).map(placeKey));
  const goesOn = (d: LocatedDiagnostic): boolean => INTERPRETATIONS.test(d.message) && overloadedPlaces.has(placeKey(d));
  return located.map((d) => (goesOn(d) ? { ...d, quiet: true } : d));
}

/** GHDL's pair of warnings for a second architecture of one name in one file. */
const ARCHITECTURE_REDEFINED = /^architecture ".+" of ".+" defined at line \d+:\d+ is now architecture /;
const UNIT_REDEFINED = /^redefinition of a library unit in same design file/;

/**
 * GHDL's warnings about a second architecture of one name in one file, made
 * quiet (tooltip only): HDLBoard's own check at Start (duplicateArchitectures.ts)
 * already says it in plain words on the same line. The unit warning stays when
 * it is about something else, an entity declared twice.
 */
function withQuietRedefinitions(located: readonly LocatedDiagnostic[]): LocatedDiagnostic[] {
  const lineKey = (d: LocatedDiagnostic): string => `${d.fileId}:${d.line}`;
  const isArchitectureRedefined = (d: LocatedDiagnostic): boolean => ARCHITECTURE_REDEFINED.test(d.message);
  const isRedefinition = (d: LocatedDiagnostic): boolean => isArchitectureRedefined(d) || UNIT_REDEFINED.test(d.message);
  const linesWithRedefinedArchitecture = new Set(located.filter(isArchitectureRedefined).map(lineKey));
  const saidByHdlBoard = (d: LocatedDiagnostic): boolean => linesWithRedefinedArchitecture.has(lineKey(d)) && isRedefinition(d);
  return located.map((d) => (saidByHdlBoard(d) ? { ...d, quiet: true } : d));
}

type Advisor = (located: readonly LocatedDiagnostic[], snapshot: RunSnapshot) => AdvisedDiagnostic[];

/**
 * A VHDL run's LOG lines: GHDL prints its failed checks there (to stdout, one line
 * a frame), after its warning about a value of other bits than its target. Only those
 * get advice — never the design's own reports.
 */
function adviseGhdlRunChecks(
  located: readonly LocatedDiagnostic[],
  snapshot: RunSnapshot,
  { known, checkedFile }: RunChecks,
): AdvisedDiagnostic[] {
  // Most LOG lines are the design's own output: read the project only for a check.
  if (!located.some(isRunCheck)) return [...located];
  return located.map((diagnostic) => {
    const file = snapshot.files.find((f) => f.id === diagnostic.fileId);
    if (file === undefined || !isRunCheck(diagnostic)) return diagnostic;
    // A check that lets the run go on (`?=` on every clock edge) repeats: its advice is worked out once.
    const key = [file.id, diagnostic.line, diagnostic.column, diagnostic.message].join('\n');
    if (!known.has(key)) {
      const checked = checkedFile(file);
      known.set(key, withDeclarationLines(adviseRunCheck(diagnostic, checked), diagnostic.line, checked));
    }
    return withAdvice(diagnostic, known.get(key));
  });
}

/** What is worked out once in a run, whose LOG lines come one by one. */
interface RunChecks {
  /** The advice already given, by place and message. */
  readonly known: Map<string, Advice | undefined>;
  readonly checkedFile: (file: RunSnapshot['files'][number]) => CheckedFile;
}

function runChecksOf(snapshot: RunSnapshot): RunChecks {
  const files = new Map<string, CheckedFile>();
  let genericsSet: GenericsSetByInstances | undefined;
  const read = (content: string): CheckedFile => {
    const lines = splitLines(content);
    genericsSet ??= genericsSetIn(snapshot);
    return { lines, declarations: new VhdlDeclarations(lines, genericsSet), formals };
  };
  const checkedFile: RunChecks['checkedFile'] = ({ id, content }) => {
    const checked = files.get(id) ?? read(content);
    files.set(id, checked);
    return checked;
  };
  const formals = formalLookup(() => snapshot.files.map((file) => checkedFile(file).declarations));
  return { known: new Map(), checkedFile };
}

/** Per run: the snapshot useDiagnostics keeps for it. */
const checksOfRun = new WeakMap<RunSnapshot, RunChecks>();

/**
 * Each file's messages go to its language's advisor, picked by the file's name
 * (docs/editor_diagnostics_verilog_research.md § 6): the parser still does not
 * know which tool ran, but the snapshot knows each file's language. Each advisor
 * sees only its own language's files. Keeps the input order.
 */
function byLanguage(
  located: readonly LocatedDiagnostic[],
  snapshot: RunSnapshot,
  advisors: { readonly verilog: Advisor; readonly other: Advisor },
): AdvisedDiagnostic[] {
  const isVerilogFile = (file: RunSnapshot['files'][number]): boolean => languageOfName(file.name) === 'verilog';
  const verilogIds = new Set(snapshot.files.filter(isVerilogFile).map((file) => file.id));
  const isVerilog = (diagnostic: LocatedDiagnostic): boolean => verilogIds.has(diagnostic.fileId);
  const verilogSnapshot = { files: snapshot.files.filter(isVerilogFile) };
  const otherSnapshot = { files: snapshot.files.filter((file) => !isVerilogFile(file)) };
  const verilog = advisors.verilog(located.filter(isVerilog), verilogSnapshot)[Symbol.iterator]();
  const other = advisors.other(located.filter((diagnostic) => !isVerilog(diagnostic)), otherSnapshot)[Symbol.iterator]();
  return located.map((diagnostic) => (isVerilog(diagnostic) ? verilog : other).next().value as AdvisedDiagnostic);
}

/**
 * Advice for the body of an ERROR frame — compiler output: Icarus's rules for
 * Verilog files, GHDL's for every other file, exactly as before Verilog had any.
 */
export function adviseDiagnostics(located: readonly LocatedDiagnostic[], snapshot: RunSnapshot): AdvisedDiagnostic[] {
  return byLanguage(located, snapshot, { verilog: adviseIcarusDiagnostics, other: adviseGhdlDiagnostics });
}

/**
 * Advice for LOG lines: measured Icarus compiler warnings and GHDL's failed
 * range checks. Ordinary simulation output and assertion text stay unchanged.
 */
export function adviseLogDiagnostics(located: readonly LocatedDiagnostic[], snapshot: RunSnapshot): AdvisedDiagnostic[] {
  const checks = checksOfRun.get(snapshot) ?? runChecksOf(snapshot);
  checksOfRun.set(snapshot, checks);
  return byLanguage(located, snapshot, { verilog: adviseIcarusLog, other: (own, files) => adviseGhdlRunChecks(own, files, checks) });
}

/**
 * Where to take the student after a failed compile: the first error as before
 * (muted follow-ons never lead), or the line Rules D and E name when it is close
 * enough that both stay in view (§ 4.10).
 */
export function revealTarget(advised: readonly AdvisedDiagnostic[]): RevealTarget | undefined {
  const target = firstRevealTarget(advised.filter((d) => !isMuted(d)));
  if (target === undefined) return undefined;
  const related = target.advice?.relatedLine;
  const bothInView = related !== undefined && Math.abs(target.line - related) <= REVEAL_RELATED_WITHIN_LINES;
  if (bothInView && target.advice?.insertionIndex === undefined) return { fileId: target.fileId, line: related };
  return diagnosticTarget(target);
}

/** A console link and automatic navigation use the same caret on the diagnostic line. */
export function diagnosticTarget(target: AdvisedDiagnostic): RevealTarget {
  const index = target.advice?.insertionIndex ?? target.advice?.span?.start;
  const line = target.advice?.insertionIndex !== undefined ? target.advice.relatedLine ?? target.line : target.line;
  return { fileId: target.fileId, line, ...(index !== undefined && { index }) };
}

/** A line to show, and on it the underlined word (0-based), which may be past the right edge of the editor. */
export interface RevealTarget extends Pick<LocatedDiagnostic, 'fileId' | 'line'> {
  readonly index?: number;
}
