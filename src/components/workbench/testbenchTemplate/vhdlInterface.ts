// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A VHDL entity's interface, read for a testbench template: its generics, its ports
 * and the context clause before it, from the entity as vhdlEntityInterface.ts reads
 * it. Anything the template could not declare as it stands (a generic type, an
 * unconstrained vector port, `linkage`) gives `undefined`, never a partial interface. Pure.
 */

import { entityInterfaces, type InterfaceDeclaration } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import { sourceText, squeezeSpace } from './sourceText';
import type { DesignInterface, DesignParameter, DesignPort, PortMode } from './types';
import { isConstrained, standInValue } from './vhdlTypes';

/** What a testbench starts with when the design has no context clause of its own. */
const DEFAULT_CONTEXT: readonly string[] = ['library ieee;', 'use ieee.std_logic_1164.all;'];

const CONTEXT_ITEM = /^(?:library|use)\b|^context\s+[\w.]+$/i;
const PORT_MODES: ReadonlyMap<string, PortMode> = new Map([
  ['in', 'in'],
  ['out', 'out'],
  ['inout', 'inout'],
  ['buffer', 'out'],
]);

export function readVhdlInterface(source: string, entityName: string): DesignInterface | undefined {
  const read = sourceText('vhdl', source);
  const entity = entityInterfaces(read).find((candidate) => sameName(candidate.name, entityName));
  if (entity === undefined) return undefined;
  const parameters = readGenerics(entity.generics);
  const ports = readPorts(entity.ports);
  if (parameters === undefined || ports === undefined) return undefined;
  return { name: entity.name, parameters, ports, context: contextClause(read.code, entity.start) };
}

function readGenerics(declarations: readonly InterfaceDeclaration[]): DesignParameter[] | undefined {
  const parameters: DesignParameter[] = [];
  for (const declaration of declarations) {
    if (declaration.mode !== undefined && declaration.mode !== 'in') return undefined;
    const value = declaration.value ?? standInValue(declaration.subtype);
    if (value === undefined) return undefined;
    const standIn = declaration.value === undefined;
    parameters.push(...declaration.names.map((name) => ({ name, type: declaration.subtype, value, standIn })));
  }
  return parameters;
}

function readPorts(declarations: readonly InterfaceDeclaration[]): DesignPort[] | undefined {
  const ports: DesignPort[] = [];
  for (const declaration of declarations) {
    const mode = PORT_MODES.get(declaration.mode ?? 'in');
    if (mode === undefined || !isConstrained(declaration.subtype)) return undefined;
    ports.push(...declaration.names.map((name) => ({ name, mode, type: declaration.subtype })));
  }
  return ports;
}

/** The library and use clauses right before the entity, as written; the IEEE basics when there are none. */
function contextClause(code: string, entityAt: number): readonly string[] {
  const statements = code.slice(0, entityAt).split(';');
  // The last part runs from the last `;` to `entity`: only white space when a context clause is there.
  if (statements[statements.length - 1].trim() !== '') return DEFAULT_CONTEXT;
  const items: string[] = [];
  for (let i = statements.length - 2; i >= 0; i--) {
    const words = squeezeSpace(statements[i]);
    if (!CONTEXT_ITEM.test(words)) break;
    items.unshift(`${words};`);
  }
  return items.length > 0 ? items : DEFAULT_CONTEXT;
}
