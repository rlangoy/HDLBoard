// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { EntityInterface } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import { namesWholeFormal, type Association, type MapKind } from './instanceAt';

/** The names of a unit's generics or ports, in the order they are declared. */
export function formalNames(unit: EntityInterface, kind: MapKind): string[] {
  const declarations = kind === 'generic' ? unit.generics : unit.ports;
  return declarations.flatMap(({ names }) => names);
}

/**
 * The formals no association is for, in the order they are declared. Associations by
 * position are for the first ones. `undefined` when that cannot be told, so that nothing
 * is added to a map with a mistake in it: a value without its comma or `)`, an association
 * for a part (`q(0) => x`), an unknown name, one given twice, or one by position after one by name. Pure.
 */
export function unconnectedFormals(formals: readonly string[], associations: readonly Association[]): string[] | undefined {
  const written = associations.filter(({ isBlank }) => !isBlank);
  const named = written.flatMap(({ formal }) => (formal === undefined ? [] : [formal]));
  const positional = written.length - named.length;
  const isPositionalFirst = written.slice(0, positional).every(({ formal }) => formal === undefined);
  const left = formals.slice(positional);
  const isForOneOfThem = (name: string) => namesWholeFormal(name) && left.filter((formal) => sameName(formal, name)).length === 1;
  const isGivenOnce = (name: string) => named.filter((other) => sameName(other, name)).length === 1;
  const isFinished = written.every(({ value }) => value?.isFinished ?? true);
  const isReadable = isFinished && isPositionalFirst && named.every((name) => isForOneOfThem(name) && isGivenOnce(name));
  return isReadable ? left.filter((formal) => !named.some((name) => sameName(name, formal))) : undefined;
}
