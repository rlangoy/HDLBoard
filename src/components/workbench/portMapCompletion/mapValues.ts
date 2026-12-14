// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An instance's maps as a form to fill in (docs/impl_portmap_completion.md § 5). The values
 * are found in the text each time, so it works in a map written by hand too. Pure.
 */

import { caretAfterWritingIn, neighbourIn, type Direction, type ValueForm } from '../codeCompletion/valueForm';
import { sourceText, type Range, type SourceText } from '../testbenchTemplate/sourceText';
import { instanceAt, type AssociationValue, type Instance } from './instanceAt';

/** What Tab, or Shift+Tab, selects from `selection`; `undefined` when that is not in a value of a map. */
export function neighbourValue(source: string, selection: Range, direction: Direction): Range | undefined {
  const form = formAt(source, selection.from);
  return form && neighbourIn(form, selection, direction);
}

/** Where the caret goes once a map or a value is written: the first empty value after `at`, or after the instance. */
export function caretAfterWriting(source: string, at: number): number {
  const form = formAt(source, at);
  return form === undefined ? at : caretAfterWritingIn(form, at);
}

function formAt(source: string, at: number): ValueForm | undefined {
  const read = sourceText('vhdl', source);
  const instance = instanceAt(read, at);
  return instance && { read, values: valuesOf(instance), end: endOfStatement(read, instance) };
}

/** Every value of the instance written by name, in the order they are written. */
export function valuesOf(instance: Instance): AssociationValue[] {
  const associations = instance.maps.flatMap((map) => map.list?.associations ?? []);
  return associations.flatMap(({ value }) => (value === undefined ? [] : [value]));
}

/** After the instance's `;`; `undefined` while its last map is not closed. */
function endOfStatement({ code }: SourceText, instance: Instance): number | undefined {
  const lastMap = instance.maps[instance.maps.length - 1];
  if (lastMap.list?.close === undefined) return undefined;
  const semicolon = /^\s*;/.exec(code.slice(instance.end));
  return instance.end + (semicolon?.[0].length ?? 0);
}
