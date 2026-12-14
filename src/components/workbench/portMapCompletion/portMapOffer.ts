// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup after `u1 : half_adder port map`: writes the maps of the instance with every
 * value empty, or in a map begun by hand, the associations still missing
 * (docs/impl_portmap_completion.md § 4). Pure.
 */

import type { CodePlace, CompletionOffer, CompletionOption } from '../codeCompletion/completionOffer';
import { candidateKey } from '../componentCompletion/componentCandidates';
import { agreedUnit, instantiatedUnits, type InstantiatedUnit } from './instantiatedUnit';
import { lineStartOf } from '../linePlace';
import { mapPlace, type MapPlace } from './mapPlace';
import { caretAfterWriting } from './mapValues';
import { missingAssociations } from './missingAssociations';
import { wholeMaps } from './wholeMaps';

/** What may follow the caret on its line: the end of the map and of the statement. */
const ONLY_THE_END = /^[ \t]*\)?[ \t]*;?[ \t]*(?:\n|$)/;

export function portMapOffer(place: CodePlace): CompletionOffer | undefined {
  if (!ONLY_THE_END.test(place.text.slice(place.caret))) return undefined;
  const at = mapPlace(place);
  const options = at === undefined ? [] : optionsAt(at);
  if (at === undefined || options.length === 0) return undefined;
  return {
    name: 'portMap',
    anchor: lineHasMap(at) ? at.map.start : place.caret,
    listLabel: 'Port map to write',
    announcement: `${options.map(({ label }) => label).join(', ')}. Enter writes it, Escape closes.`,
    options,
    acceptsOnTab: true,
    caretAfter: (text, edit) => caretAfterWriting(text, edit.start),
  };
}

/** The popup is under `port map` while the caret is on its line, else under the caret. */
function lineHasMap({ text, caret, map }: MapPlace): boolean {
  return map.start >= lineStartOf(text, caret);
}

function optionsAt(at: MapPlace): CompletionOption[] {
  const isBegun = at.map.list?.associations.some(({ isBlank }) => !isBlank) ?? false;
  if (!isBegun) return instantiatedUnits(at.instance.unit, at).flatMap((unit) => wholeMapsOption(at, unit));
  const unit = agreedUnit(at.instance.unit, at);
  const missing = unit && missingAssociations(at, unit.entity);
  return unit === undefined || missing === undefined ? [] : [{ key: 'missing', ...missing, detail: detailOf(unit) }];
}

function wholeMapsOption(at: MapPlace, unit: InstantiatedUnit): CompletionOption[] {
  const maps = wholeMaps(at, unit.entity);
  return maps === undefined ? [] : [{ key: candidateKey(unit), ...maps, detail: detailOf(unit) }];
}

function detailOf({ fileName, isUndeclared }: InstantiatedUnit): string {
  return isUndeclared ? `${fileName}: component not declared yet` : fileName;
}
