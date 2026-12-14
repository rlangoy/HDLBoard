// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { EntityInterface, InterfaceDeclaration } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import { connectionType, type ConnectionType } from './connectionType';
import { modeOf, type SourceKind } from './connectionScope';
import type { MapKind } from './instanceAt';
import { formalNames } from './unconnected';

/** A port or generic of the instantiated unit, which a value is for. */
export interface Formal {
  /** As declared. */
  readonly name: string;
  readonly kind: 'generic' | Exclude<SourceKind, 'generic' | 'signal' | 'constant'>;
  readonly type: ConnectionType;
  /** Its default value as written, if it has one. */
  readonly defaultValue: string | undefined;
}

/** The unit's port or generic called `name`; `source` is the file that declares the unit. Pure. */
export function formalOf(unit: EntityInterface, source: string, wanted: { readonly kind: MapKind; readonly name: string }): Formal | undefined {
  const isWanted = (name: string) => sameName(name, wanted.name);
  const declarations: readonly InterfaceDeclaration[] = wanted.kind === 'generic' ? unit.generics : unit.ports;
  const declaration = declarations.find(({ names }) => names.some(isWanted));
  const name = declaration?.names.find(isWanted);
  if (declaration === undefined || name === undefined) return undefined;
  const type = connectionType(declaration.subtype, { source, offset: unit.start, generics: formalNames(unit, 'generic') });
  return { name, kind: wanted.kind === 'generic' ? 'generic' : modeOf(declaration), type, defaultValue: declaration.value };
}

/** Ports the unit may drive: unconnected, they drive nothing. */
const DRIVEN_KINDS: ReadonlySet<Formal['kind']> = new Set(['out', 'inout', 'buffer']);

/**
 * Whether VHDL lets the formal be left `open`: it has a default value, or it is an output
 * of a type that says how long it is.
 */
export function mayBeOpen({ kind, type, defaultValue }: Formal): boolean {
  const hasNoLength = type.isVector && !type.text.includes('(') && type.range === undefined;
  return defaultValue !== undefined || (DRIVEN_KINDS.has(kind) && !hasNoLength);
}
