// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * How many bits the names of a module and the ports of an instance have, as far as it is
 * sure (docs/impl_verilog_instance_completion.md § 6). An instance's own parameters set the
 * widths of its ports. Pure.
 */

import { verilogConstants, type BitRange } from '../simOnly/verilogDeclarations';
import type { DesignInterface, DesignParameter, DesignPort } from '../testbenchTemplate/types';
import { cachedByText } from '../textCache';
import { knownConstants, knownRange, numberFor, sureOf, type ConstantToKnow, type KnownConstants } from './knownConstants';
import type { ConnectionList } from './moduleInstance';
import type { DeclaredName } from './moduleNames';

const ONE_BIT: BitRange = { msb: 0, lsb: 0 };
/** An `integer`, by its declaration. */
const INTEGER_BITS: BitRange = { msb: 31, lsb: 0 };
/** `4'd5`, alone. */
const SIZED_NUMBER = /^(?<size>\d+)\s*'\w+$/;

const constantsOf = cachedByText(verilogConstants);

/** The constants among `names`, declared in the text `module`, with comments and strings blanked. */
export function constantsIn(module: string, names: readonly DeclaredName[]): KnownConstants {
  const constants = names.flatMap((declared): ConstantToKnow[] =>
    declared.storage === 'constant' ? [{ name: declared.name, type: typeOf(declared), value: declared.value ?? '' }] : [],
  );
  return sureOf(constantsOf(module), constants);
}

const isInteger = ({ keyword }: DeclaredName): boolean => /\binteger$/.test(keyword);

function typeOf(declared: DeclaredName): string {
  if (declared.range !== undefined) return `[${declared.range}]`;
  return isInteger(declared) ? 'integer' : '';
}

export function widthOf({ msb, lsb }: BitRange): number {
  return Math.abs(msb - lsb) + 1;
}

/** The bits of a declared name; `undefined` when they are not known. */
export function bitsOf(declared: DeclaredName, constants: KnownConstants): BitRange | undefined {
  const { range, storage, value } = declared;
  if (range !== undefined) return knownRange(range, constants);
  if (isInteger(declared)) return INTEGER_BITS;
  if (storage !== 'constant') return ONE_BIT;
  const size = SIZED_NUMBER.exec(value ?? '')?.groups?.size;
  return size === undefined ? undefined : { msb: Number(size) - 1, lsb: 0 };
}

const PORT_RANGE = /\[(?<range>[^\]]*)\]/;

/** Whether the port is declared with a range: `input [3:0] a`. */
export function isVector({ type }: DesignPort): boolean {
  return PORT_RANGE.test(type);
}

/** The bits of the port in an instance with these parameter values; `undefined` when they are not known. */
export function portBits({ type }: DesignPort, constants: KnownConstants): BitRange | undefined {
  const range = PORT_RANGE.exec(type)?.groups?.range;
  if (range === undefined) return ONE_BIT;
  // `[3:0][7:0]`, and a range that looks something up in another vector.
  return type.indexOf('[') === type.lastIndexOf('[') ? knownRange(range, constants) : undefined;
}

/**
 * The values of the module's parameters in this instance: what its `#( … )` sets, worked out
 * with the constants `around` the instance, else the module's own. One that cannot be worked
 * out is left out, and so is every one that depends on it.
 */
export function parameterValues(design: DesignInterface, list: ConnectionList | undefined, around: KnownConstants): KnownConstants {
  const written = writtenValues(design, list);
  return knownConstants(
    design.parameters.flatMap(({ name, type, value }: DesignParameter): ConstantToKnow[] => {
      const text = written.get(name) ?? '';
      const known = text === '' ? { value } : numberFor(text, around);
      return known === undefined ? [] : [{ name, type, ...known }];
    }),
  );
}

/** What the student has written for each parameter: by name, or by position in the module's order. */
function writtenValues({ parameters }: DesignInterface, list: ConnectionList | undefined): ReadonlyMap<string, string> {
  if (list === undefined) return new Map();
  const byPosition = parameters.slice(0, list.byPosition.length).map(({ name }, index): [string, string] => [name, list.byPosition[index]]);
  return new Map([...byPosition, ...list.connections.map(({ name, value }): [string, string] => [name, value.text])]);
}
