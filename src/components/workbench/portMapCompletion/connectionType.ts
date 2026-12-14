// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The type of a port, generic, signal or constant, as far as it tells what can be
 * connected to what (docs/impl_portmap_completion.md § 6). Pure.
 */

import { cellAtCaret } from '../symbols/caretPosition';
import { sourceText } from '../testbenchTemplate/sourceText';
import { cachedByText } from '../textCache';
import { elementOf, standardFamily, type Family } from '../typeFamilies';
import { boundsOf, lengthOf, VhdlDeclarations, type DeclaredRange, type ObjectType } from '../vhdlDeclarations';

export interface ConnectionType {
  /** As written. */
  readonly text: string;
  /** Of a standard type or a subtype of one; `undefined` for a type of the student's own. */
  readonly family: Family | undefined;
  /** What it is a subtype of, else its own name; lower case. */
  readonly name: string;
  readonly isVector: boolean;
  /** Of a vector, when it is known whatever the generics are. */
  readonly range: DeclaredRange | undefined;
}

/** Where a type is written, and what may change it. */
export interface TypePlace {
  /** The whole file. */
  readonly source: string;
  readonly offset: number;
  /** The generics it may depend on: an instance sets them, so their defaults tell nothing. */
  readonly generics: readonly string[];
}

/** A declaration in a comment is none. */
export const declarationsIn = cachedByText((source) => new VhdlDeclarations(sourceText('vhdl', source).text.split('\n')));

export function connectionType(text: string, { source, offset, generics }: TypePlace): ConnectionType {
  const type = declarationsIn(source).typeOf(text, cellAtCaret(source, offset).line + 1);
  const range = type?.kind === 'vector' && !mentionsAny(text, generics) ? type.range : undefined;
  return { text, family: standardFamily(type), name: baseName(type, text), isVector: type?.kind === 'vector', range };
}

function baseName(type: ObjectType | undefined, text: string): string {
  if (type === undefined) return text.toLowerCase();
  const isSubtype = type.kind === 'vector' || type.kind === 'number';
  return ((isSubtype ? type.base : undefined) ?? type.name).toLowerCase();
}

function mentionsAny(text: string, names: readonly string[]): boolean {
  const words: readonly string[] = text.toLowerCase().match(/\w+/g) ?? [];
  return names.some((name) => words.includes(name.toLowerCase()));
}

/** Whether a whole value of type `actual` can be connected to `formal`; a length that is not known may fit. */
export function fitsWhole(actual: ConnectionType, formal: ConnectionType): boolean {
  return isSameKind(actual, formal) && isSameLength(lengthOf(actual.range), lengthOf(formal.range));
}

function isSameKind(a: ConnectionType, b: ConnectionType): boolean {
  return a.family === undefined || b.family === undefined ? a.family === b.family && a.name === b.name : a.family === b.family;
}

function isSameLength(a: number | undefined, b: number | undefined): boolean {
  return a === undefined || b === undefined || a === b;
}

/** More parts of one vector would make the list too long to choose from. */
const MOST_PARTS = 64;

/**
 * The parts of a vector that fit `formal`: each bit, `(0)`, for a one-bit port, and for a
 * shorter vector each group of its length, `(3 downto 0)`, `(7 downto 4)`; from the lowest
 * index, in the vector's own direction. None when a length is not known.
 */
export function fittingParts(vector: ConnectionType, formal: ConnectionType): string[] {
  const bounds = boundsOf(vector.range);
  const total = lengthOf(vector.range);
  if (vector.range === undefined || bounds === undefined || !total) return [];
  const { direction } = vector.range;
  if (isElementOf(vector, formal)) return partStarts(bounds.low, total, 1).map((index) => `(${index})`);
  const length = isSameKind(vector, formal) ? lengthOf(formal.range) : undefined;
  if (!length || length >= total) return [];
  return partStarts(bounds.low, total, length).map((low) => `(${sliceText(low, low + length - 1, direction)})`);
}

/** A std_logic is an element of a std_logic_vector, a bit of a bit_vector. */
function isElementOf(vector: ConnectionType, { family }: ConnectionType): boolean {
  return vector.family !== undefined && family !== undefined && elementOf(vector.family) === family;
}

/** The lowest index of each part of `length` that is all in a vector of `total` from `lowest`. */
function partStarts(lowest: number, total: number, length: number): number[] {
  const count = Math.min(Math.floor(total / length), MOST_PARTS);
  return Array.from({ length: count }, (_, part) => lowest + part * length);
}

function sliceText(low: number, high: number, direction: DeclaredRange['direction']): string {
  return direction === 'downto' ? `${high} downto ${low}` : `${low} to ${high}`;
}
