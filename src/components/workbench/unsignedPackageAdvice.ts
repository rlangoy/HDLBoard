// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * `SUM <= A + B;` with `A` and `B` of type `std_ulogic_vector` has no `+` until the
 * file uses numeric_std_unsigned, which calculates with vectors of bits as unsigned
 * numbers. The advice is that `use` clause, as a Quick Fix, and not a conversion of
 * each operand (docs/editor_diagnostics_range_and_type_advice.md § 1.14). Pure.
 */

import type { Advice } from './diagnosticAdvice';
import { typeText } from './diagnosticText';
import { typeOfExpression, typeOfValue, type ValuePlace, type ValueType } from './operationTypes';
import { addUseClause, clashingPackageInUse, mayUseName, usedNames } from './useClauseFix';
import { namedParts, widthOf, withoutOuterParentheses, type Piece } from './vhdlExpression';
import { ARITHMETIC_OPERATORS, parseOperations, RELATIONAL_OPERATORS, SHIFT_OPERATORS, type Expression, type Operation } from './vhdlOperations';
import { standardFamily } from './typeFamilies';
import { NUMERIC_STD, NUMERIC_STD_UNSIGNED, STD_LOGIC_1164 } from './vhdlPackages';

/** An assigned value or a condition with an operator in it that GHDL found no declaration for. */
export interface Calculation {
  readonly operator: string;
  /** The whole value or condition, on GHDL's line. */
  readonly value: Piece;
  /** Undefined in a condition, where the calculation has to be compared. */
  readonly target?: string;
  /** GHDL's column on the line: the operator. */
  readonly caret: number;
}

/** The file around the value: its lines, for the `use` clause. */
export interface CalculationPlace extends ValuePlace {
  readonly lines: readonly string[];
}

/** One side of an operator, as numeric_std_unsigned takes it. */
type Side = 'vector' | 'literal' | 'number' | 'bit';

/** Only these take a single bit, `A + carry`. */
const BIT_OPERATORS: ReadonlySet<string> = new Set(['+', '-']);
/** `use ieee.numeric_std.all;`: a clause that names one part of it does not make `unsigned` and its operators visible. */
const NUMERIC_STD_ALL = 'ieee.numeric_std.all';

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

/** One side of an operator as numeric_std_unsigned takes it, and its bits when they are known. */
interface Shape {
  readonly side: Side;
  readonly width?: Width;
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
 * The bits numeric_std_unsigned gives each calculation, as numeric_std gives an
 * `unsigned`'s: `+` the longer side, `*` both sides (twice the vector's with a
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

/** At least one side a vector, and a single bit only in `+` and `-`: `A + carry`. */
function takesSides(operator: string, ...shapes: readonly Shape[]): boolean {
  const sides = shapes.map(({ side }) => side);
  return sides.includes('vector') && (BIT_OPERATORS.has(operator) || !sides.includes('bit'));
}

function resultWidth(operator: string, left: Shape, right: Shape): number | undefined {
  const rule = RESULT_BITS[operator];
  return left.width === undefined || right.width === undefined || rule === undefined ? undefined : rule(left.width, right.width);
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
 * Reads the sides of one value or condition for numeric_std_unsigned, each once:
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
    return { side, width: SCALAR_SIDES.has(side) ? 'scalar' : type.bits };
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
   * A calculation numeric_std_unsigned has the operator for: at least one side a vector of
   * bits, none `unsigned` or `signed`, a single bit only in `+` and `-`, every number
   * fitting in the bits of the vector beside it, and no operator of the student's own.
   */
  private calculation(operation: Operation): Shape | undefined {
    const { operator, operands } = operation;
    if (operands.length !== 2 || this.place.declarations.declaresOperator(operator)) return undefined;
    const [left, right] = operands.map((operand) => this.shapeOf(operand));
    if (left === undefined || right === undefined || !takesSides(operator, left, right) || !this.numbersFit(operation)) return undefined;
    return { side: 'vector', width: resultWidth(operator, left, right) };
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

/** The calculations `operation` is made of, which numeric_std_unsigned calculates in their own bits: `A + B` of `A + B + D`. */
function innerCalculations(operation: Operation): Operation[] {
  return operation.operands.filter(isCalculation).flatMap((operand) => [operand, ...innerCalculations(operand)]);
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

/**
 * The assigned calculation with numeric_std alone: `std_logic_vector(unsigned(A) +
 * unsigned(B))`. Undefined with a concatenation of single bits, and when the cast is
 * around a concatenation (`(A + B) & C`), which may then make an array of `unsigned`
 * too: both would be ambiguous (§ 1.3).
 */
function numericStdConversion({ whole, reader }: FoundOperation, place: CalculationPlace): string | undefined {
  const { text } = reader;
  const parts = vectorParts(whole, reader);
  const isAmbiguous = parts.some((part) => part.kind === 'operation') || (whole.kind === 'operation' && whole.operator === '&');
  if (isAmbiguous || !isNumericStdVisible(place)) return undefined;
  // The last first, so that each one's place in the text is still as written; `mod(B)` gets a space.
  const converted = parts.reverse().reduce((written, { start, end }) => {
    const space = /\w/.test(written.charAt(start - 1)) ? ' ' : '';
    return `${written.slice(0, start)}${space}unsigned(${withoutOuterParentheses(written.slice(start, end))})${written.slice(end)}`;
  }, text);
  return `std_logic_vector(${converted.slice(whole.start, converted.length - (text.length - whole.end))})`;
}


/** The names the conversion writes, which the student's own declarations may hide. */
const CONVERSION_NAMES = ['unsigned', 'std_logic_vector'];

/**
 * Whether `unsigned` and `std_logic_vector` are numeric_std's and std_logic_1164's
 * here: used, with no package that clashes and no name of the student's own.
 */
function isNumericStdVisible({ lines, line, declarations }: CalculationPlace): boolean {
  const isHidden = (name: string) => declarations.objectAt(name, line) !== undefined || declarations.declaresFunction(name) || declarations.declaresType(name);
  const isUsed = mayUseName(lines, line, { pkg: STD_LOGIC_1164, name: 'std_logic_vector' });
  return isUsed && clashingPackageInUse(lines.join('\n'), NUMERIC_STD, line) === undefined && !CONVERSION_NAMES.some(isHidden);
}

/** The conversion of a calculation that is all of the assigned value: of a part, it would not be what to write. */
function wholeValueConversion(found: FoundOperation, place: CalculationPlace): string | undefined {
  const isWholeValue = found.whole.kind === 'operation' && outermostCalculation(found) === found.whole;
  return isWholeValue ? numericStdConversion(found, place) : undefined;
}

/** Says that numeric_std is not enough, to a student who uses it, and how to write it with numeric_std alone, when there is a `conversion`. */
function numericStdNote(conversion: string | undefined, place: CalculationPlace): string | undefined {
  const usesNumericStd = usedNames(place.lines, place.line).includes(NUMERIC_STD_ALL);
  return usesNumericStd ? typeText.numericStdTypesOnly(conversion) : undefined;
}

/**
 * The advice on the calculation GHDL's caret is on. Its Quick Fix only when the
 * result has the target's bits: else the run would stop on them.
 */
function packageAdvice(found: FoundOperation, calculation: Calculation, place: CalculationPlace): Advice {
  const { operation } = found;
  const { operator, value } = calculation;
  const names = vectorNames(operation, found.reader);
  const headline = typeText.unsignedPackage({ names, type: sharedTypeName(names, place), operator, pkg: NUMERIC_STD_UNSIGNED });
  const { fits, note } = fitsTarget(found, calculation.target);
  // A condition has no value to assign, and a calculation that does not fit is not what to write.
  const conversion = fits && calculation.target !== undefined ? wholeValueConversion(found, place) : undefined;
  const notes = [numericStdNote(conversion, place), note].filter((text) => text !== undefined);
  const advice = { headline: [headline, ...notes].join(' '), span: { start: value.start + operation.start, end: value.start + operation.end } };
  return fits ? { ...advice, fix: { kind: 'addUseClause', pkg: NUMERIC_STD_UNSIGNED } } : advice;
}

/** An arithmetic operator the student has not declared: which of theirs is meant is not read. */
function isLibraryArithmetic(operator: string, { declarations }: ValuePlace): boolean {
  return ARITHMETIC_OPERATORS.has(operator) && !declarations.declaresOperator(operator);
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
 * The advice for an arithmetic operator on vectors of bits, assigned to a vector of
 * bits or compared with one: `use ieee.numeric_std_unsigned.all;`, with the Quick Fix
 * when the result has the target's bits. Undefined for any other operation, and when
 * the file uses the package already or one that clashes with it.
 */
export function adviseUnsignedPackage(calculation: Calculation, place: CalculationPlace): Advice | undefined {
  const { operator, value, caret } = calculation;
  const expression = isLibraryArithmetic(operator, place) ? parseOperations(value.text) : undefined;
  if (expression === undefined) return undefined;
  const operation = operationAt(expression, caret - value.start, operator);
  const found = operation && { whole: expression, operation, reader: new ShapeReader(value.text, place) };
  const takesPackage = found !== undefined && found.reader.shapeOf(outermostCalculation(found)) !== undefined && isUsedAsVector(found, calculation.target);
  if (!takesPackage || addUseClause(place.lines.join('\n'), NUMERIC_STD_UNSIGNED, place.line) === undefined) return undefined;
  return packageAdvice(found, calculation, place);
}
