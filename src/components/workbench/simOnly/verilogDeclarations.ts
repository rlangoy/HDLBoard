// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What a Verilog module declares that the checks can work out before running
 * (docs/impl_sim_only_warnings.md § 3.4, § 8.1): the values of its parameters and
 * localparams, and the bit ranges of its ports and variables (`[N-1:0]` included, when
 * `N` is known). Read from blanked code. Pure.
 */

import { bracketed, topLevelItems } from './brackets';
import { integerValue, type Bindings } from './constantIndex';
import { wordBefore } from './constructText';
import { exactValues } from './verilogExactValues';

/** A declared range: `[7:0]` is msb 7, lsb 0; a scalar is 0, 0. */
export interface BitRange {
  readonly msb: number;
  readonly lsb: number;
}

/** A module's arrays of vectors, each with the width of one word, undefined when not known (`verilogWordArrays`). */
export type WordArrays = ReadonlyMap<string, number | undefined>;

const PARAMETER = /\b(?:parameter|localparam)\b/g;
/** `[keyword] [type] name = value`; a range may hold one level of brackets (`[BITS[0]:0]`). */
const PARAMETER_ITEM = /^\s*(?:(parameter|localparam)\s+)?((?:(?:integer|signed|unsigned)\s+)?(?:\[(?:[^[\]]|\[[^\]]*\])*\]\s*)?)([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/;
/** The type of a declaration whose first item cannot be read: its other items are not computed either. */
const UNREAD_TYPE = '?';

/** The text after a `parameter` keyword up to its `;`, or the `)` that closes a `#( … )` list. */
function parameterList(code: string, from: number): string {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i])) {
      if (depth === 0) return code.slice(from, i);
      depth--;
    } else if (code[i] === ';' && depth === 0) return code.slice(from, i);
  }
  return code.slice(from);
}

interface ParameterItem {
  readonly name: string;
  /** Its value's text. */
  readonly value: string;
  /** No instance can override it. */
  readonly local: boolean;
  /** Its declared type or range, as written (`[0:0]`, `integer`); empty when none. */
  readonly type: string;
  /** Where its name is declared in the code: one declaration read through two keyword lists is one. */
  readonly at: number;
}

/** `module m #(`: where the module's parameter port list opens. */
const PARAMETER_PORT_LIST = /\bmodule\s+[A-Za-z_]\w*\s*#\s*\(/;

/** The module's parameter port list `#( … )`, when it declares any. */
function parameterPortList(code: string): { readonly from: number; readonly to: number } | undefined {
  const m = PARAMETER_PORT_LIST.exec(code);
  if (!m) return undefined;
  const open = m.index + m[0].length - 1;
  const inside = bracketed(code, open);
  return inside.includes('=') ? { from: open, to: open + inside.length + 1 } : undefined;
}

/**
 * Each parameter and localparam of the module, as written. An item without its own
 * keyword belongs to the declaration before it, type and range included
 * (`localparam [0:0] FIRST = 0, ON = 2;` declares both one bit wide). A `parameter` in the
 * body of a module with a parameter port list is local (Verilog-2005 § 12.2; Quartus
 * Warning 10222, and Errors 10213 and 10130 for `#(.B(2))` and `defparam`).
 */
function parameterItems(code: string): ParameterItem[] {
  const header = parameterPortList(code);
  // A function's or task's own `localparam i` is no module constant: a generate loop's `genvar i` stays one.
  const bodies = [...code.matchAll(SUBPROGRAM_BODY)].map((b) => ({ from: b.index ?? 0, to: (b.index ?? 0) + b[0].length }));
  const inBody = (at: number) => bodies.some((b) => at >= b.from && at < b.to);
  return [...code.matchAll(PARAMETER)].filter((m) => !inBody(m.index ?? 0)).flatMap((m) => {
    const at = m.index ?? 0;
    const inHeader = header !== undefined && at >= header.from && at < header.to;
    const isLocal = (keyword: string) => keyword === 'localparam' || (header !== undefined && !inHeader);
    let declaration = { keyword: m[0], type: '' };
    let itemAt = at + m[0].length;
    return topLevelItems(parameterList(code, itemAt)).flatMap((item, k) => {
      const start = itemAt;
      itemAt += item.length + 1; // the item and its comma
      const parameter = PARAMETER_ITEM.exec(item);
      if (!parameter) {
        // Its type is not read, so neither are those of the items after it; its name still declares one (`localparam time ON = 0`).
        if (k === 0) declaration = { keyword: m[0], type: UNREAD_TYPE };
        return unreadItem(item, start, isLocal(declaration.keyword));
      }
      if (parameter[1] !== undefined || k === 0) declaration = { keyword: parameter[1] ?? m[0], type: parameter[2].trim() };
      const nameAt = start + item.search(new RegExp(`\\b${parameter[3]}\\s*=`));
      return [{ name: parameter[3], value: parameter[4], local: isLocal(declaration.keyword), type: declaration.type, at: nameAt }];
    });
  });
}

/**
 * An item whose type is not read (`time ON = 0`, `real X = 1.5`): its name, so that a second
 * `ON` is not taken for the only one, and no value.
 */
function unreadItem(item: string, start: number, local: boolean): ParameterItem[] {
  const named = /([A-Za-z_]\w*)\s*=(?!=)/.exec(item);
  return named ? [{ name: named[1], value: '', local, type: UNREAD_TYPE, at: start + (named.index ?? 0) }] : [];
}

/**
 * The module's parameters and localparams with a value made of numbers and earlier ones:
 * `N = 8`, `W = N * 2`, exactly as Verilog computes them (`verilogExactValues.ts`). A
 * parameter has its default value, which an instance may override.
 */
export function verilogConstants(code: string): Bindings {
  return exactValues(unambiguous(parameterItems(code), code));
}

/**
 * Each declaration once (one read through two keyword lists is one), and none of a name
 * declared twice: two `generate` blocks may each declare their own `ON`, and the
 * module-wide value would be the wrong one in the other block.
 */
function unambiguous(items: readonly ParameterItem[], code: string): ParameterItem[] {
  const declarations = [...new Map(items.map((item) => [item.at, item])).values()];
  const declared = new Map<string, number>();
  for (const { name } of declarations) declared.set(name, (declared.get(name) ?? 0) + 1);
  const variables = variableNames(code);
  return declarations.filter((item) => declared.get(item.name) === 1 && !variables.has(item.name));
}

/**
 * The other declarations of variables and nets (`DECLARATION` has `reg`, `wire`, `logic` and
 * the ports): `integer`, `time`, `real`, the other net kinds (`tri ON`) and
 * SystemVerilog's variable types. Not the type of a `parameter integer N` (see `variableNames`).
 */
const OTHER_DECLARATION =
  /\b(?:integer|time|realtime|real|tri0|tri1|triand|trior|trireg|tri|wand|wor|supply0|supply1|uwire|bit|byte|shortint|int|longint|shortreal)\b([^;]*)/g;
/** What may stand before a declaration's names: `signed`, `vectored`, ranges (`tri [3:0] ON`). */
const DECLARATION_PREFIX = /^\s*(?:(?:signed|unsigned|vectored|scalared)\b\s*|\[[^\]]*\]\s*)*/;

/** A function's or a task's body: what it declares lives only there. */
const SUBPROGRAM_BODY = /\bfunction\b[\s\S]*?\bendfunction\b|\btask\b[\s\S]*?\bendtask\b/g;

/**
 * The names the module declares as variables or nets, anywhere but in its functions and
 * tasks: a named block's `reg ON` or a generate block's `tri ON` shadows a module's
 * `localparam ON` there, so a name in both is read as no constant. A function's
 * `integer i` shadows nothing the latch walk reads (no always block is in a function):
 * a generate loop's `genvar i` stays one (gplgpu alt_mem_ddrx_rdata_path, `log2`).
 */
function variableNames(module: string): ReadonlySet<string> {
  const code = module.replace(SUBPROGRAM_BODY, ' ');
  // `logic [0:0][0:0] ON`: the packed ranges after the first stand before the names.
  const declared = [...code.matchAll(DECLARATION)].flatMap((m) => declaredNames(m[3].replace(/^\s*(?:\[[^\]]*\]\s*)+/, '')).map((d) => d.name));
  const others = [...code.matchAll(OTHER_DECLARATION)]
    .filter((m) => !/^(?:parameter|localparam)$/.test(wordBefore(code, m.index ?? 0)))
    .flatMap((m) => declaredNames(m[1].replace(DECLARATION_PREFIX, '')).map((d) => d.name));
  return new Set([...declared, ...others]);
}

/**
 * The constants no instance can change, with their value exactly as Verilog computes it
 * (`verilogExactValues.ts`): the module's local ones, and its parameters too when nothing
 * in the project overrides them (`parametersFixed`). Made of numbers and earlier such
 * constants (`localparam W = 8 * 2`, not `localparam W = N * 2` with `N` an overridable
 * parameter). One Verilog's width rules could change (`32'hffff_ffff + 32'd1`) has none,
 * and so has a name declared twice (two `generate` blocks may each declare their own
 * `ON`): the module-wide value would be the wrong one in the other block.
 */
export function verilogFixedConstants(code: string, parametersFixed = false): Bindings {
  return exactValues(unambiguous(parameterItems(code), code).filter((item) => item.local || parametersFixed));
}

const INTEGER = /\b(?:integer|genvar)\b([^;]*)/g;
const GENVAR = /\bgenvar\b([^;]*)/g;

/**
 * The names fixed when synthesis elaborates the module, whether or not the check knows
 * their value: its genvars (`genvar i, j;`, `for (genvar k = 0; …)`) and its parameters
 * and localparams.
 */
export function verilogElaborationNames(code: string): ReadonlySet<string> {
  const genvars = [...code.matchAll(GENVAR)].flatMap((m) => m[1].split(',').map((item) => /^\s*([A-Za-z_]\w*)/.exec(item)?.[1]));
  const parameters = parameterItems(code).map((p) => p.name);
  // A name a block also declares as a variable (`reg i` beside `genvar i`) may be the variable there.
  const variables = variableNames(code);
  return new Set([...genvars, ...parameters].filter((name): name is string => name !== undefined && !variables.has(name)));
}

/** The signals the module declares, ports included: what a value reads when it is no constant. */
export function verilogSignalNames(code: string): ReadonlySet<string> {
  const declared = [...code.matchAll(DECLARATION)].flatMap((m) => declaredNames(m[3]).map((d) => d.name));
  const integers = [...code.matchAll(INTEGER)].flatMap((m) => declaredNames(m[1]).map((d) => d.name));
  return new Set([...declared, ...integers]);
}

/** A declaration: its kind words, an optional range, and its names (with any initial values) up to the next declaration word. */
const DECLARATION = /\b(?:input|output|inout|reg|wire|logic)\b((?:\s+(?:reg|wire|logic|signed|unsigned))*)\s*(?:\[([^\]]*)\])?((?:(?!\b(?:input|output|inout|reg|wire|logic)\b)[^;()])*)/g;
const DECLARATION_WORD = /^(?:input|output|inout|reg|wire|logic|signed|unsigned)$/;

/** `7:0`, `N-1:0` with `N` known; undefined for anything else. */
export function rangeOf(range: string, constants: Bindings): BitRange | undefined {
  const [msb, lsb, ...more] = topLevelItems(range, ':');
  if (lsb === undefined || more.length > 0) return undefined;
  const [high, low] = [integerValue(msb, constants), integerValue(lsb, constants)];
  return high === undefined || low === undefined ? undefined : { msb: high, lsb: low };
}

/** `q`, `q [0:3]`, `q [0:3][0:1]`: a declared name and its unpacked ranges. */
const DECLARED_ITEM = /^\s*([A-Za-z_]\w*)\s*((?:\[[^\]]*\]\s*)*)(?:=[\s\S]*)?$/;
const rangesIn = (text: string): string[] => [...text.matchAll(/\[([^\]]*)\]/g)].map((r) => r[1]);

/** The bits of a vector of these ranges (`[3:0][7:0]` is 32), none when one is not known. */
function widthOf(ranges: readonly string[], constants: Bindings): number | undefined {
  let width = 1;
  for (const range of ranges) {
    const r = rangeOf(range, constants);
    if (r === undefined) return undefined;
    width *= Math.abs(r.msb - r.lsb) + 1;
  }
  return width;
}

/**
 * The module's arrays of vectors, each with the width of one word when known:
 * `wire [1:0] busword [0:3]` (`busword[0]` is 2 bits, not one), SystemVerilog's packed
 * `logic [3:0][7:0] bytes` (`bytes[i]` is 8). `reg [7:0] m [0:3][0:3]` is one too, `m[i]`
 * an array of no width here; `reg q [0:3]`, an array of bits, is none.
 */
export function verilogWordArrays(module: string, constants: Bindings = new Map()): WordArrays {
  // A function's own `reg [0:0] mem [1:0]` is no module array: the module's `mem` keeps its width.
  const code = module.replace(SUBPROGRAM_BODY, ' ');
  const vectors = [...code.matchAll(DECLARATION), ...code.matchAll(NET_DECLARATION)].flatMap((m) => wordsOf(m, constants));
  return new Map([...vectors, ...integerWords(code)]);
}

/** The other net kinds and SystemVerilog's `bit`, with `DECLARATION`'s groups: `tri [1:0] mem [0:1]`. */
const NET_DECLARATION = /\b(?:tri0|tri1|triand|trior|trireg|tri|wand|wor|supply0|supply1|uwire|bit)\b((?:\s+(?:signed|unsigned|vectored|scalared))*)\s*(?:\[([^\]]*)\])?([^;()]*)/g;
/** The variables of a width of their own: `integer` and SystemVerilog's `int` are 32 bits, `time` 64. */
const INTEGER_ARRAY = /\b(integer|time|int|shortint|longint|byte)\b([^;]*)/g;
const VARIABLE_WIDTH: Readonly<Record<string, number>> = { integer: 32, time: 64, int: 32, shortint: 16, longint: 64, byte: 8 };

/** The arrays of `integer`s, `time`s and the like (`integer mem [0:1]`: `mem[i]` is a 32-bit word). */
function integerWords(code: string): [string, number | undefined][] {
  return [...code.matchAll(INTEGER_ARRAY)]
    .filter((m) => !/^(?:parameter|localparam)$/.test(wordBefore(code, m.index ?? 0)))
    .flatMap((m) =>
      declaredItems(m[2].replace(DECLARATION_PREFIX, '')).flatMap(({ name, unpacked }): [string, number | undefined][] => {
        if (unpacked === 0) return [];
        return [[name, unpacked === 1 ? VARIABLE_WIDTH[m[1]] : undefined]];
      }),
    );
}

/** The arrays of vectors one declaration declares, each with its word's width. */
function wordsOf(m: RegExpMatchArray, constants: Bindings): [string, number | undefined][] {
  const morePacked = /^\s*(?:\[[^\]]*\]\s*)+/.exec(m[3])?.[0] ?? '';
  const packed = m[2] === undefined ? [] : [m[2], ...rangesIn(morePacked)];
  return declaredItems(m[3].slice(morePacked.length)).flatMap(({ name, unpacked }) => {
    const word = wordRanges(packed, unpacked);
    if (word === undefined) return [[name, undefined]];
    return word.length === 0 ? [] : [[name, widthOf(word, constants)]];
  });
}

/**
 * The ranges of what `name[i]` selects: after one unpacked range the packed vector; with none,
 * what the first packed range selects (empty for a plain vector: a bit); with more, an array.
 */
const wordRanges = (packed: readonly string[], unpacked: number): readonly string[] | undefined =>
  [packed.slice(1), packed][unpacked];

/** The names a declaration's list declares, each with how many unpacked ranges it has. */
function declaredItems(list: string): { readonly name: string; readonly unpacked: number }[] {
  const items: { name: string; unpacked: number }[] = [];
  for (const item of topLevelItems(list)) {
    const declared = DECLARED_ITEM.exec(item);
    if (!declared || DECLARATION_WORD.test(declared[1])) break;
    items.push({ name: declared[1], unpacked: rangesIn(declared[2]).length });
  }
  return items;
}

/** The ranges the module declares (`input sel` is bit 0, `input [N-1:0] sel` bits N-1 to 0), first declaration first. */
export function declaredRanges(code: string, constants: Bindings = verilogConstants(code)): (name: string) => BitRange | undefined {
  const ranges = new Map<string, BitRange>();
  for (const m of code.matchAll(DECLARATION)) {
    const packed = m[2] === undefined ? undefined : rangeOf(m[2], constants);
    for (const { name, unpacked } of declaredNames(m[3])) {
      const range = bitsOfDeclared({ scalar: m[2] === undefined, packed }, unpacked, constants);
      if (range && !ranges.has(name)) ranges.set(name, range);
    }
  }
  return (name) => ranges.get(name);
}

/**
 * The bits a declared name has: its packed range, or a scalar's bit 0. An array of single
 * bits (`reg q [7:-1]`) is indexed by its one unpacked range; an array of words
 * (`reg [7:0] ram [0:63]`) is indexed by word, so it has no bits here.
 */
function bitsOfDeclared({ scalar, packed }: { scalar: boolean; packed?: BitRange }, unpacked: string | undefined, constants: Bindings): BitRange | undefined {
  if (unpacked === undefined) return scalar ? { msb: 0, lsb: 0 } : packed;
  return scalar ? rangeOf(unpacked, constants) : undefined;
}

/** The names of one declaration, each with its unpacked range if it has one: `input a, b` declares both; `input a, input [1:0] b` starts another at `input`. */
function declaredNames(list: string): { name: string; unpacked?: string }[] {
  const names: { name: string; unpacked?: string }[] = [];
  for (const item of topLevelItems(list)) {
    // `q`, `q [7:0]` (an array of bits), `q = 4'd0` (with an initial value).
    const m = /^\s*([A-Za-z_]\w*)\s*(?:\[([^\]]*)\]\s*)?(?:=[\s\S]*)?$/.exec(item);
    if (!m || DECLARATION_WORD.test(m[1])) break;
    names.push({ name: m[1], unpacked: m[2] });
  }
  return names;
}
