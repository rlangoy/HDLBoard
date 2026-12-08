// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A VHDL entity's interface, read for a testbench template: its generics, its ports
 * and the context clause before it. Read by pattern from the blanked source, like the
 * testbench detector's units (tbDetect/designUnits.ts). Anything the template could
 * not declare as it stands (a generic type, an unconstrained vector port, `linkage`)
 * gives `undefined`, never a partial interface. Pure.
 */

import { skipBalanced } from '../tbDetect/designUnits';
import { isBlank, sourceText, splitTopLevel, squeezeSpace, wordsOf, type Range, type SourceText } from './sourceText';
import type { DesignInterface, DesignParameter, DesignPort, PortMode } from './types';
import { isConstrained, standInValue } from './vhdlTypes';

/** What a testbench starts with when the design has no context clause of its own. */
const DEFAULT_CONTEXT: readonly string[] = ['library ieee;', 'use ieee.std_logic_1164.all;'];

const CONTEXT_ITEM = /^(?:library|use)\b|^context\s+[\w.]+$/i;
const MODE = /^(in|out|inout|buffer|linkage)\b\s*/i;
const PORT_MODES: ReadonlyMap<string, PortMode> = new Map([
  ['in', 'in'],
  ['out', 'out'],
  ['inout', 'inout'],
  ['buffer', 'out'],
]);

/** One `names : [mode] subtype [:= value]` of an interface list. */
interface Declaration {
  readonly names: readonly string[];
  /** Lower case; `undefined` when none is written. */
  readonly mode: string | undefined;
  readonly subtype: string;
  readonly value: string | undefined;
}

/** A `generic ( … )` or `port ( … )` clause: what is inside the brackets, and where the clause ends. */
interface Clause {
  readonly list: Range;
  readonly end: number;
}

export function readVhdlInterface(source: string, entityName: string): DesignInterface | undefined {
  if (!/^\w+$/.test(entityName)) return undefined;
  const read = sourceText('vhdl', source);
  const entity = new RegExp(`\\bentity\\s+(${entityName})\\s+is\\b`, 'i').exec(read.code);
  if (!entity) return undefined;
  const generics = clauseAt(read.code, entity.index + entity[0].length, 'generic');
  const ports = clauseAt(read.code, generics?.end ?? entity.index + entity[0].length, 'port');
  const parameters = generics ? readGenerics(read, generics.list) : [];
  const portList = ports ? readPorts(read, ports.list) : [];
  if (parameters === undefined || portList === undefined) return undefined;
  return { name: entity[1], parameters, ports: portList, context: contextClause(read.code, entity.index) };
}

/** The `keyword ( … );` clause that starts at `at`, after white space, if there is one. */
function clauseAt(code: string, at: number, keyword: 'generic' | 'port'): Clause | undefined {
  const start = new RegExp(`^\\s*${keyword}\\s*\\(`, 'i').exec(code.slice(at));
  if (!start) return undefined;
  const open = at + start[0].length - 1;
  const close = skipBalanced(code, open);
  const semicolon = /^\s*;/.exec(code.slice(close));
  return { list: { from: open + 1, to: close - 1 }, end: close + (semicolon?.[0].length ?? 0) };
}

function readGenerics(read: SourceText, list: Range): DesignParameter[] | undefined {
  const parameters: DesignParameter[] = [];
  for (const declaration of declarationsIn(read, list)) {
    if (declaration === undefined || (declaration.mode !== undefined && declaration.mode !== 'in')) return undefined;
    const value = declaration.value ?? standInValue(declaration.subtype);
    if (value === undefined) return undefined;
    const standIn = declaration.value === undefined;
    parameters.push(...declaration.names.map((name) => ({ name, type: declaration.subtype, value, standIn })));
  }
  return parameters;
}

function readPorts(read: SourceText, list: Range): DesignPort[] | undefined {
  const ports: DesignPort[] = [];
  for (const declaration of declarationsIn(read, list)) {
    const mode = declaration && PORT_MODES.get(declaration.mode ?? 'in');
    if (declaration === undefined || mode === undefined || !isConstrained(declaration.subtype)) return undefined;
    ports.push(...declaration.names.map((name) => ({ name, mode, type: declaration.subtype })));
  }
  return ports;
}

/** Each declaration of an interface list, `undefined` for one that is not `names : [mode] subtype [:= value]`. */
function declarationsIn(read: SourceText, list: Range): (Declaration | undefined)[] {
  return splitTopLevel(read.code, list, ';')
    .filter((part) => !isBlank(read.code, part))
    .map((part) => readDeclaration(read, part));
}

function readDeclaration(read: SourceText, range: Range): Declaration | undefined {
  const code = read.code.slice(range.from, range.to);
  const colon = code.search(/:(?!=)/);
  if (colon < 0) return undefined;
  const names = code.slice(0, colon).replace(/^\s*(?:signal|constant)\s+/i, '').split(',').map((name) => name.trim());
  if (!names.every((name) => /^[A-Za-z]\w*$/.test(name))) return undefined;
  const assign = code.indexOf(':=', colon);
  const typeEnd = assign < 0 ? code.length : assign;
  const modeAndType = wordsOf(read.text, { from: range.from + colon + 1, to: range.from + typeEnd });
  const mode = MODE.exec(modeAndType);
  const subtype = modeAndType.slice(mode?.[0].length ?? 0);
  if (subtype === '') return undefined;
  return {
    names,
    mode: mode?.[1].toLowerCase(),
    subtype,
    value: assign < 0 ? undefined : wordsOf(read.text, { from: range.from + assign + 2, to: range.to }),
  };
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
