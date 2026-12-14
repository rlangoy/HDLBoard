// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What a port or generic may be connected to, the likeliest first: whole names that fit,
 * then parts of longer vectors (`SW(0)`), then `'0'`, `'1'` and `open`
 * (docs/impl_portmap_completion.md § 6). Nothing is chosen for the student. Pure.
 */

import { ONE_BIT_FAMILIES } from '../typeFamilies';
import { sameName } from '../vhdlUnits';
import { fitsWhole, fittingParts } from './connectionType';
import type { ConnectionSource, SourceKind } from './connectionScope';
import { mayBeOpen, type Formal } from './formal';

export interface Connection {
  /** What is written as the value. */
  readonly text: string;
  /** A few words on what it is. */
  readonly detail: string;
}

const READABLE: readonly SourceKind[] = ['signal', 'in', 'inout', 'buffer', 'constant', 'generic'];
const DRIVABLE: readonly SourceKind[] = ['signal', 'out', 'inout', 'buffer'];
const BOTH_WAYS: readonly SourceKind[] = ['signal', 'inout', 'buffer'];
const FIXED: readonly SourceKind[] = ['constant', 'generic'];

/** An input reads, an output drives: an input of the design is never offered to an output. */
const ALLOWED_KINDS: Readonly<Record<Formal['kind'], readonly SourceKind[]>> = {
  in: READABLE,
  out: DRIVABLE,
  buffer: DRIVABLE,
  inout: BOTH_WAYS,
  linkage: BOTH_WAYS,
  generic: FIXED,
};

const KIND_WORDS: Readonly<Record<SourceKind, string>> = {
  signal: 'signal',
  constant: 'constant',
  generic: 'generic',
  in: 'input',
  out: 'output',
  inout: 'inout',
  buffer: 'buffer',
  linkage: 'linkage',
};

export function connectionsFor(formal: Formal, sources: readonly ConnectionSource[]): Connection[] {
  const allowed = sources.filter(({ kind }) => ALLOWED_KINDS[formal.kind].includes(kind));
  return [...wholeNames(formal, allowed), ...parts(formal, allowed), ...fixedLevels(formal), ...leftOpen(formal)];
}

/** One called as the port itself comes first. */
function wholeNames(formal: Formal, sources: readonly ConnectionSource[]): Connection[] {
  const fitting = sources.filter(({ type }) => fitsWhole(type, formal.type));
  const isNamesake = ({ name }: ConnectionSource) => sameName(name, formal.name);
  const ordered = [...fitting.filter(isNamesake), ...fitting.filter((source) => !isNamesake(source))];
  return ordered.map(({ name, kind, type }) => ({ text: name, detail: `${KIND_WORDS[kind]}, ${type.text}` }));
}

function parts(formal: Formal, sources: readonly ConnectionSource[]): Connection[] {
  const isOneBit = isOneBitType(formal);
  return sources.flatMap(({ name, kind, type }) =>
    fittingParts(type, formal.type).map((part) => ({
      text: `${name}${part}`,
      detail: `${isOneBit ? 'one bit' : 'some bits'} of ${KIND_WORDS[kind]} ${name}`,
    })),
  );
}

function isOneBitType({ type }: Formal): boolean {
  return type.family !== undefined && ONE_BIT_FAMILIES.has(type.family);
}

function fixedLevels(formal: Formal): Connection[] {
  if (formal.kind !== 'in' || !isOneBitType(formal)) return [];
  return ['0', '1'].map((level) => ({ text: `'${level}'`, detail: `always ${level}` }));
}

function leftOpen(formal: Formal): Connection[] {
  if (!mayBeOpen(formal)) return [];
  const detail = formal.defaultValue === undefined ? 'not connected' : `use the default: ${formal.defaultValue}`;
  return [{ text: 'open', detail }];
}
