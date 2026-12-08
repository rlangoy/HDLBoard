// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A VHDL testbench wired to a design: a signal of the same name and type for each
 * port, the generics as constants, the design instantiated with every port mapped,
 * and an empty stimulus process. Comments say where the student's own code goes. Pure.
 */

import { instanceLabel } from './instanceLabel';
import type { DesignInterface, DesignParameter, DesignPort } from './types';
import { zeroValue } from './vhdlTypes';

const INDENT = '    ';

export function vhdlTestbench(testbench: string, design: DesignInterface): string {
  return [
    ...design.context,
    '',
    `entity ${testbench} is`,
    `end entity ${testbench};`,
    '',
    `architecture sim of ${testbench} is`,
    '',
    ...constants(design),
    ...signals(design),
    `${INDENT}-- Add your own constants and signals here, such as a clock period.`,
    '',
    'begin',
    '',
    ...instance(design),
    '',
    ...stimulus(design.ports),
    '',
    'end architecture sim;',
    '',
  ].join('\n');
}

function constants({ name, parameters }: DesignInterface): string[] {
  if (parameters.length === 0) return [];
  return [
    `${INDENT}-- The generics of ${name}: change a value to test the design with another one.`,
    ...parameters.map(constant),
    '',
  ];
}

function constant(parameter: DesignParameter): string {
  const note = parameter.standIn ? ` -- No default in the design: set the value to test with.` : '';
  return `${INDENT}constant ${parameter.name} : ${parameter.type} := ${parameter.value};${note}`;
}

function signals({ name, ports }: DesignInterface): string[] {
  if (ports.length === 0) return [];
  return [
    `${INDENT}-- A signal for each port of ${name}, with the port's name and type.`,
    `${INDENT}-- The test below drives the inputs and checks the outputs.`,
    ...ports.map(signal),
    '',
  ];
}

/** An input starts at zero, so the design sees a known value; outputs and inouts are left for the design to drive. */
function signal(port: DesignPort): string {
  const zero = port.mode === 'in' ? zeroValue(port.type) : undefined;
  return `${INDENT}signal ${port.name} : ${port.type}${zero === undefined ? '' : ` := ${zero}`};`;
}

function instance(design: DesignInterface): string[] {
  const taken = new Set([...design.parameters, ...design.ports].map((item) => item.name.toLowerCase()));
  const clauses = [
    ...associationList('generic map', design.parameters),
    ...associationList('port map', design.ports),
  ];
  const lines = [
    `${INDENT}-- Unit Under Test: each port connected to the signal of the same name`,
    `${INDENT}${instanceLabel((label) => taken.has(label))} : entity work.${design.name}`,
    ...clauses,
  ];
  lines[lines.length - 1] += ';';
  return lines;
}

/** `port map ( a => a, … )`, one association a line; nothing when there is nothing to map. */
function associationList(keyword: string, items: readonly { readonly name: string }[]): string[] {
  if (items.length === 0) return [];
  const associations = items.map(({ name }, i) => `${INDENT.repeat(3)}${name} => ${name}${i < items.length - 1 ? ',' : ''}`);
  return [`${INDENT.repeat(2)}${keyword} (`, ...associations, `${INDENT.repeat(2)})`];
}

function stimulus(ports: readonly DesignPort[]): string[] {
  return [
    `${INDENT}-- Test stimulus and verification`,
    `${INDENT}process`,
    `${INDENT}begin`,
    ...testCodeHint(ports).map((line) => `${INDENT.repeat(2)}-- ${line}`),
    '',
    `${INDENT.repeat(2)}std.env.finish; -- Ends the simulation: keep it last.`,
    `${INDENT.repeat(2)}wait;`,
    `${INDENT}end process;`,
  ];
}

/** Where the test goes, with an example on the design's own ports when it has a one-bit input and output. */
function testCodeHint(ports: readonly DesignPort[]): string[] {
  const isBit = (port: DesignPort) => zeroValue(port.type) === "'0'";
  const input = ports.find((port) => port.mode === 'in' && isBit(port));
  const output = ports.find((port) => port.mode === 'out' && isBit(port));
  if (input === undefined || output === undefined) {
    return ['Add your test code here: give the inputs values, wait for the design', 'to respond (wait for 10 ns;), and check the outputs with assert.'];
  }
  return [
    'Add your test code here: give the inputs values, wait for the design',
    'to respond, and check the outputs with assert. For example:',
    `    ${input.name} <= '1';`,
    '    wait for 10 ns;',
    `    assert ${output.name} = '1' report "${output.name} is wrong" severity error;`,
  ];
}
