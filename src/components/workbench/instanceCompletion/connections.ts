// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What a port of an instance may be connected to, the likeliest first: whole names that fit,
 * then parts of longer vectors (`SW[0]`), then fixed values
 * (docs/impl_verilog_instance_completion.md § 6). Nothing is chosen for the student. Pure.
 */

import type { Connection } from '../codeCompletion/valueOffer';
import { partStarts } from '../codeCompletion/vectorParts';
import type { BitRange } from '../simOnly/verilogDeclarations';
import type { PortMode } from '../testbenchTemplate/types';
import { widthOf } from './bitWidth';
import { drivenAlready, type DrivenBits } from './drivenHere';
import type { DeclaredName } from './moduleNames';

/** A port of the instance. */
export interface PortToConnect {
  readonly name: string;
  readonly mode: PortMode;
  readonly isVector: boolean;
  /** In this instance; `undefined` when it cannot be worked out. */
  readonly width: number | undefined;
}

/** A name the student may connect, and its bits when known. */
export interface NameWithBits extends DeclaredName {
  readonly bits: BitRange | undefined;
}

/** Not what the instance drives already: `driven`. */
export function connectionsFor(port: PortToConnect, names: readonly NameWithBits[], driven: readonly DrivenBits[] = []): Connection[] {
  const allowed = names.filter((name) => mayConnect(port.mode, name));
  const free = wholeNames(port, allowed).filter(({ text }) => drivenAlready(text, driven) === undefined);
  return [...free, ...parts(port, allowed, driven), ...fixedValues(port)];
}

/**
 * Whether the port may be connected to the name at all, whatever its width. An output drives
 * a net, never a `reg` (an error) nor an input of the module (Icarus says nothing, and the two
 * drivers fight). An input may read what the module holds in an `output reg`; its other
 * outputs are legal too, but seldom meant.
 */
export function mayConnect(mode: PortMode, { direction, storage, keyword, isConnectable }: DeclaredName): boolean {
  if (!isConnectable) return false;
  if (mode === 'in') return direction !== 'output' || storage === 'variable';
  return storage === 'net' && direction !== 'input' && !keyword.startsWith('supply');
}

/** A port whose width is not known may take any vector, and a name of unknown width may fit. */
export function fits({ isVector, width }: PortToConnect, { bits, range }: NameWithBits): boolean {
  if (width === undefined) return isVector && range !== undefined;
  return bits === undefined ? range !== undefined : widthOf(bits) === width;
}

/** One called as the port itself comes first. */
function wholeNames(port: PortToConnect, names: readonly NameWithBits[]): Connection[] {
  const fitting = names.filter((name) => fits(port, name));
  const ordered = [...fitting.filter(({ name }) => name === port.name), ...fitting.filter(({ name }) => name !== port.name)];
  return ordered.map((name) => ({ text: name.name, detail: declarationOf(name) }));
}

/** `input [9:0]`, `reg [3:0]`, `wire`. */
export function declarationOf({ direction, keyword, range }: DeclaredName): string {
  return `${direction ?? keyword}${range === undefined ? '' : ` [${range}]`}`;
}

/**
 * Each bit for a port of one bit, and for a shorter vector each group of its width, in the
 * vector's own direction. The bits of an `output reg` would hide those of the inputs.
 */
function parts({ mode, width, isVector }: PortToConnect, names: readonly NameWithBits[], driven: readonly DrivenBits[]): Connection[] {
  if (width === undefined) return [];
  return names.flatMap(({ name, direction, keyword, bits, range }) => {
    const isOwnOutput = mode === 'in' && direction === 'output';
    if (isOwnOutput || bits === undefined || range === undefined || widthOf(bits) <= width) return [];
    const detail = `${width === 1 ? 'one bit' : 'some bits'} of ${direction ?? keyword} ${name}`;
    const textAt = (low: number) => `${name}[${indexText(low, isVector && width > 1 ? width : 1, bits)}]`;
    const taken = driven.filter((part) => part.name === name);
    return freeStarts({ bits, width }, taken, textAt).map((low) => ({ text: textAt(low), detail }));
  });
}

interface VectorToShare {
  readonly bits: BitRange;
  /** Of each part. */
  readonly width: number;
}

function freeStarts({ bits, width }: VectorToShare, taken: readonly DrivenBits[], textAt: (low: number) => string): number[] {
  const isFree = (low: number) => drivenAlready(textAt(low), taken) === undefined;
  const starts = partStarts(Math.min(bits.msb, bits.lsb), widthOf(bits), width).filter(isFree);
  return starts.length > 0 ? starts : startsBehind(taken, bits, width).filter(isFree).reduce(withoutOverlap(width), []);
}

/** With `LEDR[0]` taken, eight bits fit from bit 1: the parts that start just behind the bits taken. */
function startsBehind(taken: readonly DrivenBits[], { msb, lsb }: BitRange, width: number): number[] {
  const highest = Math.max(msb, lsb);
  const starts = taken.flatMap(({ bits }) => {
    const first = bits === undefined ? highest : Math.max(...bits, Math.min(msb, lsb) - 1) + 1;
    return partStarts(first, Math.max(highest - first + 1, 0), width);
  });
  return starts.sort((one, other) => one - other);
}

const withoutOverlap = (width: number) => (kept: number[], start: number): number[] =>
  kept.length === 0 || start >= kept[kept.length - 1] + width ? [...kept, start] : kept;

function indexText(low: number, width: number, { msb, lsb }: BitRange): string {
  const high = low + width - 1;
  if (width === 1) return `${low}`;
  return msb >= lsb ? `${high}:${low}` : `${low}:${high}`;
}

/** With their width: a plain `1` has 32 bits, and Icarus warns of it. */
function fixedValues({ mode, width }: PortToConnect): Connection[] {
  if (mode !== 'in' || width === undefined) return [];
  if (width > 1) return [{ text: `${width}'d0`, detail: 'always 0, every bit' }];
  return ['0', '1'].map((level) => ({ text: `1'b${level}`, detail: `always ${level}` }));
}
