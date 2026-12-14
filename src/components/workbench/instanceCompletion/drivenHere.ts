// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the other outputs of the same instance drive already. Two outputs on one wire are
 * legal in Verilog, and make it `x` as soon as they differ. Only `inout` ports may share a
 * wire: that is how a bus is made. Pure.
 */

import { integerValue, type Bindings } from '../simOnly/constantIndex';
import type { SourceText } from '../testbenchTemplate/sourceText';
import type { DesignInterface, DesignPort } from '../testbenchTemplate/types';
import { endOfStatement, valueRegion } from './moduleInstance';

/** `LEDR`, `LEDR[3]` or `LEDR[3:0]` connected to `port`, an output or an `inout`. */
export interface DrivenBits {
  readonly port: string;
  readonly name: string;
  /** `undefined`: all of it, or not known which: `led[i]`. */
  readonly bits: readonly [number, number] | undefined;
}

/** `.cout(`, also without its dot or its `(`, and inside another connection: `.b(x.cout(w))`. */
const CONNECTION_START = /(?<![\w$'])([A-Za-z_]\w*)\s*\(|\.\s*([A-Za-z_]\w*)\s+(?=[A-Za-z_{])/g;
/** A `;` in place of a `,`: the list goes on. */
const TYPED_FOR_COMMA = /^;\s*\./;
/** Each in `{c, led[3:0]}`. */
const PARTS = /(?<name>[A-Za-z_]\w*)(?:\s*\[(?<left>[^\][:]+)(?::(?<right>[^\][:]+))?\])?/g;
const NO_CONSTANTS: Bindings = new Map();

interface InstanceRead {
  readonly read: SourceText;
  /** Where its ports start. */
  readonly from: number;
  readonly design: DesignInterface;
  /** May be in an index. */
  readonly constants: Bindings;
}

/** What the instance drives already, which `port` must not drive too. Found behind a mistake in the list as well. */
export function drivenByOthers({ read, from, design, constants }: InstanceRead, port: DesignPort): DrivenBits[] {
  if (port.mode === 'in') return [];
  const isRival = ({ name, mode }: DesignPort) => name !== port.name && mode !== 'in' && (mode === 'out' || port.mode === 'out');
  const rivals = new Set(design.ports.filter(isRival).map(({ name }) => name));
  const starts = [...read.code.slice(from, endOfList(read.code, from)).matchAll(CONNECTION_START)];
  const connections = starts.map(({ index, 0: start, 1: named, 2: name = named }) => ({ index, start, name }));
  return connections.filter(({ name }) => rivals.has(name)).flatMap(({ index, start, name }) => {
    const { region } = valueRegion(read, from + index + start.length);
    return partsOf(read.code.slice(region.from, region.to), constants).map((part) => ({ port: name, ...part }));
  });
}

function endOfList(code: string, from: number): number {
  let end = endOfStatement(code, from);
  while (TYPED_FOR_COMMA.test(code.slice(end))) end = endOfStatement(code, end + 1);
  return end;
}

function partsOf(text: string, constants: Bindings): Omit<DrivenBits, 'port'>[] {
  return [...text.matchAll(PARTS)].map(({ groups = {} }) => ({ name: groups.name, bits: bitsOf(groups, constants) }));
}

function bitsOf({ left, right = left }: Readonly<Record<string, string | undefined>>, constants: Bindings): DrivenBits['bits'] {
  if (left === undefined || right === undefined) return undefined;
  const [from, to] = [integerValue(left, constants), integerValue(right, constants)];
  return from === undefined || to === undefined ? undefined : [from, to];
}

/** The first of `driven` that shares a bit with the connection `text`. */
export function drivenAlready(text: string, driven: readonly DrivenBits[]): DrivenBits | undefined {
  const [part] = partsOf(text, NO_CONSTANTS);
  return driven.find(({ name, bits }) => name === part.name && overlap(bits, part.bits));
}

function overlap(one: DrivenBits['bits'], other: DrivenBits['bits']): boolean {
  if (one === undefined || other === undefined) return true;
  return Math.max(...one) >= Math.min(...other) && Math.max(...other) >= Math.min(...one);
}
