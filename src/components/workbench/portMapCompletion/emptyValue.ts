// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The port or generic with nothing after its `=>`, where the compiler stops
 * (docs/impl_portmap_completion.md § 7). Pure.
 */

import { cellAtCaret } from '../symbols/caretPosition';
import { sourceText } from '../testbenchTemplate/sourceText';
import { startOfLine } from '../textLines';
import { instanceAt, type MapKind } from './instanceAt';

export interface EmptyValue {
  readonly kind: MapKind;
  /** As written in the map. */
  readonly formal: string;
  /** Where the value goes: a 1-based line and a 0-based index in it. */
  readonly line: number;
  readonly index: number;
}

/** GHDL points at the `,` or `)` after the missing value, which may be on a later line. */
export function emptyValueBefore(lines: readonly string[], stop: { readonly line: number; readonly index: number }): EmptyValue | undefined {
  const source = lines.join('\n');
  const stopAt = startOfLine(source, stop.line) + stop.index;
  const maps = instanceAt(sourceText('vhdl', source), stopAt)?.maps ?? [];
  const found = maps.flatMap(({ kind, list }) =>
    (list?.associations ?? []).flatMap(({ formal, value }) =>
      formal !== undefined && value?.isEmpty && value.region.to === stopAt ? [{ kind, formal, at: value.written.from }] : [],
    ),
  )[0];
  if (found === undefined) return undefined;
  const { line, offset } = cellAtCaret(source, found.at);
  return { kind: found.kind, formal: found.formal, line: line + 1, index: offset };
}
