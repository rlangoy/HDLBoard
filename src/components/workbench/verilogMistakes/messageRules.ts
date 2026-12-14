// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Icarus messages that do say what is wrong, but in the compiler's words. Each was
 * printed by Icarus 13.0 for a beginner's mistake; the source adds what the message
 * leaves out, such as the range a signal was declared with. Pure.
 */

import type { Advice } from '../diagnosticAdvice';
import { escapeForRegExp } from '../regExpText';
import { isConnectionWithoutDot } from './instanceRules';
import { blockText, instanceText, nameText, portListText } from './mistakeText';
import { codeAt, moduleStart, type MistakePlace, type SourceView } from './sourceView';

type Groups = Readonly<Record<string, string>>;

interface MessageRule {
  readonly pattern: RegExp;
  /** No headline: the message stays as Icarus wrote it. */
  readonly headline: (groups: Groups, place: MistakePlace) => string | undefined;
  /** The word to underline, when it is not the one the message names. */
  readonly word?: (place: MistakePlace) => string | undefined;
}

/** `[9:0]` in `output reg [9:0] LEDR`: the range `name` is declared with, above `line` in its module. */
function declaredRange({ view, line }: MistakePlace, name: string): string | undefined {
  const declaration = new RegExp(String.raw`\b(?:input|output|inout|wire|reg|logic)\b[^;()\[]*(?<range>\[[^\]]+\])[^;()\[]*\b${name}\b`);
  const module = view.code.slice(moduleStart(view, line) - 1, line).join('\n');
  return declaration.exec(module)?.groups?.range;
}

const DECLARING_WORD = String.raw`\b(?:wire|reg|integer|logic|parameter|localparam|genvar)\b`;

/** The line below `line`, in the same module, that declares `name`. */
function declarationBelow({ view, line }: MistakePlace, name: string): number | undefined {
  const declaration = new RegExp(String.raw`${DECLARING_WORD}[^;=]*\b${name}\b`);
  const below = view.code.slice(line).findIndex((text) => declaration.test(text) || /\bendmodule\b/.test(text));
  const found = line + below + 1;
  return below >= 0 && declaration.test(codeAt(view, found)) ? found : undefined;
}

const isMacro = (view: SourceView, name: string): boolean =>
  view.code.some((text) => new RegExp(String.raw`^\s*\x60define\s+${name}\b`).test(text));

/** `module demo (SW, LEDR);`: the port list names `name` but gives no port a direction. */
function isPortWithoutDirection({ view, line }: MistakePlace, name: string): boolean {
  const module = view.code.slice(moduleStart(view, line) - 1, line).join('\n');
  const ports = /\bmodule\s+\w+\s*\((?<ports>[^;]*)\)\s*;/.exec(module)?.groups?.ports;
  return ports !== undefined && !/\b(?:input|output|inout)\b/.test(module) && ports.split(/[\s,]+/).includes(name);
}

function undeclared({ name }: Groups, place: MistakePlace): string {
  if (isMacro(place.view, name)) return nameText.macro(name);
  if (isPortWithoutDirection(place, name)) return portListText.noDirection(name);
  const later = declarationBelow(place, name);
  return later === undefined ? nameText.undeclared(name) : nameText.declaredLater(name, later);
}

const EDGES: ReadonlyMap<string, string> = new Map([['rising_edge', 'posedge'], ['falling_edge', 'negedge']]);

function unknownFunction({ name }: Groups, place: MistakePlace): string {
  const edge = EDGES.get(name.toLowerCase());
  if (edge !== undefined) return nameText.edgeFunction(`${name}(...)`, edge);
  return isConnectionWithoutDot(place, name) ? instanceText.missingDot(name) : nameText.noFunction(name);
}

const BUILT_IN_TASKS: ReadonlySet<string> = new Set(['display', 'write', 'monitor', 'strobe', 'finish', 'stop', 'dumpfile', 'dumpvars', 'readmemh', 'readmemb']);

/** The names other languages print with. */
const PRINT_WORDS: ReadonlySet<string> = new Set(['print', 'printf', 'puts', 'echo']);

function unknownTask({ name }: Groups): string {
  if (PRINT_WORDS.has(name)) return nameText.systemTask('display');
  return BUILT_IN_TASKS.has(name) ? nameText.systemTask(name) : nameText.noTask(name);
}

const moduleStatement = ({ view, line }: Pick<MistakePlace, 'view' | 'line'>): string | undefined =>
  /^\s*(?:else\s+)?(?<word>if|case)\s*\(/.exec(codeAt(view, line))?.groups?.word;

/** A signal where Icarus wants a constant: an `if` straight in the module is a generate, and a range must be fixed. */
function constantExpected({ name }: Groups, { view, line }: MistakePlace): string {
  const statement = moduleStatement({ view, line });
  if (statement !== undefined) return blockText.outsideAlways(statement);
  const text = codeAt(view, line);
  return /\[[^\]]*:[^\]]*\]/.test(text) ? nameText.constantSelect() : nameText.constantNeeded(name);
}

const noSuchBit = ({ select, name }: Groups, place: MistakePlace): string => nameText.noSuchBit(select, name, declaredRange(place, name));

/** `half u1 (x, , s)`: a `.b(...)` there would be a mistake too. */
const BY_POSITION = /^\w+\s*\w*\s*\(\s*[^.\s)]/;
/** `#(.W($clog2(N)))`. */
const PARAMETERS = /#\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/;

const isByPosition = (instance: string): boolean => BY_POSITION.test(instance.replace(PARAMETERS, ''));

/** Icarus reports the line of the instance's name: `#( … )` may be above it, and `.en()` below. */
function instancesAcross({ view, line }: MistakePlace, module: string): string[] {
  const from = view.code.slice(0, line - 1).join('\n').length;
  const to = from + codeAt(view, line).length + 1;
  const statements = view.code.join('\n').matchAll(new RegExp(String.raw`(?<![\w$])${escapeForRegExp(module)}(?![\w$])[^;]*`, 'g'));
  return [...statements].filter(({ index, 0: text }) => index <= to && index + text.length > from).map(([text]) => text);
}

/** Other statements may be on the line: of the instances there, the one that can be meant counts. */
function unconnectedInput({ port, module, number }: Groups, place: MistakePlace): string {
  const onTheLine = instancesAcross(place, module);
  const connection = String.raw`\.\s*${escapeForRegExp(port)}\s*\(`;
  if (onTheLine.some((instance) => new RegExp(String.raw`${connection}\s*\)`).test(instance))) return instanceText.emptyInput(port, module);
  const isLeftOut = onTheLine.some((instance) => !isByPosition(instance) && !new RegExp(connection).test(instance));
  return isLeftOut || !onTheLine.some(isByPosition) ? instanceText.unconnectedInput(port, module) : instanceText.emptyPosition(port, module, number);
}

const NAME = String.raw`(?<name>[A-Za-z_][\w$]*)`;

const RULES: readonly MessageRule[] = [
  { pattern: new RegExp(String.raw`^Unable to bind wire/reg/memory \x60${NAME}(?:\[.*\])?' in `), headline: undeclared },
  { pattern: new RegExp(String.raw`^Could not find variable \x60\x60${NAME}'' in `), headline: undeclared },
  { pattern: new RegExp(String.raw`^register \x60\x60${NAME}'' unknown in `), headline: ({ name }) => nameText.loopVariable(name) },
  { pattern: new RegExp(String.raw`^(?:Index|bit select) (?<select>${NAME}\[-?\d+\]) is out of range\.$`), headline: noSuchBit },
  { pattern: new RegExp(String.raw`^No function named \x60${NAME}' found in this context`), headline: unknownFunction },
  { pattern: new RegExp(String.raw`^Enable of unknown task \x60\x60${NAME}''\.$`), headline: unknownTask },
  { pattern: /^Elaboration task '(?<name>\$\w+)' requires SystemVerilog\.$/, headline: ({ name }) => nameText.taskOutside(name) },
  { pattern: /^Missing closing quote for string\.$/, headline: () => nameText.closingQuote() },
  { pattern: /^Variable declaration in unnamed block requires SystemVerilog\.$/, headline: () => nameText.declarationInBlock() },
  { pattern: /^always process does not have any delay\.$/, headline: () => nameText.alwaysNeverWaits() },
  { pattern: /^Module definition \S+ cannot nest into module \S+\.$/, headline: (_, { line }) => nameText.nestedModule(line) },
  { pattern: /^Instantiation of module (?<module>\S+) requires an instance name\.$/, headline: ({ module }) => instanceText.needsName(module) },
  {
    pattern: /^Instantiating module (?<module>\S+) with dangling input port (?<number>\d+) \((?<port>[^)]+)\) floating\.$/,
    headline: unconnectedInput,
  },
  { pattern: new RegExp(String.raw`^Array ${NAME} needs (?:an array index|\d+ indices)`), headline: ({ name }) => nameText.array(name) },
  { pattern: /^Ports cannot be unpacked arrays\./, headline: () => portListText.rangeAfterName() },
  { pattern: new RegExp(String.raw`^Port ${NAME} \(\d+\) of module \S+ (?:is not declared within module|has no direction declaration)\.$`), headline: ({ name }) => portListText.noDirection(name) },
  { pattern: new RegExp(String.raw`^A reference to a net or variable \(\x60${NAME}(?:\[.*\])?'\) is not allowed in a constant expression\.$`), headline: constantExpected, word: moduleStatement },
  { pattern: /^macro [bodh][\da-f_xz]+ undefined /i, headline: () => nameText.backtickInNumber() },
];

/** Underlines the named word, when it is on the line. */
function spanOfName(place: MistakePlace, name: string | undefined): Advice {
  const token = place.view.tokens.find(({ line, text }) => line === place.line - 1 && text === name);
  return token === undefined ? {} : { span: { start: token.start, end: token.end } };
}

export function messageAdvice(place: MistakePlace): Advice | undefined {
  for (const { pattern, headline, word } of RULES) {
    const match = pattern.exec(place.message);
    if (match === null) continue;
    const groups = match.groups ?? {};
    const text = headline(groups, place);
    return text === undefined ? undefined : { headline: text, ...spanOfName(place, word?.(place) ?? groups.name ?? groups.module) };
  }
  return undefined;
}

/**
 * What Icarus adds after the message that explains a line: the expression around an
 * undeclared name also fails, say. Alone on a line, such a message is all there is.
 */
const CONSEQUENCES: readonly RegExp[] = [
  /^Unable to elaborate (?:r-value|condition expression)/, /^Failed to evaluate event expression /, /^Cannot evaluate genvar (?:conditional|case) expression/,
  /^Part select expressions must be constant/, /^Output port expression must support a continuous assignment/, /^Inout port expression must support continuous assignment/,
  /^Failed to elaborate input port /, /^Failed to elaborate primitive output expression /, /^expression not valid in assign l-value/, /^no wire\/reg \S+ in module /, /^signal \S+ in module \S+ is not a port\.$/,
  /^Using SystemVerilog 'N bit vector\./,
];

export const isConsequence = (message: string): boolean => CONSEQUENCES.some((pattern) => pattern.test(message));
