// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which of the design's ports the RS232 terminal connects to (docs/impl_rs232_terminal.md
 * § 7.1): the Rx pin (what the design receives) must be a 1-bit input, the Tx pin (what it
 * transmits) a 1-bit output. A pin the design does not declare is simply absent; one declared
 * the wrong way refuses the run, with words a student can act on. Only a port the design itself
 * declares is ever returned, so only such a name reaches the generated testbench. Pure.
 */

import type { UartPinNames } from '../uart/uartFrame.js';
import type { RunPlan } from './types.js';

/** A port of the top, as both engines can describe it. */
export interface UartPortCandidate {
  /** As the design spells it. */
  readonly name: string;
  readonly direction: 'in' | 'out' | 'inout' | 'other';
  /** 1 for a scalar; undefined when it cannot be read. */
  readonly width?: number;
  /** VHDL: the type mark is exactly `std_logic` or `std_ulogic`. Verilog: always true. */
  readonly logicType: boolean;
  /** VHDL: the type mark as written, lower case, for the message. */
  readonly type?: string;
  /** VHDL: `top.vhd:12:5:`, so the editor marks the declaration. Verilog has none. */
  readonly location?: string;
}

/** The ports to connect, as the design spells them; a pin the design lacks is undefined. */
export interface UartConnection {
  readonly rx?: string;
  readonly tx?: string;
}

export type UartResolution = { readonly ok: true; readonly connection: UartConnection } | { readonly ok: false; readonly text: string };

export type UartLanguage = 'vhdl' | 'verilog';

/** The top the pins are looked for in. */
export interface UartTop {
  /** The module or entity name, for a message without a location. */
  readonly name: string;
  readonly language: UartLanguage;
  readonly ports: readonly UartPortCandidate[];
}

type Role = 'rx' | 'tx';

const MAPPING = 'or change the mapping under ••• › Rx/Tx signals';

/** The port `name` names: the exact spelling, else the only one equal ignoring case. */
function findPort(name: string, ports: readonly UartPortCandidate[]): UartPortCandidate | UartPortCandidate[] | undefined {
  const exact = ports.find((port) => port.name === name);
  if (exact !== undefined) return exact;
  const caseInsensitiveMatches = ports.filter((port) => port.name.toLowerCase() === name.toLowerCase());
  if (caseInsensitiveMatches.length > 1) return caseInsensitiveMatches;
  return caseInsensitiveMatches[0];
}

/** How the student should declare the pin, in their language. */
function pinDeclaration(role: Role, name: string, language: UartLanguage): string {
  if (language === 'vhdl') return `${name} : ${role === 'rx' ? 'in' : 'out'} std_logic`;
  return `${role === 'rx' ? 'input' : 'output'} ${name}`;
}

function roleText(role: Role): string {
  return role === 'rx' ? "the RS232 terminal's Rx pin, which your design receives on" : "the RS232 terminal's Tx pin, which your design transmits on";
}

const DIRECTION_TEXT: Readonly<Record<UartPortCandidate['direction'], string>> = {
  in: 'an input',
  out: 'an output',
  inout: 'an inout',
  other: 'neither an input nor an output',
};

/** Why `port` cannot be the pin, or undefined when it can. */
function problem(role: Role, port: UartPortCandidate): string | undefined {
  const mapped = `it is mapped as ${roleText(role)}`;
  if (port.direction !== (role === 'rx' ? 'in' : 'out')) return `\`${port.name}\` is ${DIRECTION_TEXT[port.direction]}, but ${mapped}`;
  if (port.width !== 1) return `\`${port.name}\` is ${port.width === undefined ? 'not one bit' : `${port.width} bits wide`}, but ${mapped}, which is one bit`;
  if (!port.logicType) return `\`${port.name}\` is of type ${port.type ?? 'unknown'}, but ${roleText(role)} must be std_logic`;
  return undefined;
}

/** The refusal of `port` as `role`: at its declaration when the language gives one, else naming the top. */
function refusal(role: Role, port: UartPortCandidate, top: UartTop): string | undefined {
  const reason = problem(role, port);
  if (reason === undefined) return undefined;
  const fix = `declare it \`${pinDeclaration(role, port.name, top.language)}\`, ${MAPPING}.`;
  if (port.location !== undefined) return `${port.location}error: ${reason}: ${fix}`;
  return `Error: ${reason} (module ${top.name}): ${fix}`;
}

/** Two ports that differ only in case both match `pin`'s name: say which, and how to choose. */
function ambiguity(pin: { readonly role: Role; readonly name: string }, matches: readonly UartPortCandidate[], top: UartTop): string {
  const spellings = matches.map((port) => `\`${port.name}\``).join(' and ');
  return `Error: ${spellings} in module ${top.name} differ only in case, so ${roleText(pin.role)} (\`${pin.name}\`) is ambiguous: ${MAPPING} to the exact spelling.`;
}

/** The pins of `names` among the ports of `top`, or the refusal of the first one declared the wrong way. */
export function resolveUartPins(names: UartPinNames, top: UartTop): UartResolution {
  const connection: { rx?: string; tx?: string } = {};
  for (const role of ['rx', 'tx'] as const) {
    const name = names[role];
    const found = findPort(name, top.ports);
    if (found === undefined) continue;
    if (Array.isArray(found)) return { ok: false, text: ambiguity({ role, name }, found, top) };
    const text = refusal(role, found, top);
    if (text !== undefined) return { ok: false, text };
    connection[role] = found.name;
  }
  return { ok: true, connection };
}

/** `plan` with the terminal's models recorded, when the run has any (§ 7.1). */
export function withUartModels(plan: RunPlan, uart: UartConnection | undefined): RunPlan {
  return uart === undefined ? plan : { ...plan, uart: { rx: uart.rx !== undefined, tx: uart.tx !== undefined } };
}
