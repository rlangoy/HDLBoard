// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The maps to write where `port map` or `generic map` is typed and nothing is associated
 * yet: the generic map first when the instance has none (docs/impl_portmap_completion.md
 * § 4). Pure.
 */

import type { CompletionOption } from '../codeCompletion/completionOffer';
import { indentStep } from '../tabIndent';
import { hasComment } from '../testbenchTemplate/sourceText';
import { indentOf } from '../textLines';
import type { EntityInterface } from '../vhdlEntityInterface';
import type { AssociationList, MapKind } from './instanceAt';
import { lineStartOf } from '../linePlace';
import { isEndedAfter, type MapPlace } from './mapPlace';
import { mapText } from './portMapText';
import { formalNames } from './unconnected';

const PORT_MAP_FOLLOWS = /^\s*port\s+map\b/i;

export function wholeMaps(at: MapPlace, unit: EntityInterface): Pick<CompletionOption, 'label' | 'edit'> | undefined {
  const typedEnd = typedMapEnd(at);
  if (typedEnd === undefined || formalNames(unit, at.map.kind).length === 0) return undefined;
  const isPortMapNext = at.map.kind === 'generic' && PORT_MAP_FOLLOWS.test(at.read.code.slice(typedEnd));
  const kinds = kindsToWrite(at, unit, isPortMapNext);
  const { start, lead, indent } = whereToWrite(at);
  const maps = kinds.map((kind) => mapText(kind, formalNames(unit, kind), indent)).join(`\n${indent}`);
  const semicolon = isPortMapNext || isEndedAfter(at, typedEnd) ? '' : ';';
  const label = `${kinds.map((kind) => `${kind} map`).join(' and ')} of ${unit.name}`;
  return {
    label: label.charAt(0).toUpperCase() + label.slice(1),
    edit: { start, end: typedEnd, text: `${lead}${maps}${semicolon}` },
  };
}

/**
 * The end of `port map`, `port map (` or `port map ( )` as typed, with the caret in it;
 * `undefined` when the caret is past it, or anything is inside, a comment too.
 */
function typedMapEnd({ text, caret, read, map }: MapPlace): number | undefined {
  const isJustAfter = text.slice(map.keywordEnd, caret).trim() === '';
  const endWithoutList = isJustAfter ? caret : undefined;
  const end = map.list === undefined ? endWithoutList : emptyListEnd(map.list, caret);
  return end === undefined || hasComment(read, { from: map.start, to: end }) ? undefined : end;
}

/** After the `)` of a list with the caret in it and nothing else; at the caret while it has no `)`. */
function emptyListEnd({ open, close, associations }: AssociationList, caret: number): number | undefined {
  const isInside = open < caret && caret <= (close ?? caret);
  if (!isInside || associations.some(({ isBlank }) => !isBlank)) return undefined;
  return close === undefined ? caret : close + 1;
}

/** The typed map, with the other one when the unit has such formals and the instance no map for them. */
function kindsToWrite({ instance, map }: MapPlace, unit: EntityInterface, isPortMapNext: boolean): MapKind[] {
  const hasGenericMap = map.kind === 'port' && instance.maps.some(({ kind }) => kind === 'generic');
  const isWritten: Readonly<Record<MapKind, boolean>> = {
    generic: !hasGenericMap && unit.generics.length > 0,
    port: !isPortMapNext && unit.ports.length > 0,
  };
  return (['generic', 'port'] as const).filter((kind) => isWritten[kind]);
}

/** On the line of the typed map when it starts one, else on a new line, a level deeper than the label. */
function whereToWrite({ text, instance, map }: MapPlace) {
  const lineStart = lineStartOf(text, map.start);
  const before = text.slice(lineStart, map.start);
  if (before.trim() === '') return { start: map.start, lead: '', indent: before };
  const lineIndent = indentOf(before);
  const indent = instance.start >= lineStart ? lineIndent + indentStep(lineIndent) : lineIndent;
  return { start: lineStart + before.trimEnd().length, lead: `\n${indent}`, indent };
}
