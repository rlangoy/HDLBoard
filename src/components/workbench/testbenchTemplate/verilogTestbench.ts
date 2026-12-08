// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A Verilog testbench wired to a design: a `reg` for each input and a `wire` for each
 * output, of the port's name and width; the parameters as localparams; the design
 * instantiated with every port connected; and an empty `initial` block. Comments say
 * where the student's own code goes. Pure.
 */

import { instanceLabel } from './instanceLabel';
import type { DesignInterface, DesignParameter, DesignPort } from './types';

const INDENT = '    ';

export function verilogTestbench(testbench: string, design: DesignInterface): string {
  return [
    '`timescale 1ns / 1ps',
    '',
    `module ${testbench};`,
    '',
    ...localparams(design),
    ...signals(design),
    `${INDENT}// Add your own parameters and signals here, such as a clock.`,
    '',
    ...instance(design),
    '',
    ...stimulus(design.ports),
    '',
    'endmodule',
    '',
  ].join('\n');
}

function localparams({ name, parameters }: DesignInterface): string[] {
  if (parameters.length === 0) return [];
  return [
    `${INDENT}// The parameters of ${name}: change a value to test the design with another one.`,
    ...parameters.map(localparam),
    '',
  ];
}

function localparam(parameter: DesignParameter): string {
  return `${INDENT}localparam ${declared(parameter.type, parameter.name)} = ${parameter.value};`;
}

function signals({ name, ports }: DesignInterface): string[] {
  if (ports.length === 0) return [];
  return [
    `${INDENT}// A signal for each port of ${name}, with the port's name and width.`,
    `${INDENT}// The test below drives the inputs (reg) and checks the outputs (wire).`,
    ...ports.map(signal),
    '',
  ];
}

/** An input is a `reg` the test sets, starting at 0; an output or inout a `wire` the design drives. */
function signal(port: DesignPort): string {
  if (port.mode === 'in') return `${INDENT}reg ${declared(port.type, port.name)} = 0;`;
  return `${INDENT}wire ${declared(port.type, port.name)};`;
}

/** `signed [7:0] a`, or just `a` when there is no type. */
function declared(type: string, name: string): string {
  return type === '' ? name : `${type} ${name}`;
}

function instance(design: DesignInterface): string[] {
  const taken = new Set([...design.parameters, ...design.ports].map((item) => item.name));
  const label = instanceLabel((name) => taken.has(name));
  const header = `${INDENT}// Unit Under Test: each port connected to the signal of the same name`;
  const ports = connections(design.ports);
  if (design.parameters.length === 0) return [header, `${INDENT}${design.name} ${label} (`, ...ports, `${INDENT});`];
  return [header, `${INDENT}${design.name} #(`, ...connections(design.parameters), `${INDENT}) ${label} (`, ...ports, `${INDENT});`];
}

/** `.a(a),` one a line, the last without its comma. */
function connections(items: readonly { readonly name: string }[]): string[] {
  return items.map(({ name }, i) => `${INDENT.repeat(2)}.${name}(${name})${i < items.length - 1 ? ',' : ''}`);
}

function stimulus(ports: readonly DesignPort[]): string[] {
  return [
    `${INDENT}// Test stimulus and verification`,
    `${INDENT}initial begin`,
    ...testCodeHint(ports).map((line) => `${INDENT.repeat(2)}// ${line}`),
    '',
    `${INDENT.repeat(2)}$finish; // Ends the simulation: keep it last.`,
    `${INDENT}end`,
  ];
}

/** Where the test goes, with an example on the design's own ports when it has a one-bit input and output. */
function testCodeHint(ports: readonly DesignPort[]): string[] {
  const input = ports.find((port) => port.mode === 'in' && port.type === '');
  const output = ports.find((port) => port.mode === 'out' && port.type === '');
  if (input === undefined || output === undefined) {
    return ['Add your test code here: give the inputs values, wait for the design', 'to respond (#10;), and check the outputs.'];
  }
  return [
    'Add your test code here: give the inputs values, wait for the design',
    'to respond, and check the outputs. For example:',
    `    ${input.name} = 1;`,
    '    #10;',
    `    if (${output.name} !== 1) $display("${output.name} is wrong");`,
  ];
}
