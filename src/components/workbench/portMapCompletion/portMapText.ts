// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The maps of an instance as the completion writes them (docs/impl_portmap_completion.md
 * § 4): one association a line, the names in a column, every value left for the student:
 *
 *     port map (
 *         A    => ,
 *         Cout => 
 *     )
 */

import { indentStep } from '../tabIndent';
import { widest } from '../textLines';
import type { MapKind } from './instanceAt';

/** `generic map ( … )` or `port map ( … )`, its first line without the `indent` its last line has. */
export function mapText(kind: MapKind, formals: readonly string[], indent: string): string {
  const inner = indent + indentStep(indent);
  return `${kind} map (\n${associationLines(formals, { indent: inner, width: widest(formals) })}\n${indent})`;
}

export interface AssociationColumns {
  readonly indent: string;
  /** How wide the column of names is. */
  readonly width: number;
}

/** `A    => ,` a line for each of `formals`, the last without its comma. */
export function associationLines(formals: readonly string[], { indent, width }: AssociationColumns): string {
  return formals.map((formal) => `${indent}${formal.padEnd(width)} => `).join(',\n');
}
