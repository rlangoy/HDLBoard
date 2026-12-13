// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The type of a VHDL value, worked out from its operands up: `bv ror 1` is a
 * `bit_vector`, `sw and bv` has no type, for no `and` takes the two. The operators
 * are those std, std_logic_1164 and numeric_std declare, measured on GHDL 6.0.0 for
 * every pair of types (docs/editor_diagnostics_range_and_type_advice.md § 1.3).
 * Anything not known for certain gives `undefined`. Pure.
 */

import type { VhdlDeclarations } from './vhdlDeclarations';
import { isRangeText, namedParts, splitTopLevel, widthOf, withoutOuterParentheses, type NamedPart } from './vhdlExpression';
import { elementOf, NUMERIC_FAMILIES, ONE_BIT_FAMILIES, standardFamily, VECTOR_FAMILIES, type Family } from './typeFamilies';
import {
  LOGICAL_OPERATORS,
  MULTIPLYING_OPERATORS,
  parseOperations,
  RELATIONAL_OPERATORS,
  SHIFT_OPERATORS,
  type Expression,
} from './vhdlOperations';

/** A literal takes its type from what is next to it: `"01"` and `'1'` may be bits or std_logic. */
export type Literal = 'string literal' | 'character literal';

export interface ValueType {
  readonly family: Family | Literal;
  /** How many bits, when known; 1 for a single bit. */
  readonly bits?: number;
  /**
   * The type comes from what the value is used for. A function's parameter gives
   * one; a cast does not, so `unsigned(a & b)` is an error when the design also has
   * an array of vectors, which `a & b` may be.
   */
  readonly needsContext?: boolean;
}

/** Where a value is: what its names mean there. */
export interface ValuePlace {
  readonly line: number;
  readonly declarations: VhdlDeclarations;
}

function isVector({ family }: ValueType): boolean {
  return VECTOR_FAMILIES.has(family as Family);
}

function isNumeric({ family }: ValueType): boolean {
  return NUMERIC_FAMILIES.has(family as Family);
}

function isOneBit({ family }: ValueType): boolean {
  return ONE_BIT_FAMILIES.has(family as Family);
}

/** Whether a value has a type of its own, as a literal does not. */
export function isFamily(family: ValueType['family']): family is Family {
  return family !== 'string literal' && family !== 'character literal';
}

/** Whether the value is a `wanted`, or a string literal that becomes one where it is used. */
export function canBe(type: ValueType | undefined, wanted: Family): boolean {
  return type?.family === wanted || (type?.family === 'string literal' && VECTOR_FAMILIES.has(wanted));
}

/** True unless the two are known to have different numbers of bits. */
export function mayHaveSameBits(a: number | undefined, b: number | undefined): boolean {
  return a === undefined || b === undefined || a === b;
}

// ------------------------------------------------------------ operators

/** The type an operator gives; undefined when it does not take these operands. */
type BinaryRule = (left: ValueType, right: ValueType) => ValueType | undefined;

/** Either order: `rule` is tried with the operands as they are, then swapped. */
function eitherOrder(rule: BinaryRule): BinaryRule {
  return (left, right) => rule(left, right) ?? rule(right, left);
}

/** A vector, a single bit or a boolean: what `not`, `and` and the other logical operators are for. */
function hasLogicalOperators(operand: ValueType): boolean {
  return isVector(operand) || isOneBit(operand) || operand.family === 'boolean';
}

/** `a and b`, and VHDL-2008's `a and enable`: a vector with a single bit. */
const logical = eitherOrder((left, right) => {
  if (isVector(left) && right.family === elementOf(left.family as Family)) return left;
  if (!hasLogicalOperators(left) || left.family !== right.family) return undefined;
  return mayHaveSameBits(left.bits, right.bits) ? { family: left.family, bits: left.bits ?? right.bits } : undefined;
});

/** The shifts std_logic_1164 does not declare for std_logic_vector. */
const ARITHMETIC_SHIFTS: ReadonlySet<string> = new Set(['sla', 'sra']);

/** A shifted literal (`"0001" rol n`) still takes its type from what it is used for, which may be a std_logic_vector. */
function shift(operator: string, value: ValueType, count: ValueType): ValueType | undefined {
  const isLiteral = value.family === 'string literal';
  const isMissing = (value.family === 'logicVector' || isLiteral) && ARITHMETIC_SHIFTS.has(operator);
  return (isVector(value) || isLiteral) && count.family === 'integer' && !isMissing ? value : undefined;
}

function combinedBits(left: ValueType, right: ValueType, combine: (a: number, b: number) => number): number | undefined {
  return left.bits === undefined || right.bits === undefined ? undefined : combine(left.bits, right.bits);
}

/** `a & b`: each is the vector, or one element of it. */
const concatenation: BinaryRule = (left, right) => {
  const vector = [left, right].find(isVector)?.family ?? VECTOR_OF_BIT[left.family];
  if (vector === undefined) return undefined;
  const fits = ({ family }: ValueType) => family === vector || family === elementOf(vector as Family);
  return fits(left) && fits(right) ? { family: vector, bits: combinedBits(left, right, (a, b) => a + b) } : undefined;
};

/** `count + 1`, `count + carry`: the longest vector's number of bits; a number or a single bit adds none. */
const adding = eitherOrder((left, right) => {
  if (left.family === 'integer' && right.family === 'integer') return left;
  if (!isNumeric(left)) return undefined;
  if (right.family === 'integer' || right.family === 'logic') return left;
  return right.family === left.family ? { family: left.family, bits: combinedBits(left, right, Math.max) } : undefined;
});

/** numeric_std gives `*` both operands' bits, `/` the left one's, `mod` and `rem` the right one's. */
const MULTIPLYING_BITS: Readonly<Record<string, (left: number, right: number) => number>> = {
  '*': (left, right) => left + right,
  '/': (left) => left,
  mod: (_, right) => right,
  rem: (_, right) => right,
};

/** A number is first made as long as the vector next to it. */
function multiplying(operator: string, left: ValueType, right: ValueType): ValueType | undefined {
  const bothIntegers = left.family === 'integer' && right.family === 'integer';
  if (bothIntegers) return left;
  const vector = left.family === 'integer' ? right : left;
  const takes = ({ family }: ValueType) => family === vector.family || family === 'integer';
  if (!isNumeric(vector) || !takes(left) || !takes(right)) return undefined;
  const sized = (operand: ValueType) => (operand.family === 'integer' ? vector : operand);
  return { family: vector.family, bits: combinedBits(sized(left), sized(right), MULTIPLYING_BITS[operator]) };
}

/**
 * `a = b`, `count < 5`: two values of one type, or numeric_std's `unsigned` or
 * `signed` with an `integer`. A literal on both sides has no type to take.
 */
const relation = eitherOrder((left, right) => {
  const isSameType = left.family === right.family && isFamily(left.family);
  const isNumberWithVector = isNumeric(left) && right.family === 'integer';
  return isSameType || isNumberWithVector ? { family: 'boolean' } : undefined;
});

const VECTOR_OF_BIT: Readonly<Partial<Record<ValueType['family'], Family>>> = { logic: 'logicVector', bit: 'bitVector' };

/** `value` as the type its neighbour gives it, when it is a literal. */
function readAs(value: ValueType, neighbour: ValueType): ValueType {
  if (value.family === 'string literal') {
    const family = isVector(neighbour) ? neighbour.family : VECTOR_OF_BIT[neighbour.family];
    return family === undefined ? value : { ...value, family };
  }
  if (value.family === 'character literal') {
    const family = isOneBit(neighbour) ? neighbour.family : elementOf(neighbour.family as Family);
    return family === undefined ? value : { ...value, family };
  }
  return value;
}

function binaryResult(operator: string, left: ValueType, right: ValueType): ValueType | undefined {
  if (RELATIONAL_OPERATORS.has(operator)) return relation(left, right);
  if (LOGICAL_OPERATORS.has(operator)) return logical(left, right);
  if (SHIFT_OPERATORS.has(operator)) return shift(operator, left, right);
  if (MULTIPLYING_OPERATORS.has(operator)) return multiplying(operator, left, right);
  return operator === '&' ? concatenation(left, right) : adding(left, right);
}

function binaryType(operator: string, writtenLeft: ValueType, writtenRight: ValueType): ValueType | undefined {
  const left = readAs(writtenLeft, writtenRight);
  const right = readAs(writtenRight, writtenLeft);
  const result = binaryResult(operator, left, right);
  // One vector that has its own type is enough to give the others theirs.
  const vectors = [left, right].filter((operand) => isVector(operand) || operand.family === 'string literal');
  const needsContext = operator === '&' || (vectors.length > 0 && vectors.every((vector) => vector.needsContext));
  // A comparison is a `boolean` wherever it is.
  return result && (RELATIONAL_OPERATORS.has(operator) ? result : { ...result, needsContext });
}

/** Not `-1`: numeric_std's `unsigned` takes no negative number, and only a run would tell. */
function unaryType(operator: string, operand: ValueType): ValueType | undefined {
  const isDeclared = operator === 'not' ? hasLogicalOperators(operand) : operand.family === 'signed';
  return isDeclared ? operand : undefined;
}

// ------------------------------------------------------------ calls

/** A function that takes one value of these types (and maybe a width) and gives `result`, or the type it took. */
interface KnownFunction {
  readonly takes: ReadonlySet<ValueType['family']>;
  readonly result?: Family;
  /** Its second argument is the result's number of bits. */
  readonly sized?: boolean;
  /** A type's name used as a function. */
  readonly isCast?: boolean;
}

function castTo(result: Family): KnownFunction {
  return { takes: new Set(['logicVector', 'unsigned', 'signed']), result, isCast: true };
}

const NUMBER: KnownFunction['takes'] = new Set(['integer']);
const SHIFT_FUNCTION: KnownFunction = { takes: NUMERIC_FAMILIES };

const FUNCTIONS: Readonly<Record<string, KnownFunction | undefined>> = {
  std_logic_vector: castTo('logicVector'),
  std_ulogic_vector: castTo('logicVector'),
  unsigned: castTo('unsigned'),
  signed: castTo('signed'),
  to_stdlogicvector: { takes: new Set(['bitVector']), result: 'logicVector' },
  to_bitvector: { takes: new Set(['logicVector']), result: 'bitVector' },
  to_stdulogic: { takes: new Set(['bit']), result: 'logic' },
  to_bit: { takes: new Set(['logic']), result: 'bit' },
  to_integer: { takes: NUMERIC_FAMILIES, result: 'integer' },
  to_unsigned: { takes: NUMBER, result: 'unsigned', sized: true },
  to_signed: { takes: NUMBER, result: 'signed', sized: true },
  resize: { takes: NUMERIC_FAMILIES, sized: true },
  shift_left: SHIFT_FUNCTION,
  shift_right: SHIFT_FUNCTION,
  rotate_left: SHIFT_FUNCTION,
  rotate_right: SHIFT_FUNCTION,
};

function callType(fn: KnownFunction, [argument, second = '']: readonly string[], place: ValuePlace): ValueType | undefined {
  const taken = typeOfValue(argument, place);
  if (taken === undefined || !fn.takes.has(taken.family) || (fn.isCast && taken.needsContext)) return undefined;
  const family = fn.result ?? taken.family;
  return { family, bits: fn.sized ? place.declarations.valueOf(second, place.line) : taken.bits };
}

// ------------------------------------------------------------ operands

const STRING_LITERAL = /^[box]?"/i;
const CHARACTER_LITERAL = /^'.'$/;
const WHOLE_NUMBER = /^\d/;

function literalType(text: string, { line, declarations }: ValuePlace): ValueType | undefined {
  if (STRING_LITERAL.test(text)) return { family: 'string literal', bits: widthOf(text, line, declarations), needsContext: true };
  if (CHARACTER_LITERAL.test(text)) return { family: 'character literal', bits: 1 };
  return WHOLE_NUMBER.test(text) ? { family: 'integer' } : undefined;
}

/** A slice (`sw(3 downto 0)`) has the array's own type, an index one element's. */
function partFamily(name: string, inside: string, { line, declarations }: ValuePlace): Family | undefined {
  const type = declarations.typeAt(name, line);
  if (type?.kind !== 'vector' || declarations.declaresType(inside)) return undefined;
  const array = standardFamily(type);
  if (isRangeText(inside)) return array;
  if (type.element !== undefined) return standardFamily(declarations.typeOf(type.element, line));
  return array === undefined ? undefined : elementOf(array);
}

/** The library function a call of `name` means, unless an object or a function of the student's own hides it. */
function libraryFunction(name: string, { line, declarations }: ValuePlace): KnownFunction | undefined {
  const isHidden = declarations.objectAt(name, line) !== undefined || declarations.declaresFunction(name);
  return isHidden ? undefined : FUNCTIONS[name.toLowerCase()];
}

/** `name(…)`: a call, an index or a slice. */
function partType(text: string, { name, inside }: NamedPart, place: ValuePlace): ValueType | undefined {
  const fn = libraryFunction(name.text, place);
  if (fn !== undefined) return callType(fn, splitTopLevel(inside.text, /,/), place);
  return sizedType(partFamily(name.text, inside.text, place), text, place);
}

function sizedType(family: Family | undefined, text: string, { line, declarations }: ValuePlace): ValueType | undefined {
  return family && { family, bits: widthOf(text, line, declarations) };
}

function nameType(text: string, place: ValuePlace): ValueType | undefined {
  const [part] = namedParts(text);
  if (part !== undefined) return partType(text, part, place);
  return sizedType(standardFamily(place.declarations.typeAt(text, place.line)), text, place);
}

// ------------------------------------------------------------ public

/** The type of a node of the tree that `parseOperations(text)` gives. */
export function typeOfExpression(expression: Expression, text: string, place: ValuePlace): ValueType | undefined {
  if (expression.kind === 'operand') {
    const operand = withoutOuterParentheses(text.slice(expression.start, expression.end));
    return literalType(operand, place) ?? nameType(operand, place);
  }
  // What an operator of the student's own gives, its declaration says.
  if (place.declarations.declaresOperator(expression.operator)) return undefined;
  const [first, second] = expression.operands.map((operand) => typeOfExpression(operand, text, place));
  if (first === undefined) return undefined;
  if (expression.operands.length === 1) return unaryType(expression.operator, first);
  return second && binaryType(expression.operator, first, second);
}

export function typeOfValue(text: string, place: ValuePlace): ValueType | undefined {
  const expression = parseOperations(text);
  return expression && typeOfExpression(expression, text, place);
}
