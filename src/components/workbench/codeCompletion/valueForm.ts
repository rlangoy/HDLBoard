// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An instance's values as a form: Tab goes from one value to the next and Shift+Tab back
 * (docs/impl_portmap_completion.md § 5, docs/impl_verilog_instance_completion.md § 5). Each
 * language reads its own instance; how a student moves through the values is the same. Pure.
 */

import { lineEndOf, lineStartOf } from '../linePlace';
import { hasComment, type Range, type SourceText } from '../testbenchTemplate/sourceText';

export type Direction = 'next' | 'previous';

export interface FormValue {
  /** Where the value may be written. */
  readonly region: Range;
  /** What is written there, without the white space around it; empty, where to type it, when nothing is. */
  readonly written: Range;
  readonly isEmpty: boolean;
  /** False while its end cannot be told. */
  readonly isFinished: boolean;
}

export interface ValueForm {
  readonly read: SourceText;
  /** In the order they are written. */
  readonly values: readonly FormValue[];
  /** After the statement; `undefined` while it is not closed. */
  readonly end: number | undefined;
}

/** What Tab, or Shift+Tab, selects from `selection`; `undefined` when that is not in a value. */
export function neighbourIn(form: ValueForm, selection: Range, direction: Direction): Range | undefined {
  const { read, values } = form;
  const current = values.findIndex((value) => isIn(read.source, value, selection) && !isInComment(read, value, selection));
  if (current < 0) return undefined;
  const target = values[direction === 'previous' ? Math.max(current - 1, 0) : current + 1];
  const place = target === undefined ? placeAfter(form) : replaceablePlace(read, target);
  return place ?? endOfSelected(values[current], selection);
}

/** Where the caret goes once something is written at `at`: the first empty value after it, or after the statement. */
export function caretAfterWritingIn({ values, end }: ValueForm, at: number): number {
  const empty = values.find((value) => value.isEmpty && value.written.from > at);
  return empty?.written.from ?? end ?? at;
}

/** Whether `selection` is in the value, or on the rest of its line; not on the line of the `)` below it. */
export function isIn(source: string, { region, written }: Pick<FormValue, 'region' | 'written'>, selection: Range): boolean {
  const last = Math.min(region.to, lineEndOf(source, written.to));
  const isWholeValue = selection.from === written.from && selection.to === written.to;
  const isOnOneLine = !source.slice(selection.from, selection.to).includes('\n');
  return region.from <= selection.from && selection.to <= last && (isWholeValue || isOnOneLine);
}

function placeAfter({ end }: ValueForm): Range | undefined {
  return end === undefined ? undefined : { from: end, to: end };
}

/**
 * What is selected is typed over: that must be the value only, and no comment. One of
 * several lines may hold more than the value, when something in it is missing.
 */
function replaceablePlace(read: SourceText, { isFinished, written }: FormValue): Range | undefined {
  const isOnOneLine = !read.source.slice(written.from, written.to).includes('\n');
  return isFinished && isOnOneLine && !hasComment(read, written) ? written : undefined;
}

/** With nowhere to go, Tab leaves a selected value as it is: an ordinary Tab would replace it. */
function endOfSelected({ written }: FormValue, selection: Range): Range | undefined {
  const isSelected = written.from < written.to && selection.from === written.from && selection.to === written.to;
  return isSelected ? { from: written.to, to: written.to } : undefined;
}

/** The selection is in, or after, a comment on its line; one in front of the value does not count in the value. */
function isInComment(read: SourceText, { region, written }: FormValue, selection: Range): boolean {
  const start = selection.from < written.from ? region.from : written.from;
  const from = Math.max(start, lineStartOf(read.source, selection.to));
  return hasComment(read, { from, to: selection.to });
}
