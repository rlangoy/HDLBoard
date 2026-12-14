// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A Verilog module's interface, read for a testbench template: its parameters and its
 * ports, from an ANSI header (`module m (input [3:0] a, …);`) or a Verilog-1995 one
 * (`module m (a, …); input [3:0] a;`). Read by pattern from the blanked source.
 * A header that cannot be read (an unpacked array, say) gives `undefined`, never a
 * partial interface; for the template, so does anything it could not declare as it
 * stands (a macro, a port whose range names something other than a parameter). The
 * completion of an instance reads the same interface. Pure.
 */

import { skipBalanced } from '../tbDetect/designUnits';
import { isBlank, skipSpace, sourceText, squeezeSpace, splitTopLevel, wordsOf, type Range, type SourceText } from './sourceText';
import type { DesignInterface, DesignParameter, DesignPort, PortMode } from './types';

/** `input wire signed [7:0] a`: the direction, then the type the testbench copies, then what follows. */
const PORT_DECLARATION = /^\s*(input|output|inout)\b\s*(?:(?:wire|reg|logic|tri)\b\s*)?((?:signed\b\s*)?(?:\[[^\]]*\])?)\s*([\s\S]*)$/;
const PORT_MODES: Readonly<Record<string, PortMode>> = { input: 'in', output: 'out', inout: 'inout' };
/** `parameter integer [3:0] N = 4` without the keyword: the type, the name, and the `=`. */
const PARAMETER_ITEM = /^\s*((?:(?:signed|integer|real|time)\b\s*)*(?:\[[^\]]*\])?)\s*([A-Za-z_]\w*)\s*=/;
const IDENTIFIER = /^\s*([A-Za-z_]\w*)\s*$/;
/** `reg [3:0] y`: the type a `wire` or `reg` statement gives the names after it. */
const NET_DECLARATION = /^\s*(?:wire|reg|logic|tri)\b\s*((?:signed\b\s*)?(?:\[[^\]]*\])?)\s*([\s\S]*)$/;
/** Keywords that may stand in a parameter's or port's type. */
const TYPE_WORDS: ReadonlySet<string> = new Set(['signed', 'integer', 'real', 'time']);
/** A declared name, with the initial value an `output reg y = 0` may give it. */
const DECLARED_NAME = /^\s*([A-Za-z_]\w*)\s*(?:=[\s\S]*)?$/;
/** Words a declaration may follow in the same statement, after the `;` of the one before: `end input b;`. */
const LEADING_BLOCK_ENDS = /^\s*(?:(?:end|endcase|endgenerate|endfunction|endtask)\b\s*)*/;

interface ModuleHeader {
  readonly parameters: Range | undefined;
  readonly ports: Range | undefined;
  /** From after the header's `;` to `endmodule`. */
  readonly body: Range;
}

/** The interface, when a testbench can declare signals for it on its own (`isSelfContained`). */
export function readVerilogInterface(source: string, moduleName: string): DesignInterface | undefined {
  const design = readVerilogModule(sourceText('verilog', source), moduleName);
  return design !== undefined && isSelfContained(design.ports, design.parameters) ? design : undefined;
}

/** The parameters an instance may set, and the ports, as declared; `undefined` when either cannot be read. */
export function readVerilogModule(read: SourceText, moduleName: string): DesignInterface | undefined {
  if (!/^[A-Za-z_]\w*$/.test(moduleName)) return undefined;
  const header = moduleHeader(read.code, moduleName);
  if (header === undefined) return undefined;
  const parameters = header.parameters ? headerParameters(read, header.parameters) : bodyParameters(read, header.body);
  const ports = header.ports ? readPorts(read.code, header.ports, header.body) : [];
  if (parameters === undefined || ports === undefined) return undefined;
  return { name: moduleName, parameters, ports, context: [] };
}

/** Where the module's parameter list, port list and body are; `undefined` when the header cannot be read. */
function moduleHeader(code: string, name: string): ModuleHeader | undefined {
  const start = new RegExp(`(?<![\\w$])(?:module|macromodule)\\s+${name}(?![\\w$])`).exec(code);
  if (!start) return undefined;
  const endmodule = /(?<![\w$])endmodule(?![\w$])/g;
  endmodule.lastIndex = start.index;
  const end = endmodule.exec(code)?.index ?? -1;
  let at = skipSpace(code, start.index + start[0].length);
  const parameters = code[at] === '#' ? bracketed(code, skipSpace(code, at + 1)) : undefined;
  if (parameters) at = skipSpace(code, parameters.to + 1);
  const ports = code[at] === '(' ? bracketed(code, at) : undefined;
  if (ports) at = skipSpace(code, ports.to + 1);
  if (code[at] !== ';' || end < 0) return undefined;
  return { parameters, ports, body: { from: at + 1, to: end } };
}

/** What is inside the brackets that open at `open`, or `undefined` when no `(` is there. */
function bracketed(code: string, open: number): Range | undefined {
  return code[open] === '(' ? { from: open + 1, to: skipBalanced(code, open) - 1 } : undefined;
}

/** `#(parameter A = 1, B = 2)`: an item without the keyword shares the type of the one before. */
function headerParameters(read: SourceText, list: Range): DesignParameter[] | undefined {
  if (isBlank(read.code, list)) return [];
  const items = splitTopLevel(read.code, list, ',');
  let type = '';
  const parameters: DesignParameter[] = [];
  for (const item of items) {
    const keyword = /^\s*parameter\b/.exec(read.code.slice(item.from, item.to));
    const parameter = readParameter(read, keyword ? { from: item.from + keyword[0].length, to: item.to } : item, keyword ? undefined : type);
    if (parameter === undefined) return undefined;
    type = parameter.type;
    parameters.push(parameter);
  }
  return parameters;
}

/** A module without a parameter list may declare its parameters in the body: `parameter N = 4, M = 2;`. */
function bodyParameters(read: SourceText, body: Range): DesignParameter[] | undefined {
  const parameters: DesignParameter[] = [];
  for (const statement of moduleStatements(read.code, body)) {
    const keyword = /^\s*parameter\b/.exec(read.code.slice(statement.from, statement.to));
    if (!keyword) continue;
    let type: string | undefined;
    for (const item of splitTopLevel(read.code, { from: statement.from + keyword[0].length, to: statement.to }, ',')) {
      const parameter = readParameter(read, item, type);
      if (parameter === undefined) return undefined;
      type = parameter.type;
      parameters.push(parameter);
    }
  }
  return parameters;
}

/** `[type] name = value`; with `sharedType` given, the item is `name = value` and has that type. */
function readParameter(read: SourceText, item: Range, sharedType: string | undefined): DesignParameter | undefined {
  const found = PARAMETER_ITEM.exec(read.code.slice(item.from, item.to));
  if (!found || (sharedType !== undefined && found[1].trim() !== '')) return undefined;
  const value = wordsOf(read.text, { from: item.from + found[0].length, to: item.to });
  if (value === '') return undefined;
  return { name: found[2], type: sharedType ?? squeezeSpace(found[1]), value, standIn: false };
}

/** The ports in header order, from the header (ANSI) or from the body's declarations (Verilog-1995). */
function readPorts(code: string, list: Range, body: Range): DesignPort[] | undefined {
  if (isBlank(code, list)) return [];
  const items = splitTopLevel(code, list, ',');
  return PORT_DECLARATION.test(code.slice(items[0].from, items[0].to)) ? ansiPorts(code, items) : nonAnsiPorts(code, items, body);
}

/** `input [3:0] a, b, output y`: a bare name shares the direction and type of the port before it. */
function ansiPorts(code: string, items: readonly Range[]): DesignPort[] | undefined {
  const ports: DesignPort[] = [];
  for (const item of items) {
    const text = code.slice(item.from, item.to);
    const declared = PORT_DECLARATION.exec(text);
    const name = (declared ? DECLARED_NAME.exec(declared[3]) : IDENTIFIER.exec(text))?.[1];
    const previous = ports[ports.length - 1];
    if (name === undefined || (declared === null && previous === undefined)) return undefined;
    ports.push(declared ? { name, mode: PORT_MODES[declared[1]], type: squeezeSpace(declared[2]) } : { ...previous, name });
  }
  return ports;
}

/** `module m (a, y); input a; output y;`: each name in the header, declared in the body. */
function nonAnsiPorts(code: string, items: readonly Range[], body: Range): DesignPort[] | undefined {
  const declared = bodyDeclarations(code, body);
  const ports: DesignPort[] = [];
  for (const item of items) {
    const name = IDENTIFIER.exec(code.slice(item.from, item.to))?.[1] ?? '';
    const port = declared.ports.get(name);
    if (port === undefined || !agreesWithNet(port, declared.netTypes.get(name))) return undefined;
    ports.push(port);
  }
  return ports;
}

/**
 * Whether a port's `wire`/`reg` redeclaration (`output y; reg [3:0] y;`) leaves its type
 * as the direction gave it. Tools differ on which of two different ones counts.
 */
function agreesWithNet(port: DesignPort, netType: string | undefined): boolean {
  return netType === undefined || netType === '' || netType === port.type;
}

/** What the body declares: its `input [3:0] a, b;` ports, and the type its `wire`/`reg` statements give each name. */
interface BodyDeclarations {
  readonly ports: ReadonlyMap<string, DesignPort>;
  readonly netTypes: ReadonlyMap<string, string>;
}

function bodyDeclarations(code: string, body: Range): BodyDeclarations {
  const ports = new Map<string, DesignPort>();
  const netTypes = new Map<string, string>();
  for (const statement of moduleStatements(code, body)) {
    const text = code.slice(statement.from, statement.to);
    const port = PORT_DECLARATION.exec(text);
    const net = NET_DECLARATION.exec(text);
    if (port) for (const name of declaredNames(port[3])) ports.set(name, { name, mode: PORT_MODES[port[1]], type: squeezeSpace(port[2]) });
    if (net) for (const name of declaredNames(net[2])) netTypes.set(name, squeezeSpace(net[1]));
  }
  return { ports, netTypes };
}

/** The names of `a, b = 0, c`. */
function declaredNames(list: string): string[] {
  return list.split(',').flatMap((item) => DECLARED_NAME.exec(item)?.[1] ?? []);
}

function subprogramRanges(code: string, body: Range): Range[] {
  const text = code.slice(body.from, body.to);
  return [...text.matchAll(/\b(function|task)\b[\s\S]*?\bend\1\b/g)].map((m) => ({
    from: body.from + (m.index ?? 0),
    to: body.from + (m.index ?? 0) + m[0].length,
  }));
}

/**
 * The module's own statements in its body, each from its first word (the `end` of a block
 * before it is no part of it). A function's or task's are left out: its `input` is an
 * argument and its `parameter` its own.
 */
function moduleStatements(code: string, body: Range): Range[] {
  const subprograms = subprogramRanges(code, body);
  const inSubprogram = (at: number) => subprograms.some((range) => at >= range.from && at < range.to);
  return splitTopLevel(code, body, ';')
    .map(({ from, to }) => ({ from: from + (LEADING_BLOCK_ENDS.exec(code.slice(from, to))?.[0].length ?? 0), to }))
    .filter((statement) => !inSubprogram(statement.from));
}

/**
 * Whether the testbench can declare it all on its own: no macro (the testbench does not
 * define it), and no name in a parameter or a port's range but a parameter declared before.
 */
function isSelfContained(ports: readonly DesignPort[], parameters: readonly DesignParameter[]): boolean {
  const copied = [...parameters.flatMap((parameter) => [parameter.type, parameter.value]), ...ports.map((port) => port.type)];
  if (copied.some((text) => text.includes('`'))) return false;
  const declared = new Set<string>();
  const usesOnlyDeclared = (text: string) => namesIn(text).every((name) => TYPE_WORDS.has(name) || declared.has(name));
  for (const parameter of parameters) {
    if (!usesOnlyDeclared(parameter.type) || !usesOnlyDeclared(parameter.value)) return false;
    declared.add(parameter.name);
  }
  return ports.every((port) => usesOnlyDeclared(port.type));
}

/** The names an expression uses: not the words of a string, a based number's digits (`8'hFF`) or a system function (`$clog2`). */
function namesIn(expression: string): string[] {
  return expression.replace(/"(?:\\.|[^"\\])*"/g, ' ').match(/(?<![\w$'])[A-Za-z_][\w$]*/g) ?? [];
}
