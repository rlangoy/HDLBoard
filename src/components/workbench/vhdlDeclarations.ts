// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The objects a VHDL file declares and their types, found by pattern rather than
 * by parsing: enough for advice to say "`leds` has 8 bits" or "`value` is 0 to 3".
 * Signals, variables, constants, ports, generics, parameters and loop variables;
 * array, range, enumeration and subtype declarations. Comments are skipped.
 * Anything not understood gives `undefined`, never a guess. Pure.
 */

import { constantDifference, evaluateStatic, type StaticNames } from './staticInteger';
import { tokenizeVhdlLine } from './vhdlHighlight';
import { holdsDeclarations, regionsIn, type Region } from './vhdlScopes';

export type Direction = 'to' | 'downto';

/**
 * A range as written (`3 downto 0`), with its ends when they are static numbers,
 * else its length when that does not change with them (`i downto i - 3` has 4).
 */
export interface DeclaredRange {
  readonly text: string;
  readonly direction: Direction;
  readonly left?: number;
  readonly right?: number;
  readonly length?: number;
}

/** What advice needs to know of a type; `name` is as the student wrote it, `base` what a subtype is a subtype of. */
export type ObjectType =
  | { readonly kind: 'vector'; readonly name: string; readonly base?: string; readonly range?: DeclaredRange; readonly element?: string }
  | { readonly kind: 'number'; readonly name: string; readonly base?: string; readonly range?: DeclaredRange }
  | { readonly kind: 'enumeration'; readonly name: string; readonly literals: readonly string[] }
  | { readonly kind: 'scalar'; readonly name: string };

export type ObjectClass = 'signal' | 'variable' | 'constant' | 'alias' | 'port' | 'generic' | 'parameter' | 'loop';

/** Which way a port's values go: `in` is read by the design, `out` driven by it. */
export type PortMode = 'in' | 'out' | 'inout' | 'buffer' | 'linkage';

export interface DeclaredObject {
  readonly name: string;
  readonly objectClass: ObjectClass;
  /** A port's mode as written; `in`, VHDL's default, when none is. Absent on other objects. */
  readonly mode?: PortMode;
  /** 1-based. */
  readonly line: number;
  /** The subtype indication as written, spaces collapsed: `integer range 0 to 3`. */
  readonly typeText: string;
  /** The default or constant value as written, if any. */
  readonly initial?: string;
}

/** A parameter or port, in its list. */
export interface DeclaredFormal {
  readonly name: string;
  readonly mode: PortMode;
  /** The word in front of a `signal` or `variable` parameter: only a name of one fits it, no expression. */
  readonly written?: 'signal' | 'variable';
  /** 1-based. */
  readonly line: number;
  /** The line its declaration ends on. */
  readonly lastLine: number;
  readonly typeText: string;
}

/** What parameters or ports belong to: a function or procedure, or an entity or component. */
export interface InterfaceOwner {
  readonly kind: 'subprogram' | 'entity' | 'component';
  readonly name: string;
}

interface InterfaceList extends InterfaceOwner {
  readonly formals: readonly DeclaredFormal[];
}

export const INTEGER_HIGH = 2147483647;

/** The ends of a range in ascending order, when both are known. */
export function boundsOf(range: DeclaredRange | undefined): { readonly low: number; readonly high: number } | undefined {
  if (range?.left === undefined || range.right === undefined) return undefined;
  return { low: Math.min(range.left, range.right), high: Math.max(range.left, range.right) };
}

/** How many elements `left` to `right` has in `direction`; a null range has 0. */
function elementCount(direction: Direction, left: number, right: number): number {
  return Math.max(direction === 'downto' ? left - right + 1 : right - left + 1, 0);
}

/** How many elements a range has: `3 downto 0` has 4, and so does `i downto i - 3`. */
export function lengthOf(range: DeclaredRange | undefined): number | undefined {
  if (range?.left === undefined || range.right === undefined) return range?.length;
  return elementCount(range.direction, range.left, range.right);
}

/** Whether a slice leaves the vector it is of; undefined when an end of either is not known. */
export function isOutside(slice: DeclaredRange, declared: DeclaredRange): boolean | undefined {
  const inner = boundsOf(slice);
  const outer = boundsOf(declared);
  if (inner === undefined || outer === undefined) return undefined;
  return inner.low < outer.low || inner.high > outer.high;
}

/** How deep in parentheses `index` is in `text`. */
function depthAt(text: string, index: number): number {
  let depth = 0;
  for (const character of text.slice(0, index)) {
    if (character === '(') depth++;
    else if (character === ')') depth--;
  }
  return depth;
}

/** Whether an array's index constraint has a comma outside parentheses: `0 to 3, 0 to 3`. */
function hasManyDimensions(constraint: string): boolean {
  return [...constraint.matchAll(/,/g)].some((comma) => depthAt(constraint, comma.index) === 0);
}

/** `left downto right`, split at its one `to` or `downto` outside parentheses: `x(9 downto 0)'length downto 4` at the second. */
export function rangeParts(written: string): { readonly left: string; readonly direction: Direction; readonly right: string } | undefined {
  const words = [...written.matchAll(DIRECTION_WORD)].filter((word) => depthAt(written, word.index) === 0);
  if (words.length !== 1) return undefined;
  const [word] = words;
  const left = written.slice(0, word.index).trim();
  const right = written.slice(word.index + word[0].length).trim();
  return left && right ? { left, direction: word[0].toLowerCase() as Direction, right } : undefined;
}

/** Stands for every generic when a `generic map` sets generics by position. */
const BY_POSITION = '';
const GENERIC_MAP = /\bgeneric\s+map\s*\(/gi;
const NAMED_ASSOCIATION = /^\s*(?<formal>\w+)\s*=>/;

/**
 * The generics some instance in the project sets (`generic map (WIDTH => 6)`):
 * their defaults are not their values. A map by position may set any of them.
 */
export class GenericsSetByInstances {
  private readonly names = new Set<string>();

  constructor(contents: readonly string[]) {
    for (const content of contents) {
      const code = codeOf(content.split('\n'));
      for (const match of code.matchAll(GENERIC_MAP)) this.read(code, match.index + match[0].length);
    }
  }

  sets(generic: string): boolean {
    return this.names.has(BY_POSITION) || this.names.has(generic.toLowerCase());
  }

  /** The associations of the map whose list starts at `open`, split at its top-level commas. */
  private read(code: string, open: number): void {
    let depth = 0;
    let start = open;
    for (let i = open; i < code.length && depth >= 0; i++) {
      const char = code[i];
      const ends = (char === ',' && depth === 0) || (char === ')' && depth === 0);
      if (ends) {
        this.names.add(NAMED_ASSOCIATION.exec(code.slice(start, i))?.groups?.formal.toLowerCase() ?? BY_POSITION);
        start = i + 1;
      }
      if (char === '(') depth++;
      else if (char === ')') depth--;
    }
  }
}

const NO_GENERICS_SET = new GenericsSetByInstances([]);

const VECTOR_TYPES: ReadonlySet<string> = new Set([
  'std_logic_vector', 'std_ulogic_vector', 'bit_vector', 'unsigned', 'signed', 'string', 'boolean_vector', 'integer_vector',
]);

const PREDEFINED_RANGES: Readonly<Record<string, string | undefined>> = {
  integer: undefined,
  natural: `0 to ${INTEGER_HIGH}`,
  positive: `1 to ${INTEGER_HIGH}`,
};

const MODE_WORDS = /^(?<mode>in|out|inout|buffer|linkage)\s+/i;
/** What a port without a mode word is. */
const DEFAULT_PORT_MODE: PortMode = 'in';
/** As `isRangeText` reads one: `to` and `downto` are words, also next to a parenthesis (`3 downto(0)`). */
const DIRECTION_WORD = /\b(?:to|downto)\b/gi;
/** `x'range`, also of its first dimension, `x'range(1)`: the one a vector has. */
const RANGE_ATTRIBUTE = /^(?<name>\w+)\s*'\s*(?<attribute>range|reverse_range)\s*(?:\(\s*1\s*\))?$/i;
/** `natural range 0 to 7` in a loop or an index constraint: the type in front adds nothing. */
const TYPE_BEFORE_RANGE = /^\w+\s+range\s+/i;
/** `name`, an index or range constraint, then a `range` constraint: `integer range 0 to 3`. */
const SUBTYPE_INDICATION = /^(?<base>\w+)\s*(?:\((?<constraint>.*)\))?\s*(?:range\s+(?<range>.*))?$/is;

const OBJECT_DECLARATION = /\b(?<objectClass>signal|variable|constant)\s+(?<names>\w+(?:\s*,\s*\w+)*)\s*:(?!=)/gi;
/** `alias low : std_logic_vector(3 downto 0) is SW(3 downto 0);`: its own type, when it has one, hides an outer name's. */
const ALIAS = /\balias\s+(?<name>\w+)\s*(?::(?!=)(?<indication>[^;]*?))?\s+is\b/gi;
const INTERFACE_LIST = /\b(?:(?<list>port|generic)\s*\(|(?:function|procedure)\s+(?<subprogram>\w+)\s*\()/gi;
const INTERFACE_ITEM = /^\s*(?:(?:(?<named>signal|variable)|constant|file)\s+)?(?<names>\w+(?:\s*,\s*\w+)*)\s*:(?!=)(?<rest>[\s\S]*)$/i;
/** The unit a `port (` belongs to is the last one declared before it. */
const UNIT_WITH_PORTS = /\b(?<kind>entity|component)\s+(?<unit>\w+)\s+(?:is\b|(?=generic\b|port\b))/gi;
/** An operator is declared as `function "+"`. */
const FUNCTION = /\bfunction\s+(?<name>\w+|"[^"]+")/gi;
const SEQUENTIAL_KINDS: ReadonlySet<Region['kind']> = new Set(['process', 'subprogram']);
const LOOP_PARAMETER = /\bfor\s+(?<name>\w+)\s+in\s+(?<range>[^;]+?)\s+(?<statement>loop|generate)\b/gi;
const ARRAY_TYPE = /\btype\s+(?<name>\w+)\s+is\s+array\s*\((?<range>[^;]*?)\)\s*of\s+(?<element>[^;]+);/gi;
const ENUMERATION_TYPE = /\btype\s+(?<name>\w+)\s+is\s+\((?<literals>[^;]*?)\)\s*;/gi;
const RANGE_TYPE = /\btype\s+(?<name>\w+)\s+is\s+range\s+(?<range>[^;]+);/gi;
const SUBTYPE = /\bsubtype\s+(?<name>\w+)\s+is\s+(?<indication>[^;]+);/gi;
/** The lines, 1-based and inclusive, from which a declaration can be seen. */
interface Scope {
  readonly first: number;
  readonly last: number;
}

/** A declared type or subtype, before it is resolved. */
type TypeDeclaration =
  | { readonly kind: 'array'; readonly range: string; readonly element: string }
  | { readonly kind: 'enumeration'; readonly literals: readonly string[] }
  | { readonly kind: 'range'; readonly range: string }
  | { readonly kind: 'subtype'; readonly indication: string };

/** Subtypes of subtypes are followed this deep, so a cycle cannot hang the advice. */
const MAX_TYPE_DEPTH = 8;
/** Constants defined by other constants are followed this deep, for the same reason. */
const MAX_NESTING = 16;

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function namesIn(list: string): string[] {
  return list.split(',').map((name) => name.trim());
}

/** The file as one text, each comment blanked so that every offset stays where it was. */
function codeOf(lines: readonly string[]): string {
  const withoutComment = (line: string) =>
    tokenizeVhdlLine(line).map(({ text, type }) => (type === 'comment' ? ' '.repeat(text.length) : text)).join('');
  return lines.map(withoutComment).join('\n');
}

/**
 * The text from `start` to the end of a subtype indication: a `;` or `:=` outside
 * parentheses, or the `)` that closes the list it is in.
 */
function readUntilEnd(code: string, start: number): string {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const char = code[i];
    if (char === '(') depth++;
    else if (char === ')' && --depth < 0) return code.slice(start, i);
    else if (depth === 0 && (char === ';' || code.startsWith(':=', i))) return code.slice(start, i);
  }
  return code.slice(start);
}

/** The items of the parenthesised list that starts after `open`, split at its top-level `;`. */
function listItems(code: string, open: number): { readonly text: string; readonly start: number }[] {
  const items: { text: string; start: number }[] = [];
  let depth = 0;
  let itemStart = open;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (char === '(') depth++;
    else if (char === ')' && --depth < 0) {
      items.push({ text: code.slice(itemStart, i), start: itemStart });
      return items;
    } else if (char === ';' && depth === 0) {
      items.push({ text: code.slice(itemStart, i), start: itemStart });
      itemStart = i + 1;
    }
  }
  return items;
}

/** `in std_logic := '0'` → the subtype and the default. */
function subtypeAndDefault(text: string): { readonly typeText: string; readonly initial?: string } {
  const assignment = text.indexOf(':=');
  const indication = assignment < 0 ? text : text.slice(0, assignment);
  const typeText = collapse(indication).replace(MODE_WORDS, '');
  return assignment < 0 ? { typeText } : { typeText, initial: collapse(text.slice(assignment + 2)) };
}

/** `out std_logic` → `out`; a port written without a mode is `in`. */
function portModeOf(text: string): PortMode {
  const written = MODE_WORDS.exec(collapse(text))?.groups?.mode.toLowerCase() as PortMode | undefined;
  return written ?? DEFAULT_PORT_MODE;
}

/** Where each line starts in the text the lines make, joined by newlines. */
function lineStartsOf(lines: readonly string[]): number[] {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
}

/** Every declaration of one file, read once; answers questions about names in it. */
export class VhdlDeclarations {
  private readonly code: string;
  private readonly lineStarts: readonly number[];
  private readonly objects: DeclaredObject[] = [];
  private readonly types = new Map<string, TypeDeclaration>();
  private readonly interfaces: InterfaceList[] = [];
  /** Where a declaration inside a process, subprogram, loop or generate can be seen; the rest are seen everywhere. */
  private readonly scopes = new Map<DeclaredObject, Scope>();
  private readonly regions: readonly Region[];
  /** How deep `valueOf` is in constants naming constants: `constant A : integer := A + 1` must end. */
  private nesting = 0;

  /** `genericsSet`: generics whose default is not their value, because an instance sets them. */
  constructor(
    lines: readonly string[],
    private readonly genericsSet: GenericsSetByInstances = NO_GENERICS_SET,
  ) {
    this.code = codeOf(lines);
    this.lineStarts = lineStartsOf(lines);
    this.regions = regionsIn(lines);
    this.readObjects();
    this.readAliases();
    this.readInterfaceLists();
    this.readLoopParameters();
    this.readTypes();
  }

  /**
   * The declaration of `name` that `line` sees: the nearest one above it, else the
   * first in the file. One inside a process, subprogram, loop or generate that
   * `line` is not in is not seen.
   */
  objectAt(name: string, line: number): DeclaredObject | undefined {
    const same = this.objectsSeenFrom(line).filter((object) => object.name.toLowerCase() === name.toLowerCase());
    const above = same.filter((object) => object.line <= line).sort((a, b) => b.line - a.line);
    return above[0] ?? same.sort((a, b) => a.line - b.line)[0];
  }

  /** Every declaration but those inside a process, subprogram, component, loop or generate that `line` is not in. */
  objectsSeenFrom(line: number): DeclaredObject[] {
    return this.objects.filter((object) => {
      const scope = this.scopes.get(object);
      return scope === undefined || (scope.first <= line && line <= scope.last);
    });
  }

  /** Whether the file has a function of its own by this name: a call of it may not be the library's. */
  declaresFunction(name: string): boolean {
    return [...this.code.matchAll(FUNCTION)].some((match) => match.groups?.name.toLowerCase() === name.toLowerCase());
  }

  /** Whether the file gives `operator`, such as `+`, a meaning of its own, for some type. */
  declaresOperator(operator: string): boolean {
    return this.declaresFunction(`"${operator}"`);
  }

  /** Whether the file declares a type or subtype by this name: `SW(low_bits)` is then a slice, not an index. */
  declaresType(name: string): boolean {
    return this.types.has(name.trim().toLowerCase());
  }

  /** Whether `line` is in a process or a subprogram, whose statements run one after the other, and maybe never. */
  isSequential(line: number): boolean {
    const isAround = (region: Region) => {
      const { first, last } = this.scopeOf(region);
      return first <= line && line <= last;
    };
    return this.regions.some((region) => SEQUENTIAL_KINDS.has(region.kind) && isAround(region));
  }

  /** The objects whose declaration starts on 1-based `line`. */
  declaredOn(line: number): DeclaredObject[] {
    return this.objects.filter((object) => object.line === line);
  }

  /** The port `name` of the entity declared on `entityLine`: the first port by that name after it. */
  portAfter(entityLine: number, name: string): DeclaredObject | undefined {
    const ports = this.objects.filter((o) => o.objectClass === 'port' && o.line >= entityLine && o.name.toLowerCase() === name.toLowerCase());
    return ports.sort((a, b) => a.line - b.line)[0];
  }

  /** The parameters or ports of everything declared by this name, in order: a function has its declaration and its body. */
  interfacesOf({ kind, name }: InterfaceOwner): (readonly DeclaredFormal[])[] {
    const isOwner = (list: InterfaceList) => list.kind === kind && list.name.toLowerCase() === name.toLowerCase();
    return this.interfaces.filter(isOwner).map((list) => list.formals);
  }

  /** The type of the object `name` that `line` sees. */
  typeAt(name: string, line: number): ObjectType | undefined {
    const object = this.objectAt(name, line);
    if (object === undefined) return undefined;
    return object.objectClass === 'loop' ? this.loopType(object, line) : this.typeOf(object.typeText, line);
  }

  /** A static integer expression's value (`N - 1`), with the file's constants and generics. */
  valueOf(expression: string, line: number): number | undefined {
    return this.nested(() => evaluateStatic(expression, this.staticNames(line)));
  }

  /** Runs one evaluation, unless constants naming constants have gone too deep. */
  private nested<T>(evaluation: () => T | undefined): T | undefined {
    if (this.nesting > MAX_NESTING) return undefined;
    this.nesting++;
    try {
      return evaluation();
    } finally {
      this.nesting--;
    }
  }

  private staticNames(line: number): StaticNames {
    return {
      constant: (name) => this.constantValue(name, line),
      attribute: (name, attribute) => this.attributeValue(name, attribute, line),
    };
  }

  /** A signal, variable, port, parameter or loop variable: a name whose value changes while the design runs. */
  private changes(name: string, line: number): boolean {
    const objectClass = this.objectAt(name, line)?.objectClass;
    return objectClass !== undefined && objectClass !== 'constant' && objectClass !== 'generic';
  }

  /** `left - right` when algebra proves it the same whatever the changing names hold (staticInteger.ts). */
  constantDifference(left: string, right: string, line: number): number | undefined {
    const names = { ...this.staticNames(line), changes: (name: string) => this.changes(name, line) };
    return this.nested(() => constantDifference(left, right, names));
  }

  /** `3 downto 0`, `x'range`, `natural range 0 to 7`; undefined for `natural range <>`. */
  rangeOf(text: string, line: number): DeclaredRange | undefined {
    const written = collapse(text).replace(TYPE_BEFORE_RANGE, '');
    const attribute = RANGE_ATTRIBUTE.exec(written)?.groups;
    // Two declarations may name each other's range, when a nearer name hides the one VHDL means.
    if (attribute) return this.nested(() => this.rangeAttribute(attribute.name, attribute.attribute.toLowerCase(), line));
    const parts = rangeParts(written);
    if (parts === undefined) return undefined;
    const { direction } = parts;
    const left = this.valueOf(parts.left, line);
    const right = this.valueOf(parts.right, line);
    if (left !== undefined && right !== undefined) return { text: written, direction, left, right };
    const difference = this.constantDifference(parts.left, parts.right, line);
    const length = difference === undefined ? undefined : elementCount(direction, difference, 0);
    return { text: written, direction, left, right, length };
  }

  /** What a subtype indication (`std_logic_vector(7 downto 0)`, `digit_t`) stands for. */
  typeOf(indication: string, line: number, depth = 0): ObjectType | undefined {
    const parts = SUBTYPE_INDICATION.exec(collapse(indication))?.groups;
    if (parts === undefined || depth > MAX_TYPE_DEPTH) return undefined;
    const { base, constraint, range } = parts;
    const constrained = (fallback?: DeclaredRange) => this.constraintRange(constraint ?? range, line) ?? fallback;
    const lower = base.toLowerCase();
    if (VECTOR_TYPES.has(lower)) return { kind: 'vector', name: base, range: constrained() };
    if (lower in PREDEFINED_RANGES) {
      const own = PREDEFINED_RANGES[lower];
      return { kind: 'number', name: base, range: constrained(own === undefined ? undefined : this.rangeOf(own, line)) };
    }
    const declared = this.types.get(lower);
    return declared === undefined ? { kind: 'scalar', name: base } : this.declaredType(base, declared, constrained, line, depth);
  }

  private declaredType(
    name: string,
    declared: TypeDeclaration,
    constrained: (fallback?: DeclaredRange) => DeclaredRange | undefined,
    line: number,
    depth: number,
  ): ObjectType | undefined {
    switch (declared.kind) {
      case 'array':
        return { kind: 'vector', name, range: constrained(this.constraintRange(declared.range, line)), element: declared.element };
      case 'enumeration':
        return { kind: 'enumeration', name, literals: declared.literals };
      case 'range':
        return { kind: 'number', name, range: constrained(this.rangeOf(declared.range, line)) };
      case 'subtype': {
        const resolved = this.typeOf(declared.indication, line, depth + 1);
        if (resolved === undefined || resolved.kind === 'enumeration' || resolved.kind === 'scalar') return resolved;
        return { ...resolved, name, base: resolved.base ?? resolved.name, range: constrained(resolved.range) };
      }
    }
  }

  /** The range in `(7 downto 0)` or after `range`; an index constraint with a comma has none. */
  private constraintRange(text: string | undefined, line: number): DeclaredRange | undefined {
    return text === undefined || text.includes(',') ? undefined : this.rangeOf(text, line);
  }

  private loopType(object: DeclaredObject, line: number): ObjectType {
    return { kind: 'number', name: 'integer', range: this.rangeOf(object.typeText, line) };
  }

  private rangeAttribute(name: string, attribute: string, line: number): DeclaredRange | undefined {
    const type = this.typeAt(name, line);
    const range = type?.kind === 'vector' || type?.kind === 'number' ? type.range : undefined;
    if (range === undefined || attribute === 'range') return range;
    const direction: Direction = range.direction === 'to' ? 'downto' : 'to';
    return { text: `${name}'reverse_range`, direction, left: range.right, right: range.left };
  }

  /** A constant's value, or a generic's default when no instance sets that generic. */
  private constantValue(name: string, line: number): number | undefined {
    const object = this.objectAt(name, line);
    const isGenericWithKnownValue = object?.objectClass === 'generic' && !this.genericsSet.sets(object.name);
    const isConstant = object?.objectClass === 'constant' || isGenericWithKnownValue;
    return isConstant && object?.initial !== undefined ? this.valueOf(object.initial, object.line) : undefined;
  }

  private attributeValue(name: string, attribute: string, line: number): number | undefined {
    if (name.toLowerCase() === 'integer' && attribute === 'high') return INTEGER_HIGH;
    const type = this.typeAt(name, line);
    const range = type?.kind === 'vector' || type?.kind === 'number' ? type.range : undefined;
    const bounds = boundsOf(range);
    const values: Readonly<Record<string, number | undefined>> = {
      length: lengthOf(range),
      high: bounds?.high,
      low: bounds?.low,
      left: range?.left,
      right: range?.right,
    };
    return values[attribute];
  }

  private lineAt(offset: number): number {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  }

  private scopeOf(region: Region): Scope {
    return { first: this.lineAt(region.start), last: this.lineAt(region.end) };
  }

  /** The innermost process, subprogram, generate or block around `offset`: where a declaration there is seen. */
  private scopeAround(offset: number): Scope | undefined {
    const around = this.regions.filter((r) => holdsDeclarations(r) && r.start <= offset && offset < r.end);
    const innermost = around.sort((a, b) => b.start - a.start)[0];
    return innermost && this.scopeOf(innermost);
  }

  private push(object: DeclaredObject, scope: Scope | undefined): void {
    this.objects.push(object);
    if (scope !== undefined) this.scopes.set(object, scope);
  }

  private add(names: string, objectClass: ObjectClass, offset: number, text: string): void {
    const { typeText, initial } = subtypeAndDefault(text);
    const scope = this.scopeAround(offset);
    const mode = objectClass === 'port' ? { mode: portModeOf(text) } : {};
    for (const name of namesIn(names)) this.push({ name, objectClass, line: this.lineAt(offset), typeText, initial, ...mode }, scope);
  }

  private readObjects(): void {
    for (const match of this.code.matchAll(OBJECT_DECLARATION)) {
      const { objectClass, names } = match.groups ?? {};
      const end = match.index + match[0].length;
      const indication = readUntilEnd(this.code, end);
      const assignment = end + indication.length;
      const initial = this.code.startsWith(':=', assignment) ? `:=${readUntilEnd(this.code, assignment + 2)}` : '';
      this.add(names, objectClass.toLowerCase() as ObjectClass, match.index, `${indication}${initial}`);
    }
  }

  private readAliases(): void {
    for (const match of this.code.matchAll(ALIAS)) this.add(match.groups?.name ?? '', 'alias', match.index, match.groups?.indication ?? '');
  }

  private readInterfaceLists(): void {
    for (const match of this.code.matchAll(INTERFACE_LIST)) {
      const list = match.groups?.list?.toLowerCase();
      const objectClass: ObjectClass = list === 'port' ? 'port' : list === 'generic' ? 'generic' : 'parameter';
      const formals: DeclaredFormal[] = [];
      let isRead = true;
      for (const item of listItems(this.code, match.index + match[0].length)) {
        const parts = INTERFACE_ITEM.exec(item.text)?.groups;
        if (!parts) {
          isRead = false;
          continue;
        }
        const start = item.start + item.text.indexOf(parts.names);
        this.add(parts.names, objectClass, start, parts.rest);
        formals.push(...this.formalsOf(parts, { start, end: item.start + item.text.trimEnd().length }));
      }
      // Without one item, such as `/* inputs */ a : in bit`, the others would be at another place in the list.
      if (isRead) this.keepInterface(objectClass, match, formals);
    }
  }

  private formalsOf({ names, rest, named }: Readonly<Record<string, string | undefined>>, { start, end }: { readonly start: number; readonly end: number }): DeclaredFormal[] {
    const { typeText } = subtypeAndDefault(rest ?? '');
    const formal = { mode: portModeOf(rest ?? ''), written: named?.toLowerCase() as DeclaredFormal['written'], line: this.lineAt(start), lastLine: this.lineAt(end), typeText };
    return namesIn(names ?? '').map((name) => ({ name, ...formal }));
  }

  private keepInterface(objectClass: ObjectClass, { index, groups }: RegExpExecArray, formals: readonly DeclaredFormal[]): void {
    if (groups?.subprogram !== undefined) this.interfaces.push({ kind: 'subprogram', name: groups.subprogram, formals });
    if (objectClass !== 'port') return;
    const unit = [...this.code.slice(0, index).matchAll(UNIT_WITH_PORTS)].pop()?.groups;
    if (unit !== undefined) this.interfaces.push({ kind: unit.kind.toLowerCase() === 'entity' ? 'entity' : 'component', name: unit.unit, formals });
  }

  private readLoopParameters(): void {
    for (const match of this.code.matchAll(LOOP_PARAMETER)) {
      const { name, range, statement } = match.groups ?? {};
      // The loop or generate that `for i in 0 to 3 loop` opens: `i` is seen only in it.
      const opener = match.index + match[0].length - statement.length;
      const region = this.regions.find((r) => r.start === opener);
      this.push({ name, objectClass: 'loop', line: this.lineAt(match.index), typeText: collapse(range) }, region && this.scopeOf(region));
    }
  }

  private readTypes(): void {
    const declare = (name: string, declaration: TypeDeclaration) => this.types.set(name.toLowerCase(), declaration);
    // `array (0 to 3, 0 to 3) of std_logic` is no vector, one index picks no bit of it: its type is not known.
    const vectorTypes = [...this.code.matchAll(ARRAY_TYPE)].filter(({ groups }) => !hasManyDimensions(groups?.range ?? ''));
    for (const { groups } of vectorTypes) {
      if (groups) declare(groups.name, { kind: 'array', range: groups.range, element: collapse(groups.element) });
    }
    for (const { groups } of this.code.matchAll(ENUMERATION_TYPE)) {
      if (groups) declare(groups.name, { kind: 'enumeration', literals: namesIn(groups.literals) });
    }
    for (const { groups } of this.code.matchAll(RANGE_TYPE)) {
      if (groups) declare(groups.name, { kind: 'range', range: groups.range });
    }
    for (const { groups } of this.code.matchAll(SUBTYPE)) {
      if (groups) declare(groups.name, { kind: 'subtype', indication: groups.indication });
    }
  }
}
