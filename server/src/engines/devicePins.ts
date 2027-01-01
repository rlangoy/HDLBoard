// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Finding a board device's pin – the RS232 terminal's or the SPI memory's – among the
 * design's ports: by name, and then whether its direction, width and type fit. A pin the
 * design does not declare is simply absent; one declared the wrong way refuses the run, with
 * words a student can act on. Only a port the design itself declares is ever returned, so
 * only such a name reaches the generated testbench. Pure.
 */

/** A port of the top, as both engines can describe it. */
export interface PortCandidate {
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

/** The top the pins are looked for in. */
export interface PinTop {
  /** The module or entity name, for a message without a location. */
  readonly name: string;
  readonly language: 'vhdl' | 'verilog';
  readonly ports: readonly PortCandidate[];
}

/** One pin a device connects to. */
export interface DevicePin {
  /** The port name it is mapped to. */
  readonly name: string;
  /** The direction the design must declare it with. */
  readonly direction: 'in' | 'out';
  /** What the pin is, in a message: "the RS232 terminal's Rx pin, which …". */
  readonly text: string;
  /** Where the mapping is changed: "Rx/Tx signals". */
  readonly menuItem: string;
}

/** The port as the design spells it, none when it has no such port, or why the run is refused. */
export type PinResolution = { readonly ok: true; readonly port?: string } | { readonly ok: false; readonly text: string };

const mapping = (pin: DevicePin): string => `or change the mapping under ••• › ${pin.menuItem}`;

/** The port `name` names: the exact spelling, else those equal ignoring case. */
function findPorts(name: string, ports: readonly PortCandidate[]): readonly PortCandidate[] {
  const exact = ports.find((port) => port.name === name);
  return exact === undefined ? ports.filter((port) => port.name.toLowerCase() === name.toLowerCase()) : [exact];
}

/** Whether `top` has a port of this name, however it is declared. */
export const hasPort = (name: string, top: PinTop): boolean => findPorts(name, top.ports).length > 0;

/** How the student should declare the pin, in their language. */
function pinDeclaration(pin: DevicePin, name: string, language: PinTop['language']): string {
  if (language === 'vhdl') return `${name} : ${pin.direction} std_logic`;
  return `${pin.direction === 'in' ? 'input' : 'output'} ${name}`;
}

const DIRECTION_TEXT: Readonly<Record<PortCandidate['direction'], string>> = {
  in: 'an input',
  out: 'an output',
  inout: 'an inout',
  other: 'neither an input nor an output',
};

/** Why `port` cannot be the pin, or undefined when it can. */
function problem(pin: DevicePin, port: PortCandidate): string | undefined {
  const mapped = `it is mapped as ${pin.text}`;
  if (port.direction !== pin.direction) return `\`${port.name}\` is ${DIRECTION_TEXT[port.direction]}, but ${mapped}`;
  if (port.width !== 1) return `\`${port.name}\` is ${port.width === undefined ? 'not one bit' : `${port.width} bits wide`}, but ${mapped}, which is one bit`;
  if (!port.logicType) return `\`${port.name}\` is of type ${port.type ?? 'unknown'}, but ${pin.text} must be std_logic`;
  return undefined;
}

/** The refusal of `port` as `pin`: at its declaration when the language gives one, else naming the top. */
function refusal(pin: DevicePin, port: PortCandidate, top: PinTop): string | undefined {
  const reason = problem(pin, port);
  if (reason === undefined) return undefined;
  const fix = `declare it \`${pinDeclaration(pin, port.name, top.language)}\`, ${mapping(pin)}.`;
  if (port.location !== undefined) return `${port.location}error: ${reason}: ${fix}`;
  return `Error: ${reason} (module ${top.name}): ${fix}`;
}

/** Two ports that differ only in case both match the pin's name: say which, and how to choose. */
function ambiguity(pin: DevicePin, matches: readonly PortCandidate[], top: PinTop): string {
  const spellings = matches.map((port) => `\`${port.name}\``).join(' and ');
  return `Error: ${spellings} in module ${top.name} differ only in case, so ${pin.text} (\`${pin.name}\`) is ambiguous: ${mapping(pin)} to the exact spelling.`;
}

/** The port of `top` that `pin` connects to. */
export function resolvePin(pin: DevicePin, top: PinTop): PinResolution {
  const matches = findPorts(pin.name, top.ports);
  const [port] = matches;
  if (port === undefined) return { ok: true };
  if (matches.length > 1) return { ok: false, text: ambiguity(pin, matches, top) };
  const text = refusal(pin, port, top);
  return text === undefined ? { ok: true, port: port.name } : { ok: false, text };
}
