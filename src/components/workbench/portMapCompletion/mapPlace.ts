// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { CodePlace } from '../codeCompletion/completionOffer';
import { isInBlockComment, sourceText, type SourceText } from '../testbenchTemplate/sourceText';
import { instanceAt, type Instance, type InstanceMap } from './instanceAt';

/** The instance the caret is in, and the map it is at. */
export interface MapPlace extends CodePlace {
  readonly read: SourceText;
  readonly instance: Instance;
  readonly map: InstanceMap;
}

const END_OF_STATEMENT = /^\s*;/;

/** Whether the statement's `;` is the next code after `offset`, on a later line or after a comment too. */
export function isEndedAfter({ read }: MapPlace, offset: number): boolean {
  return END_OF_STATEMENT.test(read.code.slice(offset));
}

/** The map the caret is in or just after; `undefined` outside an instance, and in a comment. Pure. */
export function mapPlace(place: CodePlace): MapPlace | undefined {
  const read = sourceText('vhdl', place.text);
  const instance = isInBlockComment(read, place.caret) ? undefined : instanceAt(read, place.caret);
  const map = instance?.maps.filter(({ start }) => start < place.caret).pop();
  return instance && map && { ...place, read, instance, map };
}
