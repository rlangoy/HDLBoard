// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The associations to add on an empty line of a map begun by hand: those still missing,
 * after the ones written, which stay as they are (docs/impl_portmap_completion.md § 4). Pure.
 */

import type { CompletionOption, TextReplacement } from '../codeCompletion/completionOffer';
import { indentStep } from '../tabIndent';
import { indentOf, widest } from '../textLines';
import type { EntityInterface } from '../vhdlEntityInterface';
import type { AssociationList, MapKind } from './instanceAt';
import { lineEndOf, lineStartOf } from '../linePlace';
import { isEndedAfter, type MapPlace } from './mapPlace';
import { associationLines } from './portMapText';
import { formalNames, unconnectedFormals } from './unconnected';

/** More names than this would not fit in the popup. */
const MOST_NAMES_SHOWN = 5;

export function missingAssociations(at: MapPlace, unit: EntityInterface): Pick<CompletionOption, 'label' | 'edit'> | undefined {
  const { list, kind } = at.map;
  if (list === undefined || !isAtEmptyLastLine(at, list)) return undefined;
  const formals = formalNames(unit, kind);
  const missing = unconnectedFormals(formals, list.associations);
  if (missing === undefined || missing.length === 0) return undefined;
  const lines = associationLines(missing, { indent: associationIndent(at, list), width: widest(formals) });
  const isLastMap = kind === 'port' || unit.ports.length === 0;
  return { label: labelOf(kind, missing), edit: editFor(at, list, { lines, isLastMap }) };
}

interface Addition {
  readonly lines: string;
  /** The statement ends after this map. */
  readonly isLastMap: boolean;
}

/** The caret is alone on its line, after the last comma of the map. */
function isAtEmptyLastLine({ text, caret }: MapPlace, { associations }: AssociationList): boolean {
  const last = associations[associations.length - 1];
  const isOnlyGap = associations.filter(({ isBlank }) => isBlank).length === 1 && last.isBlank;
  const isInGap = last.range.from < caret && caret <= last.range.to;
  return isOnlyGap && isInGap && text.slice(lineStartOf(text, caret), caret).trim() === '';
}

/** In line with the first association, or a level deeper than the map when that is on the line of its `(`. */
function associationIndent({ text, map }: MapPlace, { open, associations }: AssociationList): string {
  const [first] = associations;
  const firstAt = first.range.to - text.slice(first.range.from, first.range.to).trimStart().length;
  const lineStart = lineStartOf(text, firstAt);
  if (lineStart > open) return indentOf(text.slice(lineStart, firstAt));
  const mapIndent = indentOf(text.slice(lineStartOf(text, map.start)));
  return mapIndent + indentStep(mapIndent);
}

/** The map's own `)` stays, on a line of its own; a map without one is closed, in front of a `;` already there. */
function editFor(at: MapPlace, { close }: AssociationList, { lines, isLastMap }: Addition): TextReplacement {
  const { text, caret, map } = at;
  const start = lineStartOf(text, caret);
  const restOfLine = text.slice(caret, lineEndOf(text, caret));
  const mapIndent = indentOf(text.slice(lineStartOf(text, map.start)));
  if (close === undefined) {
    const end = caret + restOfLine.length - restOfLine.trimStart().length;
    const semicolon = isLastMap && !isEndedAfter(at, end) ? ';' : '';
    return { start, end, text: `${lines}\n${mapIndent})${semicolon}` };
  }
  const isCloseOnLine = restOfLine.trim() !== '';
  return { start, end: caret, text: isCloseOnLine ? `${lines}\n${mapIndent}` : lines };
}

/** `The 2 ports left: Sum, Cout`. */
function labelOf(kind: MapKind, missing: readonly string[]): string {
  const count = missing.length === 1 ? `The ${kind} left` : `The ${missing.length} ${kind}s left`;
  const isLong = missing.length > MOST_NAMES_SHOWN;
  return `${count}: ${missing.slice(0, MOST_NAMES_SHOWN).join(', ')}${isLong ? ', …' : ''}`;
}
