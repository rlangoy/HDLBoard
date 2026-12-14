// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the popup tells about a value (docs/impl_verilog_instance_completion.md § 7). Verilog
 * runs an instance with an input left empty, a name misspelled or a vector of another width,
 * so the student hears it here, before the results are wrong. Pure.
 */

import type { PortMode } from '../testbenchTemplate/types';
import { widthOf } from './bitWidth';
import { declarationOf, fits, mayConnect, type NameWithBits, type PortToConnect } from './connections';
import { drivenAlready, type DrivenBits } from './drivenHere';

const code = (text: string) => `\`${text}\``;
const bitCount = (bits: number) => `${bits} ${bits === 1 ? 'bit' : 'bits'}`;

const LEFT_EMPTY: Readonly<Record<PortMode, (name: string) => string>> = {
  in: (name) => `An input must be connected. Left empty, ${code(name)} has no value (${code('z')}).`,
  out: (name) => `${code(name)} may be left empty when nothing uses it.`,
  inout: (name) => `${code(name)} is not connected while this is empty.`,
};

export function emptyPortNote({ name, mode }: PortToConnect): string {
  return LEFT_EMPTY[mode](name);
}

/** Nothing the student has declared can be connected here; `freeName` is not used in the module yet. */
export function nothingFitsNote({ name, width }: PortToConnect, freeName: string): string {
  const range = width === undefined || width === 1 ? '' : ` [${width - 1}:0]`;
  const example = width === undefined ? 'a signal as wide as the port' : code(`wire${range} ${freeName};`);
  return `No signal here fits ${code(name)}. Declare ${example} above the instance first.`;
}

export function emptyParameterNote(name: string, value: string): string {
  return `Left empty, ${code(name)} keeps its default, ${code(value)}.`;
}

/** Why the name typed is not a good connection; `undefined` when nothing is wrong with it. */
export function typedNameNote(port: PortToConnect, name: NameWithBits, driven: readonly DrivenBits[]): string | undefined {
  if (!name.isConnectable) return undefined;
  if (!mayConnect(port.mode, name)) return notDrivableNote(port, name);
  const other = drivenAlready(name.name, driven);
  // With some of its bits driven, another of its bits may do: the width is what is wrong.
  const isWidthWrong = !fits(port, name) && other?.bits !== undefined;
  if (other !== undefined && !isWidthWrong) return drivenNote(port, other);
  return fits(port, name) ? undefined : widthNote(port, name);
}

function drivenNote({ name: port }: PortToConnect, { name, port: other, bits }: DrivenBits): string {
  const part = bits === undefined ? '' : `[${[...new Set(bits)].join(':')}]`;
  return `${code(`${name}${part}`)} gets its value from ${code(other)} already. Connect ${code(port)} to another wire.`;
}

/** Not while the name may still become one that is declared. */
export function undeclaredNote(typed: string, names: readonly NameWithBits[]): string | undefined {
  if (names.some(({ name }) => name.startsWith(typed))) return undefined;
  return `${code(typed)} is not declared above. Verilog may then make a wire of 1 bit of it: check the spelling, or declare it first.`;
}

function notDrivableNote({ name: port, mode }: PortToConnect, name: NameWithBits): string | undefined {
  if (mode === 'in') return undefined;
  if (name.direction === 'input') return `${code(name.name)} is an input of this module, so ${code(port)} must not drive it.`;
  if (name.storage !== 'variable') return undefined;
  return `${code(name.name)} is a ${code(name.keyword)}. What ${code(port)} drives must be a ${code('wire')}.`;
}

function widthNote({ name: port, width }: PortToConnect, name: NameWithBits): string | undefined {
  if (width === undefined || name.bits === undefined) return undefined;
  return `${code(name.name)} is ${code(declarationOf(name))}, ${bitCount(widthOf(name.bits))}, but ${code(port)} has ${bitCount(width)}.`;
}
