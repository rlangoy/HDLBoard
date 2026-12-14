// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The instance around the caret, `u1 : half_adder port map (A => x, B => )`, finished or
 * still being typed: its unit, its maps, and where each association and value is. Writing a
 * map, Tab between its values and the list of connections all read it from here
 * (docs/impl_portmap_completion.md § 2). Pure.
 *
 * Structure is read from the source's `code`; whether a value is empty from its `text`,
 * because `code` blanks `'0'` and `"1010"` too.
 */

import { splitTopLevel, type Range, type SourceText } from '../testbenchTemplate/sourceText';
import { isReservedWord } from '../vhdlWords';

export type MapKind = 'generic' | 'port';

/** What is after `=>`. */
export interface AssociationValue {
  /** From just after the `=>` to the `,` or `)` that ends the value. */
  readonly region: Range;
  /** What is written there, without the white space around it; empty, where to type it, when nothing is. */
  readonly written: Range;
  readonly text: string;
  readonly isEmpty: boolean;
  /** False while its end cannot be told: a bracket or a string in it is open, `SW(` or `"10`, or the next association is on its line without a comma. */
  readonly isFinished: boolean;
  /** The next association is on a line below, without the comma in between. */
  readonly lacksComma: boolean;
}

/** One place between the commas of a map. */
export interface Association {
  readonly range: Range;
  /** All of it as written, without the white space around it. */
  readonly text: string;
  /** Nothing is typed here yet. */
  readonly isBlank: boolean;
  /** What is in front of `=>`, as written; `undefined` for an association by position. */
  readonly formal?: string;
  /** `undefined` for an association by position. */
  readonly value?: AssociationValue;
}

export interface InstanceMap {
  readonly kind: MapKind;
  /** Where its `generic` or `port` is. */
  readonly start: number;
  /** Where its `map` ends. */
  readonly keywordEnd: number;
  /** `undefined` while its `(` is not typed. */
  readonly list: AssociationList | undefined;
}

export interface AssociationList {
  readonly open: number;
  /** Where its own `)` is; `undefined` while it is missing. */
  readonly close: number | undefined;
  readonly associations: readonly Association[];
}

export interface InstantiatedName {
  readonly kind: 'entity' | 'component';
  /** The library in front of an entity's name, as written. */
  readonly library: string | undefined;
  readonly name: string;
}

export interface Instance {
  readonly unit: InstantiatedName;
  /** Where its label is. */
  readonly start: number;
  readonly maps: readonly InstanceMap[];
  /** After its last map; the `;` is not counted. */
  readonly end: number;
}

/** `u1 : half_adder`, `u1 : component half_adder`, `u1 : entity work.half_adder(rtl)`, in front of a map. */
const INSTANCE_HEAD =
  /\b\w+\s*:\s*(?:entity\s+(?<library>\w+)\s*\.\s*|component\s+)?(?<unit>\w+)(?:\s*\(\s*\w+\s*\))?\s*(?=\b(?:generic|port)\s+map\b)/gi;
const MAP_KEYWORDS = /^\s*(?<kind>generic|port)\s+map\b/i;
const OPENING_BRACKET = /^\s*\(/;
/** A map without its `)` ends before the next statement: its brackets are not this map's. */
const NEXT_STATEMENT = /\n[ \t]*(?:\w+\s*:(?!=)|\w+(?:\s*\([^)\n]*\))?\s*<=|(?:end|begin|process|with|assert)\b)/i;
/** No association holds a `;`, or the start of another map: a list without its `)` ends there. */
const END_OF_MAP = /;|\b(?:generic|port)\s+map\b/i;
/** The start of another association, or of another instance. */
const NEXT_START = /=>|:/;
const EMPTY_FIRST_ITEM = /\(\s*[,)]/g;
/** Every kind that hides a `,` from `splitTopLevel`: `SW[0` is a mistake, but easily typed. */
const BRACKET_PAIRS = ['()', '[]', '{}'];
/** The name in front of a `=>`, the first on its line. */
const NAME_ON_NEW_LINE = /\n[ \t]*\w+(?:[ \t]*\([^()\n]*\))?\s*$/;
const ARROW_LENGTH = '=>'.length;
const SIMPLE_NAME = /^[A-Za-z]\w*$/;

/** The instance whose maps `caret` is in or just after; `undefined` elsewhere. */
export function instanceAt(read: SourceText, caret: number): Instance | undefined {
  const head = headBefore(read.code, caret);
  if (head === undefined || isReservedWord(head.unit.name)) return undefined;
  const maps = mapsFrom(read, head.end);
  const end = endOf(maps);
  const isInside = end !== undefined && read.code.slice(end, caret).trim() === '';
  return isInside ? { unit: head.unit, start: head.start, maps, end } : undefined;
}

/** The last `u1 : half_adder` in front of `caret` in its statement, and where it is. */
function headBefore(code: string, caret: number): (Pick<Instance, 'unit' | 'start'> & { readonly end: number }) | undefined {
  const statementStart = code.lastIndexOf(';', caret - 1) + 1;
  const heads = [...code.slice(statementStart).matchAll(INSTANCE_HEAD)];
  const head = heads.filter(({ index }) => statementStart + index < caret).pop();
  if (head?.groups === undefined) return undefined;
  const start = statementStart + head.index;
  const { library, unit: name } = head.groups;
  const unit = { kind: library === undefined ? 'component' : 'entity', library, name } as const;
  return { unit, start, end: start + head[0].length };
}

/** The generic map and the port map that follow each other from `at`. */
function mapsFrom(read: SourceText, at: number): InstanceMap[] {
  const keywords = MAP_KEYWORDS.exec(read.code.slice(at));
  if (keywords === null) return [];
  const keywordEnd = at + keywords[0].length;
  const kind = keywords.groups?.kind.toLowerCase() === 'generic' ? 'generic' : 'port';
  const bracket = OPENING_BRACKET.exec(read.code.slice(keywordEnd));
  const list = bracket === null ? undefined : listAt(read, keywordEnd + bracket[0].length - 1);
  const start = keywordEnd - keywords[0].trimStart().length;
  const map = { kind, start, keywordEnd, list } as const;
  return list === undefined ? [map] : [map, ...mapsFrom(read, endOfList(list))];
}

function endOf(maps: readonly InstanceMap[]): number | undefined {
  const last = maps[maps.length - 1];
  return last?.list === undefined ? last?.keywordEnd : endOfList(last.list);
}

function endOfList({ open, close, associations }: AssociationList): number {
  return close === undefined ? (associations[associations.length - 1]?.range.to ?? open + 1) : close + 1;
}

function listAt(read: SourceText, open: number): AssociationList {
  const close = closingBracket(read.code, open);
  const inside = { from: open + 1, to: close ?? unfinishedEnd(read.code, open) };
  const places = splitTopLevel(read.code, inside, ',').flatMap((place) => associationPlaces(read.code, place));
  const hasEnd = (index: number) => close !== undefined || index < places.length - 1;
  return { open, close, associations: places.map((place, index) => associationAt(read, place, hasEnd(index))) };
}

interface AssociationPlace extends Range {
  readonly lacksComma: boolean;
}

/** The associations between two commas: more than one when those on the lines below lack theirs. */
function associationPlaces(code: string, { from, to }: Range): AssociationPlace[] {
  const arrow = topLevelArrow(code, { from, to });
  const valueStart = arrow === undefined ? to : arrow + ARROW_LENGTH;
  const nextArrow = topLevelArrow(code, { from: valueStart, to });
  const nextName = nextArrow === undefined ? null : NAME_ON_NEW_LINE.exec(code.slice(valueStart, nextArrow));
  if (nextName === null) return [{ from, to, lacksComma: false }];
  const end = valueStart + nextName.index;
  return [{ from, to: end, lacksComma: true }, ...associationPlaces(code, { from: end, to })];
}

/** Where the map of the `(` at `open` has ended, with its `)` or not. */
function endOfMap(code: string, open: number): number {
  const end = END_OF_MAP.exec(code.slice(open));
  return end === null ? code.length : open + end.index;
}

/** The `)` of the `(` at `open`; `undefined` when the map ends without it. */
function closingBracket(code: string, open: number): number | undefined {
  const end = endOfMap(code, open);
  let depth = 0;
  for (let at = open; at < end; at++) {
    if (code[at] === '(') depth++;
    else if (code[at] === ')' && --depth === 0) return at;
  }
  return undefined;
}

/** Where a list without its `)` stops: where its map ends, or the next statement starts. */
function unfinishedEnd(code: string, open: number): number {
  const rest = code.slice(open, endOfMap(code, open));
  const next = NEXT_STATEMENT.exec(rest);
  return open + (next?.index ?? rest.length);
}

function associationAt(read: SourceText, { lacksComma, ...range }: AssociationPlace, hasEnd: boolean): Association {
  const arrow = topLevelArrow(read.code, range);
  const text = read.text.slice(range.from, range.to).trim();
  if (arrow === undefined) return { range, text, isBlank: text === '' };
  const formal = read.code.slice(range.from, arrow).trim();
  const region = { from: arrow + ARROW_LENGTH, to: range.to };
  const isFinished = isBalanced(read, region) && !holdsAssociation(read.code, region, hasEnd);
  return { range, text, isBlank: false, formal, value: { ...valueAt(read, region), isFinished, lacksComma } };
}

/** Where the first `=>` outside any brackets is; a comparison's `=` is none. */
function topLevelArrow(code: string, range: Range): number | undefined {
  return splitTopLevel(code, range, '=').find(({ to }) => to < range.to && code[to + 1] === '>')?.to;
}

function valueAt(read: SourceText, region: Range): Omit<AssociationValue, 'isFinished' | 'lacksComma'> {
  const raw = read.text.slice(region.from, region.to);
  const isEmpty = raw.trim() === '';
  const from = region.from + (isEmpty ? emptyValueIndent(read.source.slice(region.from)) : raw.length - raw.trimStart().length);
  const written = { from, to: isEmpty ? from : region.from + raw.trimEnd().length };
  return { region, written, text: raw.trim(), isEmpty };
}

/**
 * Whether what comes next is, or may be, taken for a part of the value: after a missing
 * comma, or after an open `SW(0` that has the map's own `)`. Only with a `,` or `)` after
 * the value (`hasEnd`) is `(others => '0')` sure to be one.
 */
function holdsAssociation(code: string, region: Range, hasEnd: boolean): boolean {
  return topLevelArrow(code, region) !== undefined || (!hasEnd && NEXT_START.test(code.slice(region.from, region.to)));
}

/** An empty value is typed after the one space that follows the arrow, and in front of a comment. */
function emptyValueIndent(afterArrow: string): number {
  return afterArrow.startsWith(' ') ? 1 : 0;
}

/** In `SW(, b => c)` the `)` is the map's, not that of the `SW(` still being typed. */
function isBalanced(read: SourceText, { from, to }: Range): boolean {
  const code = read.code.slice(from, to);
  const text = read.text.slice(from, to);
  const hasEmptyItem = [...code.matchAll(EMPTY_FIRST_ITEM)].some(({ 0: item, index }) => text.startsWith(item, index));
  const count = (part: string, mark: string) => part.split(mark).length - 1;
  const areClosed = BRACKET_PAIRS.every(([opening, closing]) => count(code, opening) === count(code, closing));
  return !hasEmptyItem && areClosed && count(text, '"') % 2 === 0;
}

/** Whether the association names one whole port or generic: not `q(0) => x`, a part of one. */
export function namesWholeFormal(formal: string): boolean {
  return SIMPLE_NAME.test(formal);
}
