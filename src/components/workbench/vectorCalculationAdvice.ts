// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * `SUM <= A + B;` with `A` and `B` of type `std_ulogic_vector` has no `+`. The advice
 * is the calculation with numeric_std's `unsigned`, cast back to the target's type:
 * `std_ulogic_vector(unsigned(A) + unsigned(B))`, as a Quick Fix that also adds `use
 * ieee.numeric_std.all;`. Not numeric_std_unsigned, which Quartus Prime Lite cannot
 * compile (docs/editor_diagnostics_range_and_type_advice.md § 1.14, § 1.15). Pure.
 */

import type { Advice, QuickFix } from './diagnosticAdvice';
import { typeText } from './diagnosticText';
import { typeOfExpression, typeOfValue, type ValuePlace, type ValueType } from './operationTypes';
import { libraryUseOf, type LibraryUse } from './assignmentFix';
import type { ValueConversion } from './conversionFix';
import { addUseClause, clashingPackageInUse, lacksUseClause, usedNames } from './useClauseFix';
import { namedParts, widthOf, withoutOuterParentheses, type Piece } from './vhdlExpression';
import { ARITHMETIC_OPERATORS, LOGICAL_OPERATORS, parseOperations, RELATIONAL_OPERATORS, SHIFT_OPERATORS, type Expression, type Operation } from './vhdlOperations';
import { standardFamily } from './typeFamilies';
import { isWidened } from './valueRewrite';
import { NUMERIC_STD, NUMERIC_STD_UNSIGNED } from './vhdlPackages';

/** An assigned value or a condition with an operator in it that GHDL found no declaration for. */
export interface Calculation {
  readonly operator: string;
  /** The whole value or condition, on GHDL's line. */
  readonly value: Piece;
  /** Undefined in a condition, where the calculation has to be compared. */
  readonly target?: string;
  /** GHDL's column on the line: the operator. */
  readonly caret: number;
  /** In an argument: the bits of the parameter, when known. */
  readonly parameterBits?: number;
  /** In an argument: the parameter's family, `integer` of a `natural`. */
  readonly parameterFamily?: string;
}

/** The file around the value: its lines, for the `use` clause. */
export interface CalculationPlace extends ValuePlace {
  readonly lines: readonly string[];
}

/** One side of an operator, as numeric_std takes it beside an `unsigned`. */
type Side = 'vector' | 'literal' | 'number' | 'bit';

const LOGIC_VECTOR = 'std_logic_vector';
const ULOGIC_VECTOR = 'std_ulogic_vector';

// ------------------------------------------------------------ the operation

/** The operation GHDL's caret is on: its operator is between its two operands. */
function operationAt(expression: Expression, at: number, operator: string): Operation | undefined {
  if (expression.kind === 'operand') return undefined;
  const [left, right] = expression.operands;
  const isAtOperator = right !== undefined && left.end <= at && at < right.start;
  if (isAtOperator && expression.operator === operator) return expression;
  return expression.operands.map((operand) => operationAt(operand, at, operator)).find(Boolean);
}

/** A side's number of bits; a whole number or a single bit has none of its own. */
type Width = number | 'scalar';

/** One side of an operator as numeric_std takes it beside an `unsigned`, and its bits when they are known. */
interface Shape {
  readonly side: Side;
  readonly width?: Width;
  /** A single bit's bits as the conversion writes it: 2 for `('0' & L)`; none for `'1'`, written `1`. */
  readonly bitsAsVector?: number;
}

const SIDE_OF_FAMILY: Readonly<Partial<Record<ValueType['family'], Side>>> = {
  logicVector: 'vector',
  'string literal': 'literal',
  'character literal': 'bit',
  logic: 'bit',
  integer: 'number',
};

/**
 * What a literal or a number has to look like: a bit or bits of `std_ulogic` (whose
 * letters are upper case; VHDL-2008 lets a based bit string have them too, `B"01XZ"`),
 * and a `natural` as written, for an `integer` signal may be below 0.
 */
const WRITTEN_FORM: Readonly<Partial<Record<ValueType['family'], RegExp>>> = {
  'character literal': /^'[UX01ZWLH-]'$/,
  'string literal': /^(?:"[UX01ZWLH-]+"|[bB]"[01UXZWLH_-]+"|[oO]"[0-7UXZWLH_-]+"|[xX]"[\da-fA-FUXZWLH_-]+")$/,
  integer: /^\d[\d_]*$/,
};

const bitsOf = (width: Width): number => (width === 'scalar' ? 0 : width);

/**
 * The bits numeric_std gives each calculation with an `unsigned`: `+` the longer side, `*` both sides (twice the vector's with a
 * number), `/` the left side, `mod` and `rem` the right side, or the vector's.
 */
const RESULT_BITS: Readonly<Record<string, (left: Width, right: Width) => number>> = {
  '+': (left, right) => Math.max(bitsOf(left), bitsOf(right)),
  '-': (left, right) => Math.max(bitsOf(left), bitsOf(right)),
  '*': (left, right) => (left === 'scalar' || right === 'scalar' ? 2 * Math.max(bitsOf(left), bitsOf(right)) : left + right),
  '/': (left, right) => (left === 'scalar' ? bitsOf(right) : left),
  mod: (left, right) => (right === 'scalar' ? bitsOf(left) : right),
  rem: (left, right) => (right === 'scalar' ? bitsOf(left) : right),
};

/** The sides with no bits of their own: numeric_std makes them as long as the vector beside them. */
const SCALAR_SIDES: ReadonlySet<Side> = new Set(['number', 'bit']);

/** Only these take a single bit, `A + carry`. */
const BIT_OPERATORS: ReadonlySet<string> = new Set(['+', '-']);

/** At least one side a vector, and a single bit only in `+` and `-`: `A + carry`. */
function takesSides(operator: string, ...shapes: readonly Shape[]): boolean {
  const sides = shapes.map(({ side }) => side);
  return sides.includes('vector') && (BIT_OPERATORS.has(operator) || !sides.includes('bit'));
}

/**
 * Whether a single bit written as a vector, `('0' & L)`, leaves the calculation's bits
 * as they are: beside a vector of at least as many. Beside a 1-bit vector the sum would
 * have two bits, and a comparison with it another result (`A(0 downto 0) + L = 0`).
 */
function keepsBits(...shapes: readonly Shape[]): boolean {
  const vectorBits = shapes.map(({ width }) => (typeof width === 'number' ? width : 0));
  return shapes.every(({ bitsAsVector }) => bitsAsVector === undefined || Math.max(...vectorBits) >= bitsAsVector);
}

/** A side's bits in the converted calculation: a single bit as it is written there. */
const convertedWidth = ({ width, bitsAsVector }: Shape): Width | undefined => bitsAsVector ?? width;

function resultWidth(operator: string, left: Shape, right: Shape): number | undefined {
  const rule = RESULT_BITS[operator];
  const [leftWidth, rightWidth] = [convertedWidth(left), convertedWidth(right)];
  return leftWidth === undefined || rightWidth === undefined || rule === undefined ? undefined : rule(leftWidth, rightWidth);
}

/** `natural'high` (GHDL 6, `--disp-standard`): the package takes no larger number. */
const NATURAL_HIGH = 2_147_483_647;

/** The operators that stop the run on a right side of 0. */
const DIVIDING_OPERATORS: ReadonlySet<string> = new Set(['/', 'mod', 'rem']);

/**
 * Where a number may have more bits than the vector beside it, by the operand's place
 * (measured with GHDL 6): right of `/`, `mod` and `rem`, and left of `mod`. Elsewhere
 * numeric_std cuts it to the vector's bits (`A * 17` with four bits is `A * 1`, `100 / A`
 * loses the quotient's high bits), or stops the run (`100 rem A`).
 */
const LONGER_NUMBER_SIDES: Readonly<Record<string, readonly number[]>> = { '/': [1], mod: [0, 1], rem: [1] };

/** A number, a bit or bits as written: `0`, `'0'`, `"0000"`, `x"0"`. */
const WRITTEN_VALUE = /^(?:[bBoOxX]?"(?<digits>[^"]*)"|'(?<bit>.)'|(?<number>\d[\d_]*))$/;

/** `0`, `"0000"`, `"000L"`, `x"0"`, `"00" & ('0' & '0')`: a number or bits with no 1 in them. */
function isWrittenZero(written: string): boolean {
  const inner = withoutOuterParentheses(written.trim());
  const expression = parseOperations(inner);
  if (expression?.kind === 'operation') {
    return expression.operator === '&' && expression.operands.every((operand) => isWrittenZero(inner.slice(operand.start, operand.end)));
  }
  const { digits, bit, number } = WRITTEN_VALUE.exec(inner)?.groups ?? {};
  // numeric_std reads `L` as 0.
  return /^[0L_]+$/.test([digits, bit, number].find((part) => part !== undefined) ?? '');
}

/** An operand as written, without parentheses around it: `1` of `(1)`. */
function writtenText(expression: Expression, text: string): string {
  return withoutOuterParentheses(text.slice(expression.start, expression.end).trim());
}

/**
 * Reads the sides of one value or condition for numeric_std, each once:
 * a chain such as `A + A + A + A` is read from the bottom up, not again for each operator
 * above it.
 */
class ShapeReader {
  private readonly shapes = new Map<Expression, Shape | undefined>();

  constructor(
    readonly text: string,
    readonly place: ValuePlace,
  ) {}

  shapeOf(expression: Expression): Shape | undefined {
    if (!this.shapes.has(expression)) this.shapes.set(expression, this.read(expression));
    return this.shapes.get(expression);
  }

  private read(expression: Expression): Shape | undefined {
    if (expression.kind === 'operand') return this.typed(expression);
    if (ARITHMETIC_OPERATORS.has(expression.operator)) return this.calculation(expression);
    if (operationsIn(expression).some((operation) => lacksLogicalOperator(operation, this.text, this.place))) return undefined;
    return this.typed(expression) ?? (expression.operator === '&' ? this.concatenation(expression) : undefined);
  }

  /**
   * A concatenation whose type is known only from where it is used: `'0' & '0' & A`,
   * whose first two bits could make a `string`. A vector when a vector or a `std_logic`
   * is in it (`'0' & SW(0)`), else bits as written.
   */
  private concatenation({ operands }: Operation): Shape | undefined {
    const shapes = operands.map((operand) => this.shapeOf(operand)).filter((shape): shape is Shape => shape !== undefined && shape.side !== 'number');
    if (shapes.length !== operands.length) return undefined;
    const widths = shapes.map(({ width }) => (width === 'scalar' ? 1 : width));
    const width = widths.every((bits) => bits !== undefined) ? widths.reduce((sum, bits) => sum + bits, 0) : undefined;
    const hasLogic = operands.some((operand) => typeOfExpression(operand, this.text, this.place)?.family === 'logic');
    return { side: hasLogic || shapes.some(({ side }) => side === 'vector') ? 'vector' : 'literal', width };
  }

  /** A name, a literal or a concatenation, by its type; an empty vector has no bits to calculate with. */
  private typed(expression: Expression): Shape | undefined {
    const type = typeOfExpression(expression, this.text, this.place);
    const side = type && SIDE_OF_FAMILY[type.family];
    if (type === undefined || side === undefined || type.bits === 0 || !this.isWrittenAsTaken(expression)) return undefined;
    return { side, width: SCALAR_SIDES.has(side) ? 'scalar' : type.bits, ...this.bitAsVectorWidth(expression, side) };
  }

  /** A single bit's bits as the conversion writes it: `('0' & L)` has two; `'1'`, written `1`, none. */
  private bitAsVectorWidth(expression: Expression, side: Side): Pick<Shape, 'bitsAsVector'> {
    const isVectorBit = side === 'bit' && writtenNumberBit(writtenText(expression, this.text)) === undefined;
    return isVectorBit ? { bitsAsVector: BIT_AS_VECTOR_BITS } : {};
  }

  /** An operand as `isWrittenRight` says; in a concatenation, logical operation or shift, its bits and bit strings. */
  private isWrittenAsTaken(expression: Expression): boolean {
    return expression.kind === 'operand' ? this.isWrittenRight(expression) : this.areBitsWrittenRight(expression);
  }

  /** A literal or a number as `WRITTEN_FORM` says, and a number a `natural`: `4294967295` is not one. */
  private isWrittenRight(operand: Expression): boolean {
    const family = typeOfExpression(operand, this.text, this.place)?.family;
    const form = family && WRITTEN_FORM[family];
    const written = writtenText(operand, this.text);
    const isNatural = family !== 'integer' || Number(written.replace(/_/g, '')) <= NATURAL_HIGH;
    return isNatural && (form === undefined || form.test(written));
  }

  /** Every bit and bit string in it as `WRITTEN_FORM` says (`('2' & B)` has none); a shift count may be any number, `B srl N`. */
  private areBitsWrittenRight(expression: Expression): boolean {
    if (expression.kind === 'operation') return expression.operands.every((operand) => this.areBitsWrittenRight(operand));
    const family = typeOfExpression(expression, this.text, this.place)?.family;
    const isBits = family === 'character literal' || family === 'string literal';
    return !isBits || this.isWrittenRight(expression);
  }

  /**
   * A calculation numeric_std has the operator for once its vectors are `unsigned`s: at
   * least one side a vector of bits, none `unsigned` or `signed`, a single bit only in `+`
   * and `-` (written as a vector, § 1.15), every number
   * fitting in the bits of the vector beside it, and no operator of the student's own.
   */
  private calculation(operation: Operation): Shape | undefined {
    const { operator, operands } = operation;
    if (operands.length !== 2 || this.place.declarations.declaresOperator(operator)) return undefined;
    const [left, right] = operands.map((operand) => this.shapeOf(operand));
    if (left === undefined || right === undefined || !takesSides(operator, left, right) || !this.numbersFit(operation)) return undefined;
    return keepsBits(left, right) ? { side: 'vector', width: resultWidth(operator, left, right) } : undefined;
  }

  /** Every number as numeric_std takes it beside the vector, and no division by a written 0, which stops the run. */
  private numbersFit({ operator, operands }: Operation): boolean {
    const [, divisor] = operands;
    const isByZero = DIVIDING_OPERATORS.has(operator) && divisor !== undefined && isWrittenZero(writtenText(divisor, this.text));
    const mayBeLonger = LONGER_NUMBER_SIDES[operator] ?? [];
    return !isByZero && operands.every((operand, i) => mayBeLonger.includes(i) || this.fitsBeside(operand, operands[1 - i]));
  }

  private fitsBeside(operand: Expression, other: Expression | undefined): boolean {
    if (this.shapeOf(operand)?.side !== 'number') return true;
    const vectorBits = other && this.shapeOf(other)?.width;
    const value = Number(writtenText(operand, this.text).replace(/_/g, ''));
    return typeof vectorBits === 'number' && value < 2 ** vectorBits;
  }
}

/** The operation that `operation` is an operand of, if any. */
function parentOf(expression: Expression, operation: Operation): Operation | undefined {
  if (expression.kind === 'operand') return undefined;
  if (expression.operands.includes(operation)) return expression;
  return expression.operands.map((operand) => parentOf(operand, operation)).find(Boolean);
}

/** The operation at GHDL's caret, in the whole value or condition it is part of, and the reader of its sides. */
interface FoundOperation {
  readonly whole: Expression;
  readonly operation: Operation;
  readonly reader: ShapeReader;
}

/** Whether `operation` is part of the calculation around it: a calculation, or a concatenation, `'0' & (A + B)`. */
const isPartOfCalculation = (operation: Operation): boolean => ARITHMETIC_OPERATORS.has(operation.operator) || operation.operator === '&';

/**
 * The calculation that `operation` is the start of: `A + B + 1` for the `A + B` in it,
 * also through a concatenation: `('0' & (A + B)) / L`.
 */
function outermostCalculation({ whole, operation }: FoundOperation): Operation {
  let calculation = operation;
  for (let parent = parentOf(whole, calculation); parent !== undefined && isPartOfCalculation(parent); parent = parentOf(whole, parent)) {
    calculation = parent;
  }
  return calculation;
}

/** Whether a condition compares the calculation with a vector, a bit string or a whole number: `A + 1 = B`. */
function isComparedWithVector(found: FoundOperation): boolean {
  const calculation = outermostCalculation(found);
  const comparison = parentOf(found.whole, calculation);
  if (comparison === undefined || !RELATIONAL_OPERATORS.has(comparison.operator)) return false;
  const other = comparison.operands.find((operand) => operand !== calculation);
  const side = other && found.reader.shapeOf(other)?.side;
  return side !== undefined && side !== 'bit';
}

/** Whether the calculation is used as a vector of bits: assigned to one, or compared with one in a condition. */
function isUsedAsVector(found: FoundOperation, target: string | undefined): boolean {
  return target === undefined ? isComparedWithVector(found) : typeOfValue(target, found.reader.place)?.family === 'logicVector';
}

// ------------------------------------------------------------ what the advice says

/**
 * The vectors of bits in `expression` as written, in order: the names, and a
 * concatenation or logical operation that names no vector as a whole (`L & M`,
 * `'0' & SW(0)`, `L and "0010"`).
 */
function vectorParts(expression: Expression, reader: ShapeReader): Expression[] {
  // A name by its type, even with no bits (`B(0 downto 1)`): the conversion has to name it too.
  if (expression.kind === 'operand') return typeOfExpression(expression, reader.text, reader.place)?.family === 'logicVector' ? [expression] : [];
  const isVector = reader.shapeOf(expression)?.side === 'vector';
  const parts = expression.operands.flatMap((operand) => vectorParts(operand, reader));
  // `L & M & K` is `(L & M) & K`, and `L and "0010"` a vector too: the whole of it is the vector when it names none.
  const namesNone = parts.every((part) => part.kind === 'operation');
  return isVector && namesNone && !ARITHMETIC_OPERATORS.has(expression.operator) ? [expression] : parts;
}

/** The vectors of bits in the operation, once each: `A` and `B` of `('0' & A) + ('0' & B)`. */
function vectorNames(operation: Operation, reader: ShapeReader): string[] {
  const names = vectorParts(operation, reader).map((part) => writtenText(part, reader.text));
  return names.filter((name, i) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === i);
}

/** The declared name a vector is: `A`, and `SW` of `SW(3 downto 0)` or `mem` of `mem(0)`; none in a concatenation, `'0' & SW(0)`. */
function declaredNameOf(name: string): string | undefined {
  const [part] = namedParts(name);
  const isWholeName = part !== undefined && part.whole.start === 0 && part.whole.end === name.length;
  return isWholeName ? part.name.text : /^\w+$/.exec(name)?.[0];
}

/** The type the vectors are declared with, when they share one. */
function sharedTypeName(names: readonly string[], place: ValuePlace): string | undefined {
  const typeNames = names.map((name) => vectorTypeName(name, place));
  const [first] = typeNames;
  return typeNames.every((name) => name === first) ? first : undefined;
}

/** The bits of an assigned calculation and of its target, when the calculation is all of the value. */
interface AssignedBits {
  readonly result?: number;
  readonly target?: number;
  /** A calculation inside has fewer bits than the whole: in `SW(3 downto 0) + SW(7 downto 4) + SW` the first sum. */
  readonly losesCarry: boolean;
}

const isCalculation = (expression: Expression): expression is Operation => expression.kind === 'operation' && ARITHMETIC_OPERATORS.has(expression.operator);

/** The calculations `operation` is made of, which numeric_std calculates in their own bits: `A + B` of `A + B + D`. */
function innerCalculations(operation: Operation): Operation[] {
  return operation.operands.filter(isCalculation).flatMap((operand) => [operand, ...innerCalculations(operand)]);
}

/** Every operation in `expression`, outermost first. */
function operationsIn(expression: Expression): Operation[] {
  return expression.kind === 'operand' ? [] : [expression, ...expression.operands.flatMap(operationsIn)];
}

/** The values of a `std_logic`: `'2'` and `'x'` are none. */
const LOGIC_LITERAL = /^'[01UXZWLH-]'$/;

/** A single bit, `L` or `'1'`. */
function isSingleBit(expression: Expression, text: string, place: ValuePlace): boolean {
  const family = typeOfExpression(expression, text, place)?.family;
  if (family === undefined) return false;
  return family === 'logic' || (family === 'character literal' && LOGIC_LITERAL.test(withoutOuterParentheses(writtenText(expression, text).trim())));
}

/**
 * `B and L`: a logical operation of a vector and a single bit, which VHDL-2008 added
 * and Quartus Prime Lite has not, neither for `B` nor for `unsigned(B)` (§ 1.15).
 */
function mixesVectorAndBit({ operator, operands }: Operation, text: string, place: ValuePlace): boolean {
  // A calculation is a vector too: `(A + B) and L`.
  const isVector = (operand: Expression) => isCalculation(operand) || CASTABLE_FAMILIES.has(typeOfExpression(operand, text, place)?.family ?? '');
  return LOGICAL_OPERATORS.has(operator) && operands.some(isVector) && operands.some((operand) => isSingleBit(operand, text, place));
}

/** `B and C` of a `std_ulogic_vector` and a `std_logic_vector`: two types to Quartus Prime Lite, which has no `and` for them (§ 1.15). */
function mixesVectorTypes({ operator, operands }: Operation, text: string, place: ValuePlace): boolean {
  const types = operands.map((operand) => vectorTypeOf(operand, text, place)).filter((type) => type !== ANY_VECTOR_TYPE);
  return LOGICAL_OPERATORS.has(operator) && types.every((type) => type !== undefined) && new Set(types).size > 1;
}

/** The type of a bit string, `"1111"`, or of a bit in a concatenation, `'0' & B`: the one beside it. */
const ANY_VECTOR_TYPE = 'any';

/**
 * The standard vector type of a name, a cast (`std_logic_vector(U)`), a shift of one
 * (`C sll 1`), or a `not` or logical operation of one type: `(not B)`. Undefined when it is not known or not one.
 */
function vectorTypeOf(expression: Expression, text: string, place: ValuePlace): string | undefined {
  if (expression.kind === 'operand') return operandVectorType(expression, text, place);
  // `C sll 1` is of the type of `C`.
  if (SHIFT_OPERATORS.has(expression.operator)) return vectorTypeOf(expression.operands[0] ?? expression, text, place);
  const isBitwise = ['not', '&'].includes(expression.operator) || LOGICAL_OPERATORS.has(expression.operator);
  return isBitwise ? sharedVectorType(expression.operands.map((operand) => vectorTypeOf(operand, text, place))) : undefined;
}

/** The type of a name or a cast, or any for bits as written: `"0000"`, `L`. */
function operandVectorType(operand: Expression, text: string, place: ValuePlace): string | undefined {
  const written = writtenText(operand, text);
  const takesTypeBeside = /^\s*[bBoOxX]?"/.test(written) || isSingleBit(operand, text, place);
  return takesTypeBeside ? ANY_VECTOR_TYPE : (castTypeOf(written) ?? targetVectorType(written, place));
}

/** A value's text and where it is: what a function's return type is read with. */
interface TextAndPlace {
  readonly text: string;
  readonly place: ValuePlace;
}

/** The one type of the sides, a bit string taking the others'; undefined when one is not known, or they differ. */
function sharedVectorType(types: readonly (string | undefined)[]): string | undefined {
  const known = types.filter((type) => type !== ANY_VECTOR_TYPE);
  const [type] = known;
  if (known.includes(undefined)) return undefined;
  return known.every((each) => each === type) ? (type ?? ANY_VECTOR_TYPE) : undefined;
}

/** `std_logic_vector` of `std_logic_vector(U)`, a cast around all of it; undefined for anything else. */
function castTypeOf(written: string): string | undefined {
  const name = /^\s*(?<name>std_u?logic_vector)\s*(?=\()/i.exec(written);
  const argument = name && written.slice(name[0].length).trim();
  const isWholeCast = argument !== null && argument !== undefined && withoutOuterParentheses(argument) !== argument;
  return isWholeCast ? name?.groups?.name?.toLowerCase() : undefined;
}

/** A logical operation Quartus Prime Lite has no operator for: `B and L`, `B and C`. */
function lacksLogicalOperator(operation: Operation, text: string, place: ValuePlace): boolean {
  return mixesVectorAndBit(operation, text, place) || mixesVectorTypes(operation, text, place);
}

/**
 * Every calculation with bits in `expression`, also inside a concatenation: `A + B + D`
 * of `(A + B + D) & "00"`. Not a shift count, `SHIFT - 1` of `B srl (SHIFT - 1)`.
 */
function calculationsIn(expression: Expression): Operation[] {
  if (expression.kind === 'operand') return [];
  const [shifted] = expression.operands;
  const withBits = SHIFT_OPERATORS.has(expression.operator) ? [shifted] : expression.operands;
  const inside = withBits.flatMap(calculationsIn);
  return isCalculation(expression) ? [expression, ...inside] : inside;
}

/**
 * The bits of the calculation that is all of the value, and whether a calculation in it
 * is made of one with fewer bits: in `SW(3 downto 0) + SW(7 downto 4) + SW`, and in
 * `(A + B + D) & "00"`, the first sum would lose its carry, which the conversion to the
 * target's bits keeps (§ 1.5). A sum the student pads (`'0' & (A + B)`) is as written.
 */
function wholeBits({ whole, reader }: FoundOperation): AssignedBits {
  const knownBits = (expression: Expression) => {
    const width = reader.shapeOf(expression)?.width;
    return typeof width === 'number' ? width : undefined;
  };
  const isMadeOfNarrower = (calculation: Operation) => {
    const bits = knownBits(calculation);
    return bits === undefined || innerCalculations(calculation).some((inner) => (knownBits(inner) ?? 0) < bits);
  };
  const result = knownBits(whole);
  return { result, losesCarry: result === undefined || whole.kind === 'operand' || calculationsIn(whole).some(isMadeOfNarrower) };
}

function assignedBits(found: FoundOperation, target: string): AssignedBits {
  const { line, declarations } = found.reader.place;
  const isWholeValue = outermostCalculation(found) === found.whole;
  const bits = isWholeValue ? wholeBits(found) : { losesCarry: true };
  return { ...bits, target: widthOf(target, line, declarations) };
}

/** A condition compares a calculation of any number of bits; an assignment needs the target's, and every carry inside. */
function fitsTarget(found: FoundOperation, target: string | undefined): { readonly fits: boolean; readonly note?: string } {
  if (target === undefined) return { fits: true };
  const bits = assignedBits(found, target);
  if (bits.result === undefined || bits.target === undefined) return { fits: false };
  if (bits.result !== bits.target) return { fits: false, note: typeText.resultBits(bits.result, target, bits.target) };
  return { fits: !bits.losesCarry };
}

/** A piece of the calculation, and what the conversion writes in its place. */
interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * A vector of bits as an `unsigned`: `unsigned(A)`, and a concatenation of single bits
 * qualified, `unsigned'(L & M)`, for `unsigned(L & M)` would be ambiguous (§ 1.3).
 * Undefined for a logical operation that names no vector, `L and "0010"`.
 */
function unsignedVector(part: Expression, text: string): Replacement | undefined {
  const written = withoutOuterParentheses(text.slice(part.start, part.end));
  const isOperation = part.kind === 'operation';
  // A calculation inside would need its own conversion, which the qualification would hold.
  if (isOperation && (part.operator !== '&' || calculationsIn(part).length > 0)) return undefined;
  return { start: part.start, end: part.end, text: isOperation ? `unsigned'(${written})` : `unsigned(${written})` };
}

/** `'0'` or `'1'`, which a calculation can take as the number. */
const WRITTEN_NUMBER_BIT = /^'(?<bit>[01])'$/;

/** The bits of `('0' & L)`. */
const BIT_AS_VECTOR_BITS = 2;

/** `0` of `'0'` and `1` of `'1'`; undefined for any other bit. */
function writtenNumberBit(written: string): string | undefined {
  return WRITTEN_NUMBER_BIT.exec(withoutOuterParentheses(written.trim()))?.groups?.bit;
}

/**
 * A single bit beside an `unsigned`: `1` of `'1'`, else a vector, `('0' & L)`, with the
 * parentheses of a calculated bit kept, `('0' & (L xor M))`: `&` binds before `xor`.
 * Quartus Prime Lite's numeric_std has no `unsigned(A) + L`, which VHDL-2008 added (§ 1.15).
 */
function bitAsVector(side: Expression, text: string): Replacement {
  const written = text.slice(side.start, side.end).trim();
  const number = writtenNumberBit(written);
  const inner = withoutOuterParentheses(written);
  const isName = parseOperations(inner)?.kind === 'operand';
  return { start: side.start, end: side.end, text: number ?? `('0' & ${isName ? inner : written})` };
}

/** The single bits calculated with in `expression`: a side of `+` or `-`, not a bit of a concatenation. */
function bitSides(expression: Expression, reader: ShapeReader): Expression[] {
  if (expression.kind === 'operand') return [];
  const isBit = (operand: Expression) => reader.shapeOf(operand)?.side === 'bit';
  const sides = ARITHMETIC_OPERATORS.has(expression.operator) ? expression.operands.filter(isBit) : [];
  return [...sides, ...expression.operands.filter((operand) => !sides.includes(operand)).flatMap((operand) => bitSides(operand, reader))];
}

/** `text` with each replacement written: the last first, so that each one's place is still as written; `mod(B)` gets a space. */
function withReplacements(text: string, replacements: readonly Replacement[]): string {
  return [...replacements].sort((a, b) => b.start - a.start).reduce((written, { start, end, text: replacement }) => {
    const spaced = withSpaces(replacement, { before: written.charAt(start - 1), after: written.charAt(end) });
    return `${written.slice(0, start)}${spaced}${written.slice(end)}`;
  }, text);
}

/** `code` with a space on each side where it would run into a word: `if(A)` → `if unsigned(A)`, `('1')then` → `1 then`. */
function withSpaces(code: string, { before, after }: { readonly before: string; readonly after: string }): string {
  const isWord = (character: string) => /\w/.test(character);
  const front = isWord(before) && isWord(code.charAt(0)) ? ' ' : '';
  const back = isWord(after) && isWord(code.charAt(code.length - 1)) ? ' ' : '';
  return `${front}${code}${back}`;
}

/**
 * `expression` with its vectors of bits as `unsigned`s and its single bits as vectors:
 * `('0' & unsigned(A)) + ('0' & unsigned(B))`, `unsigned(A) + ('0' & L)`.
 */
function withUnsignedVectors(expression: Expression, reader: ShapeReader): string | undefined {
  const { text } = reader;
  const vectors = vectorParts(expression, reader).map((part) => unsignedVector(part, text));
  if (vectors.some((vector) => vector === undefined)) return undefined;
  const bits = bitSides(expression, reader).map((side) => bitAsVector(side, text));
  const converted = withReplacements(text, [...(vectors as Replacement[]), ...bits]);
  return converted.slice(expression.start, converted.length - (text.length - expression.end));
}

/** The standard vector types a result can be cast to. */
const VECTOR_TYPES: readonly string[] = [LOGIC_VECTOR, ULOGIC_VECTOR];

/**
 * The standard vector type `target` is, through a subtype (`word_t`) or an array's
 * element (`mem(0)`): the cast that gives the result its type. Quartus Prime Lite takes
 * no `std_logic_vector` into a `std_ulogic_vector` (§ 1.15). Undefined for any other.
 */
function targetVectorType(target: string, { line, declarations }: ValuePlace): string | undefined {
  const declared = declaredNameOf(target);
  const type = declared === undefined ? undefined : declarations.typeAt(declared, line);
  if (type?.kind !== 'vector') return undefined;
  const written = type.element === undefined ? (type.base ?? type.name) : elementTypeName(type.element, { line, declarations });
  const name = /^\w+/.exec(written)?.[0].toLowerCase();
  return VECTOR_TYPES.find((vectorType) => vectorType === name);
}

/** The type an array's element is, through a subtype: `std_ulogic_vector` of `word_t`. */
function elementTypeName(element: string, { line, declarations }: ValuePlace): string {
  const type = declarations.typeOf(element, line);
  return type?.kind === 'vector' ? (type.base ?? type.name) : element;
}

/** What a Quick Fix writes in place of what, on GHDL's line. */
type WrittenConversion = Omit<ValueConversion, 'pkg'> & { readonly kind: 'convertValue' | 'convertOperand' };

/**
 * The calculations that get a cast: all of the value, or each one in a concatenation,
 * `A + B` of `'0' & (A + B)`. A cast around a concatenation may make an array of
 * `unsigned` too, which is ambiguous (§ 1.3).
 */
function castCalculations(expression: Expression): Operation[] {
  if (expression.kind === 'operand') return [];
  if (ARITHMETIC_OPERATORS.has(expression.operator)) return [expression];
  return expression.operator === '&' ? expression.operands.flatMap(castCalculations) : [];
}

/**
 * The vectors of another or an unknown type beside the calculations in a concatenation:
 * `B` and `(not B)` of `(A + B) & B` into a `std_logic_vector`. Quartus Prime Lite does
 * not concatenate a `std_logic_vector` and a `std_ulogic_vector` (§ 1.15).
 */
function otherTypedVectors(expression: Expression, cast: string, reader: ShapeReader): Expression[] {
  const isConcatenation = expression.kind === 'operation' && expression.operator === '&';
  if (isConcatenation) return expression.operands.flatMap((operand) => otherTypedVectors(operand, cast, reader));
  return isOtherVector(expression, cast, reader) ? [expression] : [];
}

/**
 * `not (L & M)` of `A + (not (L & M))`: an operand of a calculation in `scope` that
 * inverts, shifts or combines bits of no one type with `not`, `sll`, `and` or the like. A bare `L & M`
 * the conversion writes as `unsigned'(L & M)`; a sum, `('0' & A) + ('0' & B)`, is typed.
 */
function untypedOperand(scope: Expression, reader: ShapeReader): Expression | undefined {
  // `A + U + ((L & M) sll 1)`: an `unsigned` in the calculation gives the bits their type.
  // Only beside it: in `A + (not (L & M)) + U`, `A + (not (L & M))` is calculated first.
  const isInverted = (operand: Expression) =>
    operand.kind === 'operation' && (operand.operator === 'not' || LOGICAL_OPERATORS.has(operand.operator) || SHIFT_OPERATORS.has(operand.operator));
  const isTypedBeside = (operand: Expression, { operands }: Operation) => operands.some((other) => other !== operand && hasNumbersIn(other, reader));
  const untypedIn = (calculation: Operation) => calculation.operands.filter((operand) => isInverted(operand) && isUntypedBits(operand, reader) && !isTypedBeside(operand, calculation));
  return calculationsIn(scope).flatMap(untypedIn)[0];
}

/** `not (L & M)` of `A + 1 = not (L & M)`: the calculation compared with bits that have no one type. */
function comparedUntypedBits(found: FoundOperation): Expression | undefined {
  const calculation = outermostCalculation(found);
  const comparison = parentOf(found.whole, calculation);
  const other = comparison && RELATIONAL_OPERATORS.has(comparison.operator) ? comparison.operands.find((operand) => operand !== calculation) : undefined;
  // `A + U = "00" & L & M`: an `unsigned` in the calculation gives the bits their type.
  return other && !hasNumbersIn(calculation, found.reader) && isUntypedBits(other, found.reader) ? other : undefined;
}

/** A concatenation of single bits and bits as written alone, which has no one type: `not (L & M)`, `L & M`; not `'0' & U`. */
function isUntypedBits(vector: Expression, reader: ShapeReader): boolean {
  // `(L & M) sll 1` and `not ((L & M) sll 1)` are of the type of `L & M`; the `1` is no bit.
  const isFollowed = vector.kind === 'operation' && (SHIFT_OPERATORS.has(vector.operator) || (vector.operator === 'not' && vector.operands[0]?.kind === 'operation'));
  if (isFollowed) return isUntypedBits(vector.operands[0] ?? vector, reader);
  const { text, place } = reader;
  const isBits = (leaf: Expression) => isSingleBit(leaf, text, place) || /^[bBoOxX]?"/.test(writtenText(leaf, text));
  return operationsIn(vector).some(({ operator }) => operator === '&') && leavesIn(vector).every(isBits);
}

/** `not (L & M)` beside the calculations: a concatenation of bits has no one type, which a cast does not give it. */
function untypedConcatenation(whole: Expression, cast: string, reader: ShapeReader): Expression | undefined {
  return otherTypedVectors(whole, cast, reader).find((vector) => isUntypedBits(vector, reader));
}

/** The families whose values a cast to a vector of bits takes: `std_logic_vector(B)`, `std_logic_vector(U)`. */
const CASTABLE_FAMILIES: ReadonlySet<string> = new Set(['logicVector', 'unsigned', 'signed']);

/** A vector that is not a name of the cast's type: `B`, `(not B)`, `U`; never a bit or a literal. */
function isOtherVector(expression: Expression, cast: string, reader: ShapeReader): boolean {
  const family = typeOfExpression(expression, reader.text, reader.place)?.family;
  const isSameName = expression.kind === 'operand' && targetVectorType(writtenText(expression, reader.text), reader.place) === cast;
  return family !== undefined && CASTABLE_FAMILIES.has(family) && !isSameName;
}

/** `part` cast to `cast`, as written inside. */
function castPart(part: Expression, inner: string, cast: string): Replacement {
  return { start: part.start, end: part.end, text: recast(inner, cast) ?? `${cast}(${withoutOuterParentheses(inner)})` };
}

/** A cast to the other vector type renamed: `std_logic_vector(U)` of `std_ulogic_vector(U)`; undefined for anything else. */
function recast(written: string, cast: string): string | undefined {
  const type = castTypeOf(written);
  return type === undefined ? undefined : `${cast}${written.trim().slice(type.length).trim()}`;
}

/**
 * Each calculation in `whole` cast to `cast`, and each vector of another type beside
 * them: `'0' & std_ulogic_vector(unsigned(A) + unsigned(B))`.
 */
function withCastCalculations(whole: Expression, cast: string, reader: ShapeReader): string | undefined {
  const { text } = reader;
  const calculations = castCalculations(whole).map((calculation) => {
    const inner = withUnsignedVectors(calculation, reader);
    return inner && castPart(calculation, inner, cast);
  });
  if (calculations.length === 0 || calculations.some((calculation) => calculation === undefined)) return undefined;
  if (untypedConcatenation(whole, cast, reader) !== undefined || hasConcatenationTaken(whole)) return undefined;
  const vectors = otherTypedVectors(whole, cast, reader);
  const others = vectors.map((vector) => castPart(vector, writtenText(vector, text), cast));
  const converted = withReplacements(text, [...(calculations as Replacement[]), ...others]);
  return converted.slice(whole.start, converted.length - (text.length - whole.end));
}

/**
 * `not (B & C)`, `(B & C) xor D`, `(X & Y) srl 1` beside the calculations: a concatenation
 * that a `not`, a logical operator or a shift takes, which a cast of the whole does not
 * reach into, and whose types are not read (§ 1.15). One in a calculation is of its `unsigned`.
 */
function hasConcatenationTaken(whole: Expression): boolean {
  const calculations = castCalculations(whole);
  const isInCalculation = (operation: Operation) => calculations.some(({ start, end }) => start <= operation.start && operation.end <= end);
  const takesConcatenation = (operation: Operation) => takesBits(operation) && operation.operator !== '&' && operationsIn(operation).some(({ operator }) => operator === '&');
  return operationsIn(whole).some((operation) => takesConcatenation(operation) && !isInCalculation(operation));
}

/**
 * The assigned value with numeric_std: `std_ulogic_vector(unsigned(A) + unsigned(B))`.
 * Only when the calculation is all of the value, maybe in a concatenation.
 */
function assignedConversion(found: FoundOperation, { value, target }: Calculation): WrittenConversion | undefined {
  const { whole, reader } = found;
  const cast = target === undefined ? undefined : targetVectorType(target, reader.place);
  const isWholeValue = outermostCalculation(found) === whole;
  const conversion = isWholeValue && cast !== undefined ? withCastCalculations(whole, cast, reader) : undefined;
  if (conversion === undefined || target === undefined) return undefined;
  return { kind: 'convertValue', written: value.text, start: value.start, conversion, target };
}

/**
 * In a condition, the comparison the calculation is in, with the vector it is compared
 * with: `unsigned(A) + 1 = unsigned(B)`. Parentheses around it stay as written.
 */
function comparisonConversion(found: FoundOperation, { value }: Calculation): WrittenConversion | undefined {
  const comparison = parentOf(found.whole, outermostCalculation(found));
  const conversion = comparison && withUnsignedVectors(comparison, found.reader);
  if (comparison === undefined || conversion === undefined) return undefined;
  const whole = found.reader.text.slice(comparison.start, comparison.end);
  const written = withoutOuterParentheses(whole);
  const start = value.start + comparison.start + whole.indexOf(written);
  return { kind: 'convertOperand', written, start, conversion: withoutOuterParentheses(conversion) };
}

/** The names a conversion writes, which the student's own declarations may hide. */
const CONVERSION_NAMES = ['unsigned', LOGIC_VECTOR, ULOGIC_VECTOR];

/** `use ieee.numeric_std.all;`: a clause that names one part of it does not make `unsigned`'s operators visible. */
const NUMERIC_STD_PARTS = 'ieee.numeric_std';
const NUMERIC_STD_ALL = `${NUMERIC_STD_PARTS}.all`;

/** Whether numeric_std's operators are visible on the line, or its `use` clause can be added: not when it is used only in part. */
function mayUseNumericStdOperators({ lines, line }: CalculationPlace): boolean {
  const used = usedNames(lines, line);
  return used.includes(NUMERIC_STD_ALL) || !used.some((name) => name.startsWith(`${NUMERIC_STD_PARTS}.`));
}

/**
 * The `use` clause the conversion needs, `{}` when the file has it; undefined when its
 * names are not numeric_std's and std_logic_1164's there: a package that clashes, a
 * clause that rules one out or names only part of numeric_std, or a name of the student's own.
 */
function conversionUse(conversion: string, place: CalculationPlace): LibraryUse | undefined {
  const { lines, line, declarations } = place;
  const isHidden = (name: string) => declarations.objectAt(name, line) !== undefined || declarations.declaresFunction(name) || declarations.declaresType(name);
  const isClashing = clashingPackageInUse(lines.join('\n'), NUMERIC_STD, line) !== undefined;
  const isWritable = !isClashing && mayUseNumericStdOperators(place) && !CONVERSION_NAMES.some(isHidden);
  return isWritable ? withNumericStd(libraryUseOf(conversion, place), place) : undefined;
}

/**
 * The `use` clause with numeric_std's when the file lacks it: every conversion needs
 * its `unsigned`, also one that only qualifies with it, `unsigned'(L & M)`, which is no call.
 */
function withNumericStd(use: LibraryUse | undefined, { lines, line }: CalculationPlace): LibraryUse | undefined {
  if (use === undefined || !lacksUseClause(lines, line, NUMERIC_STD)) return use;
  const needsOther = use.pkg !== undefined && use.pkg.name !== NUMERIC_STD.name;
  return needsOther ? undefined : { pkg: NUMERIC_STD };
}

/**
 * The advice on the calculation GHDL's caret is on: the conversion, with a Quick Fix
 * that writes it, and numeric_std's `use` clause when the file lacks it. The Quick Fix
 * only when the result has the target's bits: else the run would stop on them.
 */
function conversionAdvice(found: FoundOperation, calculation: Calculation, place: CalculationPlace): Advice | undefined {
  const written = calculation.target === undefined ? comparisonConversion(found, calculation) : assignedConversion(found, calculation);
  const use = written && conversionUse(written.conversion, place);
  if (written === undefined || use === undefined) return undefined;
  const names = vectorNames(found.operation, found.reader);
  const { operator, value } = calculation;
  const headline = typeText.vectorCalculation({ names, type: sharedTypeName(names, place), operator, conversion: written.conversion });
  const { fits, note } = fitsTarget(found, calculation.target);
  const { start, end } = found.operation;
  const advice = { headline: [headline, note].filter((text) => text !== undefined).join(' '), span: { start: value.start + start, end: value.start + end } };
  return fits ? { ...advice, fix: { ...written, conversion: spacedConversion(written, place), ...use } } : advice;
}

/** The conversion with a space where a word is right next to it: `if(A)+1=B` becomes `if unsigned(A)+1=unsigned(B)`. */
function spacedConversion({ start, written, conversion }: WrittenConversion, { lines, line }: CalculationPlace): string {
  const text = lines[line - 1] ?? '';
  return withSpaces(conversion, { before: text.charAt(start - 1), after: text.charAt(start + written.length) });
}

/** An arithmetic operator the student has not declared: which of theirs is meant is not read. */
function isLibraryArithmetic(operator: string, { declarations }: ValuePlace): boolean {
  return ARITHMETIC_OPERATORS.has(operator) && !declarations.declaresOperator(operator);
}

/** Whether a file that uses a legacy package or numeric_std_unsigned keeps its own arithmetic: `A + B` is ambiguous there, or is no mistake. */
function usesOtherArithmetic({ lines, line }: CalculationPlace): boolean {
  return addUseClause(lines.join('\n'), NUMERIC_STD_UNSIGNED, line) === undefined;
}

// ------------------------------------------------------------ public

/**
 * The type a vector of bits is declared with, in lower case: `std_ulogic_vector` of `A`
 * and of `SW(3 downto 0)`, but not `ram` of `mem(0)`, whose element is the vector.
 */
export function vectorTypeName(name: string, { line, declarations }: ValuePlace): string | undefined {
  const declared = declaredNameOf(name);
  const type = declared === undefined ? undefined : declarations.typeAt(declared, line);
  return standardFamily(type) === 'logicVector' ? type?.name.toLowerCase() : undefined;
}

/**
 * `text` with its outermost `std_logic_vector(…)` written `std_ulogic_vector(…)` when
 * `target` is one, also through a subtype or an array's element: Quartus Prime Lite
 * takes no other (§ 1.15).
 */
export function castAsTarget(text: string, target: string, place: ValuePlace): string {
  return castAs(text, targetVectorType(target, place));
}

/** As castAsTarget, for a parameter of type `typeText`: `std_ulogic_vector` or a subtype of it. */
export function castAsParameter(text: string, typeText: string, { line, declarations }: ValuePlace): string {
  const type = declarations.typeOf(typeText, line);
  const written = type?.kind === 'vector' ? (type.base ?? type.name) : typeText;
  return castAs(text, VECTOR_TYPES.find((vectorType) => vectorType === /^\w+/.exec(written)?.[0].toLowerCase()));
}

function castAs(text: string, vectorType: string | undefined): string {
  const [call] = namedParts(text);
  const isOuterCast = call !== undefined && call.whole.start === 0 && call.whole.end === text.length && call.name.text.toLowerCase() === LOGIC_VECTOR;
  return isOuterCast && vectorType === ULOGIC_VECTOR ? `${ULOGIC_VECTOR}${text.slice(call.name.end)}` : text;
}

/**
 * The advice for an arithmetic operator on vectors of bits, assigned to a vector of
 * bits or compared with one: the calculation with numeric_std's `unsigned`, which
 * Quartus Prime Lite compiles, with the Quick Fix when the result has the target's
 * bits. Undefined for any other operation, when the conversion cannot be written, and
 * when the file uses a package with arithmetic of its own for vectors of bits.
 */
export function adviseVectorCalculation(calculation: Calculation, place: CalculationPlace): VectorCalculationAdvice {
  if (!isLibraryArithmetic(calculation.operator, place) || usesOtherArithmetic(place)) return {};
  if (!mayUseNumericStdOperators(place)) return { advice: partialNumericStdAdvice(calculation), isOnly: true };
  const found = foundCalculation(calculation, place);
  const unsafe = unsafeLiteralAdvice(calculation, assignedNumberBits(found, calculation, place), place);
  if (unsafe !== undefined) return { advice: unsafe, isOnly: true };
  return foundAdvice(found, calculation, place);
}

/** The conversion, the only advice with its Quick Fix; else why a concatenation of bits keeps it from compiling, or the rest. */
function foundAdvice(found: FoundOperation | undefined, calculation: Calculation, place: CalculationPlace): VectorCalculationAdvice {
  const advice = found && conversionAdvice(found, calculation, place);
  if (advice?.fix !== undefined) return { advice, isOnly: true };
  // Also where the conversion does not read the calculation: `A + STEP = not (L & M)`.
  const located = found ?? locatedCalculation(calculation, place);
  const untyped = located && untypedBitsAdvice(located, calculation);
  return untyped === undefined ? withoutConversion(advice, calculation, place) : { advice: untyped, isOnly: true };
}

/**
 * The bits a number is cut to in an assigned calculation: the target's where the
 * conversion widens to them (`resize`), or writes none; else those of the vector beside
 * it (`S5 <= A + 16 + ('0' & B);` keeps the 4 bits of `A` for `16`).
 */
function assignedNumberBits(found: FoundOperation | undefined, calculation: Calculation, place: CalculationPlace): NumberBits {
  const bits = targetNumberBits(calculation.target, place);
  const written = found && assignedConversion(found, calculation);
  return typeof bits === 'number' && written !== undefined && !written.conversion.includes('resize(') ? 'vector' : bits;
}

/**
 * `(A + 1) & (not (L & M))`: a concatenation of single bits beside the calculation has
 * no type of its own, so no conversion compiles, and the older one would make the sum an
 * `integer`; says to give the bits a signal of their own.
 */
function untypedBitsAdvice(found: FoundOperation, calculation: Calculation): Advice | undefined {
  const { value, target } = calculation;
  const { whole, reader } = found;
  const cast = target === undefined ? undefined : targetVectorType(target, reader.place);
  const assigned = cast === undefined || outermostCalculation(found) !== whole ? undefined : untypedConcatenation(whole, cast, reader);
  const vector = untypedOperand(scopeAt(whole, calculation, reader.place), reader) ?? (target === undefined ? comparedUntypedBits(found) : assigned);
  if (vector === undefined) return undefined;
  return { headline: typeText.untypedBits(writtenText(vector, reader.text)), span: { start: value.start + vector.start, end: value.start + vector.end } };
}

/** The advice when the conversion has no Quick Fix: the only one when a single bit is where Quartus Prime Lite takes none. */
function withoutConversion(advice: Advice | undefined, calculation: Calculation, place: CalculationPlace): VectorCalculationAdvice {
  const unsupported = unsupportedOperandAdvice(calculation, place);
  // `W <= A + B + L`, `W` of 5 bits: a conversion that cannot widen says only that the
  // bits differ; the bit's advice says how, `resize(unsigned(A), 5)`. Where it cannot
  // either (`C <= S5 + L`, `C` of 4), the conversion's says that they differ.
  const isAnswered = advice?.fix === undefined && answersBits(calculation, place);
  if (unsupported !== undefined) return { advice: advice === undefined || isAnswered ? unsupported : advice, isOnly: true };
  return advice === undefined ? {} : { advice };
}

/** The bits a number is cut to in a calculation assigned to `target`; in a condition, the vector's beside it. */
function targetNumberBits(target: string | undefined, place: CalculationPlace): NumberBits {
  if (target === undefined) return 'vector';
  const type = typeOfValue(target, place);
  return numberBitsFor(type?.family, type?.bits);
}

/**
 * Whether the condition or value at GHDL's caret calls what the advice cannot type: a
 * function of the file's own (`val(B)`, `zero_word`), or a conversion it does not know
 * (`word_t(U)`, `std_logic(B(0))`). What it gives is not read, so no advice guesses it (§ 1.15).
 */
export function callsOwnFunction(calculation: Calculation, place: ValuePlace): boolean {
  const whole = parseOperations(calculation.value.text);
  // Only in the condition at GHDL's caret: not `ready(B)` of `ready(B) and A + 1 = C`.
  const scope = whole && scopeAt(whole, calculation, place);
  return scope !== undefined && leavesIn(scope).some((leaf) => isUntypedCall(leaf, calculation.value.text, place));
}

/** `val(B)` and `zero_word` of a function of the file's own, `std_logic(B(0))`: a call whose type the advice does not know. */
function isUntypedCall(leaf: Expression, text: string, place: ValuePlace): boolean {
  const { declarations, line } = place;
  const name = /^[\s(]*(?<name>[a-z]\w*)\s*(?<call>\()?/i.exec(writtenText(leaf, text))?.groups;
  if (name?.name === undefined || declarations.objectAt(name.name, line) !== undefined) return false;
  return declarations.declaresFunction(name.name) || (name.call !== undefined && typeOfExpression(leaf, text, place) === undefined);
}

/**
 * Advice on a calculation in an argument (`f(A + L)`) that no conversion of it would
 * help in Quartus Prime Lite, or that would keep a number it does not take as written;
 * `bits`, those a number is cut to there. Undefined where a conversion may, or the file has other arithmetic.
 */
export function adviseArgumentCalculation(calculation: Calculation, place: CalculationPlace, bits: NumberBits): Advice | undefined {
  const isOwnArithmetic = !isLibraryArithmetic(calculation.operator, place) || usesOtherArithmetic(place);
  if (isOwnArithmetic) return undefined;
  if (!mayUseNumericStdOperators(place)) return partialNumericStdAdvice(calculation);
  return unsafeLiteralAdvice(calculation, bits, place) ?? untypedArgumentAdvice(calculation, place) ?? unsupportedOperandAdvice(calculation, place);
}

/** `f(A + (not (L & M)))`: bits of no one type in the calculation of an argument, as in an assignment. */
function untypedArgumentAdvice(calculation: Calculation, place: CalculationPlace): Advice | undefined {
  const located = locatedCalculation(calculation, place);
  const vector = located && untypedOperand(scopeAt(located.whole, calculation, place), located.reader);
  const { value } = calculation;
  return vector && { headline: typeText.untypedBits(writtenText(vector, value.text)), span: { start: value.start + vector.start, end: value.start + vector.end } };
}

/**
 * The advice, or, when its Quick Fix would make the calculation an `integer` where bits
 * are needed, `f((to_integer(unsigned(A)) + 1) & (L & M))` or `not (to_integer(…) + 1)`,
 * the advice to give the calculation a signal of its own, with no Quick Fix. Read from the
 * fix itself: a conversion to `unsigned`, `f('0' & (unsigned(A) + 1))`, keeps it.
 */
export function withoutIntegerAmongBits(advice: Advice | undefined, calculation: Calculation, place: CalculationPlace): Advice | undefined {
  const fixed = advice?.fix && fixedValue(advice.fix, calculation.value);
  const among = fixed === undefined ? undefined : integerAmongBits(fixed, place);
  const located = among === undefined ? undefined : locatedCalculation(calculation, place);
  if (among === undefined || located === undefined) return advice;
  return amongBitsAdvice(among, located, calculation.value) ?? advice;
}

/** Says to give the calculation a signal of its own, or, compared with bits of no one type, those bits. */
function amongBitsAdvice(operator: string, located: FoundOperation, value: Piece): Advice | undefined {
  const outer = arithmeticAround(located);
  const comparison = RELATIONAL_OPERATORS.has(operator) ? parentOf(located.whole, outer) : undefined;
  const other = comparison?.operands.find((operand) => operand !== outer);
  const spanOf = ({ start, end }: Expression) => ({ start: value.start + start, end: value.start + end });
  if (RELATIONAL_OPERATORS.has(operator)) return other && { headline: comparedBitsText(other, operator, located.reader), span: spanOf(other) };
  return { headline: typeText.calculationAmongBits(writtenText(outer, value.text), operator), span: spanOf(outer) };
}

/**
 * What to do with the bits an `integer` calculation is compared with by `operator`: give
 * bits of no one type a signal of their own, or else say what the other side must be.
 */
function comparedBitsText(other: Expression, operator: string, reader: ShapeReader): string {
  const written = writtenText(other, reader.text);
  if (isUntypedBits(other, reader)) return typeText.untypedBits(written);
  // Quartus Prime Lite finds no `&` for `T & ((L & M) sll 1)` converted (Error 10327), GHDL does.
  const shifted = operationsIn(other).find((operation) => SHIFT_OPERATORS.has(operation.operator) && isUntypedBits(operation, reader));
  return shifted === undefined ? typeText.comparedBits(written, operator) : typeText.untypedBits(writtenText(shifted, reader.text));
}

/** `A + 1` of `(A + 1) & (L & M)`: the operation at the caret and the arithmetic around it, not the `&`. */
function arithmeticAround({ whole, operation }: FoundOperation): Operation {
  const upward = pathTo(whole, operation).reverse();
  const run = upward.findIndex((step) => !isCalculation(step));
  return upward[run < 0 ? upward.length - 1 : Math.max(run - 1, 0)] ?? operation;
}

/** The value as the Quick Fix leaves it, and the part it changed; undefined when the fix is no conversion in it. */
interface FixedValue {
  readonly text: string;
  readonly changed: { readonly start: number; readonly end: number };
}

/** The value as `fix` leaves it; undefined when the fix is no conversion in it. */
function fixedValue(fix: QuickFix, value: Calculation['value']): FixedValue | undefined {
  if (fix.kind !== 'convertValue' && fix.kind !== 'convertOperand' && fix.kind !== 'convertArgument') return undefined;
  const at = fix.start - value.start;
  if (at < 0 || at + fix.written.length > value.text.length) return undefined;
  const text = value.text.slice(0, at) + fix.conversion + value.text.slice(at + fix.written.length);
  return { text, changed: { start: at, end: at + fix.conversion.length } };
}

/**
 * Bits that no `integer` compares with: a `std_logic_vector` or `std_ulogic_vector` (`not
 * B`), bits as written (`"0001"`) or bits of no one type (`T & (not (L & M))`). Not with
 * an `unsigned` or a `signed` in it: `('0' & U)` is an `unsigned`.
 */
function isBitsSide(operand: Expression, reader: ShapeReader): boolean {
  const type = vectorTypeOf(operand, reader.text, reader.place);
  const isBits = type === ANY_VECTOR_TYPE || (type !== undefined && LOGIC_VECTOR_TYPES.has(type.toLowerCase()));
  return (isBits || takesBits(operand)) && !hasNumbersIn(operand, reader);
}

/** The vectors of bits that numeric_std does not calculate with. */
const LOGIC_VECTOR_TYPES: ReadonlySet<string> = new Set(['std_logic_vector', 'std_ulogic_vector']);

/** The operators that take bits only: `&`, `not`, a logical one and a shift. */
const takesBits = (expression: Expression): expression is Operation =>
  expression.kind === 'operation' && (expression.operator === '&' || expression.operator === 'not' || LOGICAL_OPERATORS.has(expression.operator) || SHIFT_OPERATORS.has(expression.operator));

/**
 * The operator that the fixed value gives an `integer` calculation where bits are needed:
 * `&`, `not`, a logical one or a shift taking it, or a comparison of it with such bits
 * (`to_integer(unsigned(A)) + 1 = T & (not (L & M))`). Only the calculation the fix
 * changed, and only one with no `unsigned` or `signed` in it: `U + to_integer(…)` is one.
 */
function integerAmongBits({ text, changed }: FixedValue, place: CalculationPlace): string | undefined {
  const reader = new ShapeReader(text, place);
  const isChanged = (operand: Expression) => operand.start <= changed.start && changed.end <= operand.end;
  // `to_integer(unsigned(A)) + 1 + val(B)` is an `unsigned`: `val` returns one.
  const isInteger = (operand: Expression): boolean => {
    const leaves = isCalculation(operand) && isChanged(operand) ? leavesIn(operand) : [];
    return leaves.some((leaf) => /^to_integer\s*\(/i.test(writtenText(leaf, text))) && !hasNumbersIn(operand, reader);
  };
  const bitsOf = (operation: Operation) => (SHIFT_OPERATORS.has(operation.operator) ? operation.operands.slice(0, 1) : operation.operands);
  const isCompared = (operation: Operation) =>
    RELATIONAL_OPERATORS.has(operation.operator) && operation.operands.some(isInteger) && operation.operands.some((operand) => isBitsSide(operand, reader));
  const whole = parseOperations(text);
  const operations = whole === undefined ? [] : operationsIn(whole);
  return operations.find((operation) => (takesBits(operation) && bitsOf(operation).some(isInteger)) || isCompared(operation))?.operator;
}

/**
 * Advice on a number or bits that another conversion would keep as written, where a
 * calculation with `unsigned` does not take them: a division by 0, bits other than 0
 * and 1 (`"000x"`), or a number with more bits than the target has (`C <= A + 16;`
 * into 4 bits); `targetBits`, the target's.
 */
function unsafeLiteralAdvice(calculation: Calculation, numberBits: NumberBits, place: CalculationPlace): Advice | undefined {
  const { value } = calculation;
  const whole = parseOperations(value.text);
  const scope = whole && scopeAt(whole, calculation, place);
  const reader = new ShapeReader(value.text, place);
  const problems = scope === undefined ? [] : [...writtenProblems(scope, reader), ...scopeNumberProblems(scope, calculation, { reader, numberBits })];
  const found = problems.find(({ headline }) => headline !== undefined);
  return found?.headline === undefined ? undefined : { headline: found.headline, span: { start: value.start + found.operand.start, end: value.start + found.operand.end } };
}

/** The numbers numeric_std would cut in `scope`; compared with an integer, only on the other side, which keeps its type: `A + 1 = U + 16`. */
function scopeNumberProblems(scope: Expression, { value, caret, operator }: Calculation, { reader, numberBits }: { readonly reader: ShapeReader; readonly numberBits: NumberBits }): PartProblem[] {
  // From `scope` itself, a part of the value's parse: `integerComparison` finds the caret's side by identity.
  const caretOperation = operationAt(scope, caret - value.start, operator);
  const other = integerComparison(scope, caretOperation, reader);
  return other === undefined ? numberProblems(scope, reader, numberBits) : numberProblems(other, reader, 'vector');
}

/**
 * The bits a number in the calculation is cut to: the result's (`'vector'`: of the
 * vector beside it) when it is calculated as an `unsigned`; none for an `integer`
 * (`N <= A + 16;` converts `A` instead).
 */
export type NumberBits = number | 'vector' | 'none';

/** The bits a number is cut to in a calculation for a target or parameter of `family`, of `bits`. */
export function numberBitsFor(family: string | undefined, bits: number | undefined): NumberBits {
  return family !== undefined && CASTABLE_FAMILIES.has(family) ? (bits ?? 'vector') : 'none';
}

/** A problem with a part of the calculation, and the part. */
interface PartProblem {
  readonly operand: Expression;
  readonly headline: string | undefined;
}

/** Bits that are no number (`"000x"`, `'2'`) anywhere in a side of a calculation or of its comparison, and a division by a written 0. */
function writtenProblems(scope: Expression, { text }: ShapeReader): PartProblem[] {
  // The other side of a comparison too: `"0000_0001"` of `D + 1 = "0000_0001"`.
  const isComparison = scope.kind === 'operation' && RELATIONAL_OPERATORS.has(scope.operator);
  const checked = isComparison ? [scope, ...calculationsIn(scope)] : calculationsIn(scope);
  return checked.flatMap(({ operator, operands }) => {
    const [, divisor] = operands;
    const byZero = DIVIDING_OPERATORS.has(operator) && divisor !== undefined && isWrittenZero(writtenText(divisor, text));
    const leaves = operands.flatMap(leavesIn).map((operand) => ({ operand, headline: bitsProblem(writtenText(operand, text).trim()) }));
    return byZero && divisor !== undefined ? [{ operand: divisor, headline: typeText.divisionByWrittenZero(writtenText(divisor, text).trim()) }, ...leaves] : leaves;
  });
}

/** The names and literals of `expression`. */
function leavesIn(expression: Expression): Expression[] {
  return expression.kind === 'operand' ? [expression] : expression.operands.flatMap(leavesIn);
}

/**
 * A number beside a vector or a calculation with more bits than numeric_std calculates
 * it in, which would cut it: the bits of the side beside it, or `numberBits` of the
 * target when the conversion widens the calculation to them (`resize`). Not a side that
 * may be longer (`A mod 16`), nor a number beside a number (`16 / 2`).
 */
function numberProblems(scope: Expression, reader: ShapeReader, numberBits: NumberBits): PartProblem[] {
  if (numberBits === 'none') return [];
  const widened = widenedCalculations(scope);
  return calculationsIn(scope).flatMap((calculation) =>
    calculation.operands.map((operand, i) => {
      const { operator, operands } = calculation;
      const besideBits = calculatedBits(operands[1 - i], reader);
      const bits = typeof numberBits === 'number' && besideBits !== undefined && widened.has(calculation) ? Math.max(besideBits, numberBits) : besideBits;
      const isChecked = bits !== undefined && !(LONGER_NUMBER_SIDES[operator] ?? []).includes(i);
      const written = writtenText(operand, reader.text).trim();
      return { operand, headline: isChecked && isLongerThan(written, bits) ? cutNumberText({ operator, side: i }, written, bits) : undefined };
    }),
  );
}

/**
 * What numeric_std does with a number longer than `bits`: it cuts it, except left of a
 * `/`, where it divides the whole number and cuts the quotient, and left of `rem`, where
 * it stops the run (GHDL 6's `numeric_std`).
 */
function cutNumberText({ operator, side }: { readonly operator: string; readonly side: number }, written: string, bits: number): string {
  if (side === 0 && operator === 'rem') return typeText.remainderOfLongerNumber(written, bits);
  return operator === '/' && side === 0 ? typeText.quotientLongerThanResult(written, bits) : typeText.numberLongerThanResult(written, bits);
}

/**
 * The calculations the conversion may widen to the target's bits: the value's own, and
 * down through the operators whose operands it widens (`valueRewrite.ts`); not one in a
 * concatenation (`(A + 16) & U`) or a product (`(A + 16) * 2`), which keeps the bits of `A`.
 * A number beside a vector in the value's own product (`count * 16`) is the older
 * advice's, which says how numeric_std cuts it.
 */
function widenedCalculations(scope: Expression): ReadonlySet<Operation> {
  const chain = (expression: Expression): Operation[] => (isCalculation(expression) ? [expression, ...(isWidened(expression) ? expression.operands.flatMap(chain) : [])] : []);
  return new Set(chain(scope));
}

/**
 * `A + 16 = N`, `A + 16 > 20`, `A + 16 > U`: compared with an `integer` or an
 * `unsigned`, the conversion makes each vector an `integer` and calculates with integers.
 * Not with an `unsigned` on the side of GHDL's caret, `A + U + 16 = N`, which it calculates as one.
 * The other side, which keeps its type; undefined when the comparison is no such one.
 */
function integerComparison(scope: Expression, caretOperation: Operation | undefined, { text, place }: ShapeReader): Expression | undefined {
  if (scope.kind !== 'operation' || !RELATIONAL_OPERATORS.has(scope.operator) || caretOperation === undefined) return undefined;
  const familyOf = (operand: Expression) => typeOfExpression(operand, text, place)?.family ?? '';
  // The side with GHDL's caret, and the other, which may be a calculation too: `A + 16 > N + 1`.
  const side = scope.operands.find((operand) => pathTo(operand, caretOperation).length > 0);
  const other = scope.operands.find((operand) => operand !== side);
  const hasNumbers = side === undefined || hasNumbersIn(side, new ShapeReader(text, place));
  // `A + 16 > U`: an integer compares with an `unsigned` too; `-1` is a number.
  // `-N - 1`, `abs N`: a calculation of numbers, signs and `abs` included, is one.
  const isNumber = (operand: Expression): boolean =>
    ['integer', ...NUMBER_FAMILIES].includes(familyOf(operand)) ||
    // `(U & '0')`, with an `unsigned` in it, is one.
    (takesBits(operand) && hasNumbersIn(operand, new ShapeReader(text, place))) || isNumberCalculation(operand);
  // `V + ('0' & L)`: an `unsigned` makes the calculation one.
  const isNumberCalculation = (operand: Expression) =>
    operand.kind === 'operation' && NUMBER_OPERATORS.has(operand.operator) && (operand.operands.every(isNumber) || hasNumbersIn(operand, new ShapeReader(text, place)));
  return !hasNumbers && other !== undefined && isNumber(other) ? other : undefined;
}

/** Whether an `unsigned` or a `signed` is in `expression`: `U` of `A + U`. */
function hasNumbersIn(expression: Expression, { text, place }: ShapeReader): boolean {
  return leavesIn(expression).some((leaf) => NUMBER_FAMILIES.has(typeOfExpression(leaf, text, place)?.family ?? ''));
}

/** The operators of a calculation with integers, `abs` and `**` included. */
const NUMBER_OPERATORS: ReadonlySet<string> = new Set([...ARITHMETIC_OPERATORS, 'abs', '**']);

/** The types numeric_std calculates with. */
const NUMBER_FAMILIES: ReadonlySet<string> = new Set(['unsigned', 'signed']);

/** The bits of a vector, or of a calculation of vectors, `unsigned`s and numbers: 4 of `A + U`, 8 of `A * U`. */
function calculatedBits(expression: Expression | undefined, reader: ShapeReader): number | undefined {
  if (expression === undefined) return undefined;
  const width = reader.shapeOf(expression)?.width;
  if (typeof width === 'number') return width > 0 ? width : undefined;
  return expression.kind === 'operand' ? vectorBits(expression, reader) : ruledBits(expression, reader);
}

/**
 * The bits of a calculation by numeric_std's rule for its operator, none for two numbers;
 * a shift, a `not` and a logical operation keep their vector's: 4 of `U sll 1`; a
 * concatenation has its sides' together.
 */
function ruledBits(operation: Operation, reader: ShapeReader): number | undefined {
  const { operator, operands } = operation;
  if (keepsVectorBits(operator)) return keptBits(operation, reader);
  if (operator === '&') return concatenatedBits(operation, reader);
  const rule = RESULT_BITS[operator];
  const [left, right] = operands.map((operand) => calculatedWidth(operand, reader));
  const hasVector = typeof left === 'number' || typeof right === 'number';
  return rule === undefined || left === undefined || right === undefined || !hasVector ? undefined : rule(left, right);
}

const keepsVectorBits = (operator: string): boolean => SHIFT_OPERATORS.has(operator) || LOGICAL_OPERATORS.has(operator) || operator === 'not';

/** The bits of a concatenation: its sides' added, a single bit one: 5 of `'0' & U`. */
function concatenatedBits({ operands }: Operation, reader: ShapeReader): number | undefined {
  const sides = operands.map((side) => (isSingleBit(side, reader.text, reader.place) ? 1 : calculatedBits(side, reader)));
  return sides.every((bits): bits is number => bits !== undefined) ? sides.reduce((sum, bits) => sum + bits, 0) : undefined;
}

/** The bits of a shift or `not` (its vector's), or of a logical operation (a known side's: both have the same). */
function keptBits({ operator, operands }: Operation, reader: ShapeReader): number | undefined {
  const sides = SHIFT_OPERATORS.has(operator) ? operands.slice(0, 1) : operands;
  return sides.map((side) => calculatedBits(side, reader)).find((bits) => bits !== undefined);
}

/** A side's bits as numeric_std's rules take them: a number, written or named (`K`), or a single bit has none of its own. */
function calculatedWidth(expression: Expression | undefined, reader: ShapeReader): Width | undefined {
  if (expression === undefined) return undefined;
  return hasNoBitsOfItsOwn(expression, reader) ? 'scalar' : calculatedBits(expression, reader);
}

/** A number, written or named, or a single bit: in `+` or `-`, `T + L` has the bits of `T`. */
function hasNoBitsOfItsOwn(expression: Expression, { text, place }: ShapeReader): boolean {
  const isWritten = WRITTEN_VALUE.exec(writtenText(expression, text))?.groups?.number !== undefined;
  return isWritten || isIntegerValue(expression, { text, place }) || isSingleBit(expression, text, place);
}

/** `N`, an `integer`, and a calculation of them: `N * 2`. */
function isIntegerValue(expression: Expression, reader: TextAndPlace): boolean {
  if (typeOfExpression(expression, reader.text, reader.place)?.family === 'integer') return true;
  const isNumber = (operand: Expression) => isIntegerValue(operand, reader) || WRITTEN_VALUE.exec(writtenText(operand, reader.text))?.groups?.number !== undefined;
  // `abs (N - 1)` too.
  return expression.kind === 'operation' && NUMBER_OPERATORS.has(expression.operator) && expression.operands.every(isNumber);
}

/** The bits of a vector or an `unsigned` as declared. */
function vectorBits(expression: Expression, { text, place }: ShapeReader): number | undefined {
  const type = typeOfExpression(expression, text, place);
  const bits = type && CASTABLE_FAMILIES.has(type.family) ? type.bits : undefined;
  return bits !== undefined && bits > 0 ? bits : undefined;
}

/** What is wrong with bits as written: some that are neither 0 nor 1 (`"000x"`, `'X'`), or no `std_logic` value (`'2'`). */
function bitsProblem(written: string): string | undefined {
  // `B"00_01"` takes an `_` between two bits; `"00__01"` and `"_0001"` none anywhere.
  if (/^"[01_]*_[01_]*"$/.test(written)) return typeText.underscoreInBits(written, /^"[01]+(?:_[01]+)*"$/.test(written));
  if (isNotLogicValue(written)) return typeText.notLogicValue(written);
  return isNotBinary(written) || isNotBinaryBit(written) ? typeText.notBinaryBits(written) : undefined;
}

/** `'X'`: a `std_logic` value that is no number to calculate with. */
const isNotBinaryBit = (written: string): boolean => LOGIC_LITERAL.test(written) && !/^'[01]'$/.test(written);

/** `'2'`: a character that no `std_logic` is. */
function isNotLogicValue(written: string): boolean {
  return WRITTEN_VALUE.exec(written)?.groups?.bit !== undefined && !LOGIC_LITERAL.test(written);
}

/** The digits each notation takes: a quoted vector only bits, a bit string `_` between them too. */
const NOTATION_DIGITS: Readonly<Record<string, RegExp>> = { '': /^[01]*$/, b: /^[01_]*$/, o: /^[0-7_]*$/, x: /^[\da-f_]*$/i };

/** `"000x"`, `B"000X"`, `"0000_0001"`: bits or digits that are no number in their notation. */
function isNotBinary(written: string): boolean {
  const digits = WRITTEN_VALUE.exec(written)?.groups?.digits;
  const notation = NOTATION_DIGITS[written.slice(0, written.indexOf('"')).toLowerCase()];
  return digits !== undefined && notation !== undefined && !notation.test(digits);
}

/** A whole number with more than `bits` bits: `16` beside 4. */
function isLongerThan(written: string, bits: number): boolean {
  const number = WRITTEN_VALUE.exec(written)?.groups?.number;
  return number !== undefined && Number(number.replace(/_/g, '')) >= 2 ** bits;
}

/** A single bit or a vector where Quartus Prime Lite's numeric_std takes none: `A + L`, `B and L`, `B and C` (§ 1.15). */
function unsupportedOperandAdvice(calculation: Calculation, place: CalculationPlace): Advice | undefined {
  const { value } = calculation;
  const whole = parseOperations(value.text);
  const scope = whole && scopeAt(whole, calculation, place);
  if (scope === undefined) return undefined;
  const bit = bitBesideVector(scope, value, place);
  return bit === undefined ? (vectorAndBitAdvice(scope, value, place) ?? vectorTypesAdvice(scope, value, place)) : bitAdvice(bit, place, calculation);
}

/**
 * The part of `whole` that GHDL's caret is in, inside an `and`, `or` or `not` of
 * conditions around it: `A + 1 = N` of `A + 1 = N and U + L = U`, and of `not (A + 1 = N)`.
 */
function scopeAt(whole: Expression, { operator, caret, value }: Calculation, place: ValuePlace): Expression {
  const operation = operationAt(whole, caret - value.start, operator);
  const path = operation === undefined ? [] : pathTo(whole, operation);
  // `is_zero(B) and A + 16 = N`: a call of no known type beside the caret's condition may be a `boolean`.
  // `not is_zero(B)` too: through `not` and `and`.
  const mayBeCondition = (operand: Expression): boolean =>
    isCondition(operand, value.text, place) ||
    (operand.kind === 'operand' ? typeOfExpression(operand, value.text, place) === undefined : CONDITION_OPERATORS.has(operand.operator) && operand.operands.every(mayBeCondition));
  const isConditions = (node: Operation) => CONDITION_OPERATORS.has(node.operator) && node.operands.some((operand) => isCondition(operand, value.text, place)) && node.operands.every(mayBeCondition);
  const lastConditions = path.map(isConditions).lastIndexOf(true);
  return path[lastConditions + 1] ?? whole;
}

/** The operators of conditions: `and`, `or` and the rest, and `not`. */
const CONDITION_OPERATORS: ReadonlySet<string> = new Set([...LOGICAL_OPERATORS, 'not']);

/** A comparison, a `boolean`, or an `and` or `not` of them: not `(A + B) and L`, which is a vector. */
function isCondition(expression: Expression, text: string, place: ValuePlace): boolean {
  if (expression.kind === 'operation' && RELATIONAL_OPERATORS.has(expression.operator)) return true;
  if (expression.kind === 'operation' && CONDITION_OPERATORS.has(expression.operator)) return expression.operands.every((operand) => isCondition(operand, text, place));
  return EDGE_CALL.test(writtenText(expression, text)) || typeOfExpression(expression, text, place)?.family === 'boolean';
}

/** `rising_edge(L)`, a `boolean`. */
const EDGE_CALL = /^(?:rising|falling)_edge\s*\(/i;

/** The operations from `expression` down to `operation`, both included; none when it is not in it. */
function pathTo(expression: Expression, operation: Operation): Operation[] {
  if (expression === operation) return [operation];
  if (expression.kind === 'operand') return [];
  const below = expression.operands.map((operand) => pathTo(operand, operation)).find((path) => path.length > 0);
  return below === undefined ? [] : [expression, ...below];
}

/** Says to cast one side of `B and C`, a `std_ulogic_vector` and a `std_logic_vector`. */
function vectorTypesAdvice(scope: Expression, value: Piece, place: CalculationPlace): Advice | undefined {
  const operation = operationsIn(scope).find((each) => mixesVectorTypes(each, value.text, place));
  if (operation === undefined) return undefined;
  const headline = typeText.vectorTypes(writtenText(operation, value.text), operation.operator);
  return { headline, span: { start: value.start + operation.start, end: value.start + operation.end } };
}

/** Says to write the bit of `B and L` as a vector as long as `B`: `(B'range => L)`. */
function vectorAndBitAdvice(scope: Expression, value: Piece, place: CalculationPlace): Advice | undefined {
  const operation = operationsIn(scope).find((each) => mixesVectorAndBit(each, value.text, place));
  if (operation === undefined) return undefined;
  const isBit = (operand: Expression) => isSingleBit(operand, value.text, place);
  const bit = writtenText(operation.operands.find(isBit) ?? operation, value.text);
  const vector = writtenText(operation.operands.find((operand) => !isBit(operand)) ?? operation, value.text);
  const asVector = /^\w+$/.test(vector) ? `(${vector}'range => ${bit})` : undefined;
  const headline = typeText.vectorAndBit(writtenText(operation, value.text), operation.operator, asVector);
  return { headline, span: { start: value.start + operation.start, end: value.start + operation.end } };
}

/**
 * The advice on a calculation, and whether it is the only one: another conversion would
 * not compile in Quartus Prime Lite either, or would keep a number it does not take.
 */
export interface VectorCalculationAdvice {
  readonly advice?: Advice;
  readonly isOnly?: boolean;
}

/** `use ieee.numeric_std.unsigned;` makes `unsigned` visible, but not its operators. */
function partialNumericStdAdvice({ operator, value }: Calculation): Advice {
  return { headline: typeText.partialNumericStd(operator), span: { start: value.start, end: value.end } };
}

/** A single bit beside a vector in `+` or `-`, in the value: `L` of `U + L`, and where it is. */
interface BitSide {
  readonly bit: Expression;
  /** The vector beside it. */
  readonly other: Expression;
  /** The arithmetic around it, all of it: `A + L + B` of `U <= A + L + B`. */
  readonly chain: Operation;
  /** What the arithmetic is compared with: `20` of `A + L + 16 = 20`. */
  readonly compared?: Expression;
  readonly operator: string;
  readonly text: string;
  readonly start: number;
}

/**
 * The first single bit calculated with in `value`, whatever the calculation's target:
 * `U <= A + L;` too. Quartus Prime Lite's numeric_std has no `+` for it (§ 1.15).
 */
/** The operation of a bit beside a vector, and the bit: `A + L` and `L` of `A + L + '1'`. */
function bitOperation(scope: Expression, { text }: Piece, place: CalculationPlace): { readonly operation: Operation; readonly bit: Expression } | undefined {
  const isBit = (operand: Expression) => isSingleBit(operand, text, place);
  // `(not L) + 1`: a calculated bit is no vector.
  const isVector = (operand: Expression) => !isBit(operand) && isVectorOperand(operand, { text, place });
  const operations = calculationsIn(scope).filter(({ operator, operands }) => BIT_OPERATORS.has(operator) && operands.some(isBit) && operands.some(isVector));
  // `A + L + '1'`: `L`, which needs its conversion, before `'1'`, written as `1`.
  const isCalculatedBit = (operand: Expression) => isBit(operand) && writtenNumberBit(writtenText(operand, text)) === undefined;
  const operation = operations.find(({ operands }) => operands.some(isCalculatedBit)) ?? operations[0];
  const bit = operation?.operands.find(isCalculatedBit) ?? operation?.operands.find(isBit);
  return operation && bit && { operation, bit };
}

/** `A`, `U` and `A + B`: a vector beside a bit; not `2 * N`. */
function isVectorOperand(operand: Expression, reader: TextAndPlace): boolean {
  if (operand.kind === 'operation') return !isIntegerValue(operand, reader);
  return CASTABLE_FAMILIES.has(typeOfExpression(operand, reader.text, reader.place)?.family ?? '');
}

function bitBesideVector(scope: Expression, value: Piece, place: CalculationPlace): BitSide | undefined {
  const { operation, bit } = bitOperation(scope, value, place) ?? {};
  const other = operation?.operands.find((operand) => operand !== bit);
  if (operation === undefined || bit === undefined || other === undefined) return undefined;
  const { chain, compared } = arithmeticAroundBit(scope, operation);
  return { bit, other, chain, compared, operator: operation.operator, text: value.text, start: value.start };
}

/** The arithmetic around the bit's operation, all of it, and what it is compared with: `A + L + 16` and `20` of `A + L + 16 = 20`. */
function arithmeticAroundBit(scope: Expression, operation: Operation): { readonly chain: Operation; readonly compared?: Expression } {
  const upward = pathTo(scope, operation).reverse();
  const run = upward.findIndex((step) => !isCalculation(step));
  const at = run < 0 ? upward.length - 1 : Math.max(run - 1, 0);
  const chain = upward[at] ?? operation;
  const parent = upward[at + 1];
  const isCompared = parent?.kind === 'operation' && RELATIONAL_OPERATORS.has(parent.operator);
  return { chain, compared: isCompared ? parent.operands.find((operand) => operand !== chain) : undefined };
}

/** Says to write the single bit as a vector, or as the number, and each vector as an `unsigned`: wide enough for the carry, or as numbers for an `integer`. */
function bitAdvice(side: BitSide, place: CalculationPlace, calculation: Calculation): Advice {
  const { bit, operator, text, start } = side;
  const written = writtenText(bit, text);
  const asVector = bitText(side, place);
  const span = { start: start + bit.start, end: start + bit.end };
  const note = writtenBitsNote(side, place);
  // `N <= A + L`, `N` an `integer`: calculated with numbers, or the carry is lost.
  if (isIntegerResult(side, calculation, place)) return { headline: integerBitText(side, place) + note, span };
  // `V <= A + L`, `V` of 5 bits: each vector as wide as the result, or `A + L` has 4, and no carry.
  const bits = widenedBits(side, { calculation, place });
  // `U <= A + L + B`: each vector of bits among the operands of the arithmetic needs its conversion too.
  const vector = bitVectorOf(side, place, bits);
  const converted = vector && withoutOuterParentheses(unsignedText(vector, { text, place }) ?? writtenText(vector, text));
  if (bits !== undefined) return { headline: typeText.bitInWiderCalculation(written, operator, { asVector, bits, converted }) + note, span };
  if (converted === undefined) return { headline: typeText.bitBesideUnsigned(written, operator, asVector) + note, span };
  return { headline: typeText.bitBesideVector(written, operator, { asVector, converted }) + note, span };
}

/** `('0' & L)`, or `1` of `'1'`; beside a 1-bit vector, `unsigned'(0 => L)`, so that the sum keeps its one bit. */
function bitText({ bit, other, text }: BitSide, place: CalculationPlace): string {
  const written = writtenText(bit, text);
  const isBesideOneBit = calculatedBits(other, new ShapeReader(text, place)) === 1 && writtenNumberBit(written) === undefined;
  return isBesideOneBit ? `unsigned'(0 => ${withoutOuterParentheses(written)})` : bitAsVector(bit, text).text;
}

/** `A` of `U <= A + L + B`, and `(A & C)`: the first vector of bits among the operands of the arithmetic, with fewer than `bits` when given. */
function bitVectorOf({ chain, text }: BitSide, place: CalculationPlace, bits?: number): Expression | undefined {
  const reader = { text, place };
  const isNarrower = (unit: Expression) => bits === undefined || (calculatedBits(unit, new ShapeReader(text, place)) ?? bits) < bits;
  return arithmeticUnits(chain, reader).find((unit) => (isLogicVector(unit, reader) || logicPartsOf(unit, reader).length > 0) && isNarrower(unit));
}

/** A vector of bits, `std_ulogic_vector` or `std_logic_vector`, not a single bit. */
function isLogicVector(part: Expression, { text, place }: TextAndPlace): boolean {
  return LOGIC_VECTOR_TYPES.has(vectorTypeOf(part, text, place)?.toLowerCase() ?? '') && !isSingleBit(part, text, place);
}

/** `A` and `C` of `A & C`, of `not (A & C)` and of `A xor C`: the vectors of bits in a concatenation or a logical operation. */
function logicPartsOf(vector: Expression, reader: TextAndPlace): Expression[] {
  const isConcatenation = vector.kind === 'operation' && (vector.operator === '&' || vector.operator === 'not' || LOGICAL_OPERATORS.has(vector.operator));
  return isConcatenation ? leavesIn(vector).filter((leaf) => isLogicVector(leaf, reader)) : [];
}

/** `unsigned(A)`, `(unsigned(A) & unsigned(C))`, and `U` of an `unsigned`: the vector as one; undefined for bits of no one type. */
function unsignedText(vector: Expression, reader: TextAndPlace): string | undefined {
  const { text, place } = reader;
  if (isLogicVector(vector, reader)) return `unsigned(${withoutOuterParentheses(writtenText(vector, text))})`;
  const parts = logicPartsOf(vector, reader).map((part) => ({ part, text: `unsigned(${withoutOuterParentheses(writtenText(part, text))})` }));
  if (parts.length > 0) return rewrittenText(vector, parts, text);
  // `('0' & U)` keeps its parentheses: `+` and `&` take their operands in turn.
  return hasNumbersIn(vector, new ShapeReader(text, place)) ? text.slice(vector.start, vector.end).trim() : undefined;
}

/** Whether the bit's advice says how to get the bits that the result goes to: by `resize`, or with numbers. */
function answersBits(calculation: Calculation, place: CalculationPlace): boolean {
  const whole = parseOperations(calculation.value.text);
  const scope = whole && scopeAt(whole, calculation, place);
  const side = scope && bitBesideVector(scope, calculation.value, place);
  return side !== undefined && (isIntegerResult(side, calculation, place) || widenedBits(side, { calculation, place }) !== undefined);
}

/** Whether the arithmetic is all that goes to an `integer`: `N <= A + L`, or a parameter of one; not `N <= (A + L) & M`. */
function isIntegerResult(side: BitSide, { target, parameterFamily }: Calculation, place: CalculationPlace): boolean {
  // `A + L + 16 = 20`: compared with a number, it is one where `16` would be cut to the
  // 4 bits of `A`; `A(0 downto 0) + L = 0` keeps its one bit.
  // `A + L + 16 = V` too: a number compares with an `unsigned`.
  const isNumberCompared = (compared: Expression) => isIntegerValue(compared, { text: side.text, place }) || hasNumbersIn(compared, new ShapeReader(side.text, place));
  if (side.compared !== undefined) return isNumberCompared(side.compared) && hasNumberCut(side, place);
  const family = target === undefined ? parameterFamily : typeOfValue(target, place)?.family;
  return family === 'integer' && isWholeChain(side);
}

/** Whether a number written in the arithmetic does not fit in the bits of its widest vector: `16` of `A + L + 16`, `A` of 4. */
function hasNumberCut({ chain, text }: BitSide, place: CalculationPlace): boolean {
  const units = arithmeticUnits(chain, { text, place });
  const numberOf = (unit: Expression) => Number((WRITTEN_VALUE.exec(writtenText(unit, text))?.groups?.number ?? '').replace(/_/g, ''));
  const numbers = units.map(numberOf).filter((number) => number > 0);
  const widths = units.filter((unit) => !isSingleBit(unit, text, place) && !isIntegerValue(unit, { text, place })).map((unit) => calculatedBits(unit, new ShapeReader(text, place)) ?? 0);
  const bits = Math.max(0, ...widths);
  return bits > 0 && numbers.some((number) => number >= 2 ** bits);
}

/** `to_integer(unsigned(A))` and `to_integer(unsigned'(0 => L))`: each operand of the arithmetic as a number. */
function integerBitText({ bit, chain, operator, text }: BitSide, place: CalculationPlace): string {
  const reader = { text, place };
  const vector = arithmeticUnits(chain, { text, place }).find((unit) => !isSingleBit(unit, text, place) && !isIntegerValue(unit, reader));
  const written = withoutOuterParentheses(writtenText(bit, text));
  const bitNumber = writtenNumberBit(written) ?? `to_integer(unsigned'(0 => ${written}))`;
  const vectorNumber = vector && `to_integer(${asNumberVector(vector, { text, place })})`;
  return typeText.bitToInteger(writtenText(bit, text), operator, { bitNumber, vectorNumber });
}

/** `unsigned(A)` of a vector of bits, `U` of an `unsigned`, `unsigned'(SW(1) & SW(0))` of bits of no one type. */
function asNumberVector(vector: Expression, reader: TextAndPlace): string {
  // `A & C`, a `std_ulogic_vector` and a `std_logic_vector`: each converted, `unsigned(A) & unsigned(C)`.
  const converted = unsignedText(vector, reader);
  return withoutOuterParentheses(converted ?? `unsigned'(${withoutOuterParentheses(writtenText(vector, reader.text))})`);
}

/** `whole` as written, with each of `parts` in it written as its `text`; `not unsigned(A)` of `not(A)`, a space kept. */
function rewrittenText(whole: Expression, parts: readonly { readonly part: Expression; readonly text: string }[], text: string): string {
  const later = [...parts].sort((a, b) => b.part.start - a.part.start);
  const rewrite = (written: string, { part, text: instead }: { readonly part: Expression; readonly text: string }) => {
    const at = { start: part.start - whole.start, end: part.end - whole.start };
    const gap = /\w$/.test(written.slice(0, at.start)) && /^\w/.test(instead) ? ' ' : '';
    return `${written.slice(0, at.start)}${gap}${instead}${written.slice(at.end)}`;
  };
  return later.reduce(rewrite, text.slice(whole.start, whole.end));
}

/**
 * The bits to widen a vector to, so that the sum keeps its carry: 5 of `W <= A + B + L`
 * and of `f(A + B + M)`, `W` and `f`'s parameter of 5 bits. Only for a sum or a difference
 * that is all the value: a product has the bits of both, and `(A + L) & M` its own.
 */
function widenedBits(side: BitSide, { calculation, place }: { readonly calculation: Calculation; readonly place: CalculationPlace }): number | undefined {
  const { chain, text } = side;
  const reader = { text, place };
  // `A + B + (not L)`: the `not` is in an operand, not in the sum.
  const isSum = arithmeticOperators(chain, reader).every((operator) => operator === '+' || operator === '-');
  const { target, parameterBits } = calculation;
  const resultBits = target === undefined ? parameterBits : widthOf(target, place.line, place.declarations);
  // `S5 <= A + D + L`, `D` of 8 bits: wider than the result, which no `resize` of `A` helps;
  // `S5 <= A + L + C5`, `C5` of 5: `A` still needs it.
  const vectors = arithmeticUnits(chain, { text, place }).filter((unit) => !isSingleBit(unit, text, place) && !isIntegerValue(unit, reader));
  const widths = vectors.map((unit) => calculatedBits(unit, new ShapeReader(text, place)));
  const fits = (bits: number | undefined) => resultBits !== undefined && bits !== undefined && bits <= resultBits;
  const isWider = widths.every(fits) && widths.some((bits) => bits !== resultBits);
  return isSum && isWholeChain(side) && isWider ? resultBits : undefined;
}

/** Whether the arithmetic around the bit is all the value: not `(A + L) & M`. */
function isWholeChain({ chain, text }: BitSide): boolean {
  return withoutOuterParentheses(text.trim()) === withoutOuterParentheses(text.slice(chain.start, chain.end));
}

/** `Write '1' as the number 1.` of `A + L + '1'`: the written bits beside the one advised. */
function writtenBitsNote({ bit, chain, text }: BitSide, place: CalculationPlace): string {
  const written = arithmeticUnits(chain, { text, place }).filter((unit) => unit !== bit && isSingleBit(unit, text, place) && writtenNumberBit(writtenText(unit, text)) !== undefined);
  const [first] = written;
  return first === undefined ? '' : ` ${typeText.writtenBitAsNumber(writtenText(first, text).trim(), writtenNumberBit(writtenText(first, text)) ?? '')}`;
}

/** `+`, `*` of `A * B + L`: the operators of the arithmetic, not those in its operands; `2 * N`, a number, is one. */
function arithmeticOperators(expression: Expression, reader: TextAndPlace): string[] {
  if (!isCalculation(expression) || isIntegerValue(expression, reader)) return [];
  return [expression.operator, ...expression.operands.flatMap((operand) => arithmeticOperators(operand, reader))];
}

/** `A`, `L` and `B` of `A + L + B`: the operands of the arithmetic, a concatenation or a `not` one whole. */
function arithmeticUnits(expression: Expression, reader: TextAndPlace): Expression[] {
  // `(N - 1)`, a number, is one.
  const isOperand = !isCalculation(expression) || isIntegerValue(expression, reader);
  return isOperand ? [expression] : expression.operands.flatMap((operand) => arithmeticUnits(operand, reader));
}

/** The operation at GHDL's caret in the value, whatever its sides. */
function locatedCalculation({ operator, value, caret }: Calculation, place: CalculationPlace): FoundOperation | undefined {
  const expression = isLibraryArithmetic(operator, place) ? parseOperations(value.text) : undefined;
  if (expression === undefined || usesOtherArithmetic(place)) return undefined;
  const operation = operationAt(expression, caret - value.start, operator);
  return operation && { whole: expression, operation, reader: new ShapeReader(value.text, place) };
}

/** The calculation with vectors of bits at GHDL's caret, assigned to a vector of bits or compared with one. */
function foundCalculation(calculation: Calculation, place: CalculationPlace): FoundOperation | undefined {
  const found = locatedCalculation(calculation, place);
  const isVectorCalculation = found !== undefined && found.reader.shapeOf(outermostCalculation(found)) !== undefined && isUsedAsVector(found, calculation.target);
  return isVectorCalculation ? found : undefined;
}
