// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * `u1 : entity work.half_adder` as far as it is typed, alone in front of the caret on its
 * line (docs/impl_portmap_completion.md § 3). Pure.
 */

import { hasComment, type SourceText } from '../testbenchTemplate/sourceText';
import { enclosingArchitecture } from './enclosingArchitecture';
import type { Instance } from './instanceAt';
import { lineEndOf, lineStartOf } from '../linePlace';

export interface TypedEntityName {
  /** Where the label is. */
  readonly start: number;
  /** After the word `entity`. */
  readonly keywordEnd: number;
  /** What is typed of `work.half_adder`, without white space. */
  readonly typed: string;
}

const INSTANCE_OF_ENTITY = /^(?<indent>\s*)(?<head>\w+\s*:\s*entity)(?:\s+(?<typed>(?:\w+\s*\.\s*)?\w*))?$/i;
const WHOLE_NAME = /^(?<library>\w+)\.(?<name>\w+)$/;
const ONLY_THE_END = /^\s*;?\s*$/;
/** Its map, or the name of its architecture: `(rtl)`. */
const INSTANCE_GOES_ON = /^\s*(?:\(|(?:generic|port)\s+map\b)/i;

export function typedEntityName(read: SourceText, caret: number): TypedEntityName | undefined {
  const lineStart = lineStartOf(read.code, caret);
  const groups = INSTANCE_OF_ENTITY.exec(read.source.slice(lineStart, caret))?.groups;
  const isRestBlank = ONLY_THE_END.test(read.source.slice(caret, lineEndOf(read.source, caret)));
  const isInCode = isRestBlank && !hasComment(read, { from: lineStart, to: caret }) && enclosingArchitecture(read, caret) !== undefined;
  if (groups === undefined || !isInCode) return undefined;
  const start = lineStart + groups.indent.length;
  return { start, keywordEnd: start + groups.head.length, typed: (groups.typed ?? '').replace(/\s/g, '') };
}

/** The instance whose entity is typed in full in front of the caret, and which has no map yet. */
export function instanceWithoutMap(read: SourceText, caret: number): Instance | undefined {
  const typed = typedEntityName(read, caret);
  const groups = WHOLE_NAME.exec(typed?.typed ?? '')?.groups;
  if (typed === undefined || groups === undefined || INSTANCE_GOES_ON.test(read.code.slice(caret))) return undefined;
  return { unit: { kind: 'entity', library: groups.library, name: groups.name }, start: typed.start, maps: [], end: caret };
}
