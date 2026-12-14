// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An instance's maps as a form: Tab goes from one value to the next and Shift+Tab back
 * (docs/impl_portmap_completion.md § 5). The values are found in the text each time, so it
 * works in a map written by hand too. Pure.
 */

import { hasComment, sourceText, type Range, type SourceText } from '../testbenchTemplate/sourceText';
import { instanceAt, type AssociationValue, type Instance } from './instanceAt';
import { lineEndOf, lineStartOf } from './linePlace';

export type Direction = 'next' | 'previous';

/** What Tab, or Shift+Tab, selects from `selection`; `undefined` when that is not in a value of a map. */
export function neighbourValue(source: string, selection: Range, direction: Direction): Range | undefined {
  const read = sourceText('vhdl', source);
  const instance = instanceAt(read, selection.from);
  const values = instance === undefined ? [] : valuesOf(instance);
  const current = values.findIndex((value) => isIn(source, value, selection) && !isInComment(read, value, selection));
  if (instance === undefined || current < 0) return undefined;
  const target = values[direction === 'previous' ? Math.max(current - 1, 0) : current + 1];
  const place = target === undefined ? afterInstance(read, instance) : replaceablePlace(read, target);
  return place ?? endOfSelected(values[current], selection);
}

/**
 * What is selected is typed over: that must be the value only, and no comment. One of
 * several lines may hold more than the value, when something in it is missing.
 */
function replaceablePlace(read: SourceText, { isFinished, written }: AssociationValue): Range | undefined {
  const isOnOneLine = !read.source.slice(written.from, written.to).includes('\n');
  return isFinished && isOnOneLine && !hasComment(read, written) ? written : undefined;
}

/** With nowhere to go, Tab leaves a selected value as it is: an ordinary Tab would replace it. */
function endOfSelected({ written }: AssociationValue, selection: Range): Range | undefined {
  const isSelected = written.from < written.to && selection.from === written.from && selection.to === written.to;
  return isSelected ? { from: written.to, to: written.to } : undefined;
}

/** The selection is in, or after, a comment on its line; one in front of the value does not count in the value. */
function isInComment(read: SourceText, { region, written }: AssociationValue, selection: Range): boolean {
  const start = selection.from < written.from ? region.from : written.from;
  const from = Math.max(start, lineStartOf(read.source, selection.to));
  return hasComment(read, { from, to: selection.to });
}

/** Where the caret goes once a map or a value is written: the first empty value after `at`, or after the instance. */
export function caretAfterWriting(source: string, at: number): number {
  const read = sourceText('vhdl', source);
  const instance = instanceAt(read, at);
  if (instance === undefined) return at;
  const empty = valuesOf(instance).find((value) => value.isEmpty && value.written.from > at);
  return empty?.written.from ?? afterInstance(read, instance)?.from ?? at;
}

/** Every value of the instance written by name, in the order they are written. */
export function valuesOf(instance: Instance): AssociationValue[] {
  const associations = instance.maps.flatMap((map) => map.list?.associations ?? []);
  return associations.flatMap(({ value }) => (value === undefined ? [] : [value]));
}

/** Whether `selection` is in the value, or on the rest of its line; not on the line of the `)` below it. */
export function isIn(source: string, { region, written }: AssociationValue, selection: Range): boolean {
  const last = Math.min(region.to, lineEndOf(source, written.to));
  const isWholeValue = selection.from === written.from && selection.to === written.to;
  const isOnOneLine = !source.slice(selection.from, selection.to).includes('\n');
  return region.from <= selection.from && selection.to <= last && (isWholeValue || isOnOneLine);
}

/** After the instance's `;`; `undefined` while its last map is not closed. */
function afterInstance({ code }: SourceText, instance: Instance): Range | undefined {
  const lastMap = instance.maps[instance.maps.length - 1];
  if (lastMap.list?.close === undefined) return undefined;
  const semicolon = /^\s*;/.exec(code.slice(instance.end));
  const at = instance.end + (semicolon?.[0].length ?? 0);
  return { from: at, to: at };
}
