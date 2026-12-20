// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Every piece of text the student reads about a diagnostic — kept apart from
 * parsing and storage so the wording can change without touching them
 * (docs/editor_diagnostics_implementation_plan.md § 4.5, and the advice of
 * docs/editor_diagnostics_improvement_plan.md § 4.9). Pure.
 */

import type { Callee } from './callArguments';
import {
  byDisplayOrder,
  countSeverities,
  isMuted,
  isMutedLine,
  quickFixOf,
  type LineDiagnostic,
  type LineMessage,
} from './diagnosticStore';
import type { QuickFix } from './diagnosticAdvice';
import type { IllegalNameProblem } from './illegalNames';
import type { FitKind } from './vectorFit';
import { packagePath, useClauseText, type VhdlPackage } from './vhdlPackages';
import { code } from './codeMarkup';

const DETAIL_INDENT = '  ';
export const CLEAR_HINT = 'Click in the file to hide the messages; a line keeps its marker until you edit it.';
/** Names the compiler in front of its own sentence when advice is the headline; GHDL's advice was the first and names none. */
const DEFAULT_COMPILER = 'GHDL';
const DEFAULT_LANGUAGE = 'VHDL';
const ENDS_A_SENTENCE = /[.?!]$/;

/** `begin` in code font: the advice on misplaced declarations names it often. */
const BEGIN = code('begin');

/**
 * The advice headlines (improvement plan § 4.9): the student's own word in code
 * font, one sentence, a question only for a guess, "Probably" where a rule
 * infers a cause, and none of the compiler's vocabulary.
 */
export const adviceText = {
  missingIeee: () => `Add ${code('library ieee;')} before this ${code('use')} clause so VHDL can find the IEEE packages.`,
  squareIndex: (name: string, index: string) =>
    `Use parentheses for each bit selection on this line. For example, change ${code(name + '[' + index + ']')} to ${code(name + '(' + index + ')')}.`,
  sequentialIf: () =>
    `Put this ${code('if ... then')} inside a process. For combinational logic, wrap the whole block in ${code('process(all) begin')} and ${code('end process;')}`,
  /** Rule B. */
  keywordTypo: (word: string, keyword: string, language = DEFAULT_LANGUAGE): string =>
    `${code(word)} is not a ${language} keyword — did you mean ${code(keyword)}?`,
  /** Rule B for Icarus, which often reports a misspelled keyword on the next line of code. */
  keywordTypoOnLine: (word: string, line: number, keyword: string, language: string): string =>
    `${code(word)} (line ${line}) is not a ${language} keyword — did you mean ${code(keyword)}?`,
  /** The missing package, offered as a Quick Fix. */
  missingPackage: (word: string, pkg: VhdlPackage): string =>
    `${code(word)} comes from the package ${code(packagePath(pkg))}, which this file does not use yet.`,
  /** The missing package, when the file uses one that cannot be used with it. */
  packageClash: (word: string, pkg: VhdlPackage, clash: VhdlPackage): string =>
    `${code(word)} comes from ${code(packagePath(pkg))}, but this file uses ${code(packagePath(clash))}, which clashes with it — use only one of them.`,
  /** Rule C. */
  undeclared: (word: string, suggestion: string): string =>
    `${code(word)} is not declared — did you mean ${code(suggestion)}?`,
  /**
   * A closing bracket doubled (`SW(1))`): most likely one too many, though a missing
   * opener cannot be ruled out (docs/impl_bracket_matching.md § 4.5).
   */
  extraClosingBracket: (closer: string, opener: string): string =>
    `Unexpected ${code(closer)}: no ${code(opener)} is open for it to close. Probably one ${code(closer)} too many — delete it.`,
  /** A closing bracket with nothing to close, where an opener may as well be what is missing. */
  unmatchedClosingBracket: (closer: string, opener: string): string =>
    `Unexpected ${code(closer)}: no ${code(opener)} is open for it to close. Delete it, or add the missing ${code(opener)} before it.`,
  /** Rule D, when GHDL names what it expected. */
  missingAtEnd: (symbol: string, line: number): string => `Probably a missing ${code(symbol)} at the end of line ${line}.`,
  /** A port map or generic map with nothing after a `=>`. */
  emptyMapValue: (kind: 'port' | 'generic', name: string): string =>
    kind === 'port'
      ? `Port ${code(name)} is not connected yet: write a signal after ${code('=>')}.`
      : `Generic ${code(name)} has no value yet: write one after ${code('=>')}.`,
  /** Rule D otherwise. */
  checkEndOfLine: (line: number): string =>
    `GHDL noticed this at the start of the line — check the end of line ${line}.`,
  /** Rule E: `end if` is two words, `elsif` one. */
  joinedKeyword: (word: string, line: number, wanted: string, language = DEFAULT_LANGUAGE): string =>
    wanted.includes(' ')
      ? `${code(word)} (line ${line}) must be two words in ${language}: ${code(wanted)}.`
      : `${code(word)} (line ${line}) is written ${code(wanted)} in ${language}.`,
  /** Rule G (Icarus): a misspelled name on the left of `assign` is not an error, only a new wire. */
  implicitWire: (word: string, suggestion?: string): string =>
    suggestion
      ? `${code(word)} is not declared — did you mean ${code(suggestion)}? Verilog made a new wire automatically.`
      : `Verilog created a wire for ${code(word)} automatically — check its spelling or declare it explicitly.`,
  /** Rule H (Icarus): `assign` to a `reg`, where Icarus's own note points at SystemVerilog. */
  regDrivenByAssign: (name: string): string =>
    `${code(name)} is a ${code('reg')}: drive it inside an ${code('always')} block, or declare it as ${code('wire')}.`,
  /** Rule H (Icarus): a `wire` assigned inside an `always` block. */
  wireAssignedInAlways: (name: string): string =>
    `${code(name)} is a ${code('wire')}, so it cannot be set in an ${code('always')} or ${code('initial')} block. Declare it with ${code('reg')} (a port with ${code('output reg')}).`,
  /**
   * A declaration written after `begin`: it belongs between `opener` (`is`,
   * `process`) and `begin`, and above the `begin` on `beginLine` when known.
   */
  declarationAfterBegin: (word: string, opener: string, beginLine?: number): string =>
    beginLine === undefined
      ? `${code(word)} declarations go between ${code(opener)} and ${BEGIN}, not after ${BEGIN}.`
      : `${code(word)} declarations go between ${code(opener)} and ${BEGIN} — move this line above the ${BEGIN} on line ${beginLine}.`,
  /** A `variable` among an architecture's statements: only a process (or subprogram) has variables. */
  variableInArchitecture: (): string =>
    `A ${code('variable')} can only be declared in a process, between ${code('process')} and ${BEGIN} — in the architecture, use a ${code('signal')}.`,
  /** A `signal` in a process: signals belong to the architecture. */
  signalInProcess: (architectureBeginLine?: number): string =>
    architectureBeginLine === undefined
      ? `A ${code('signal')} cannot be declared in a process — declare it in the architecture, between ${code('is')} and ${BEGIN}.`
      : `A ${code('signal')} cannot be declared in a process — declare it in the architecture, above the ${BEGIN} on line ${architectureBeginLine}.`,
  /** `architecture rtl2 of …` (or an entity, package …) started before the open architecture `outer` was ended. */
  unitInsideArchitecture: (unit: string, outer?: string): string => {
    const what = unit === 'architecture' ? 'An architecture' : `${unit === 'entity' ? 'An' : 'A'} ${unit}`;
    const where = unit === 'architecture' ? 'another architecture' : 'an architecture';
    const end = outer === undefined ? 'end the one above' : `end ${code(outer)}`;
    return `${what} cannot be placed inside ${where} — ${end} with ${code('end architecture;')} before this line.`;
  },
  /** `architecture rtl of X` where no file declares entity `X`; the suggestion's line when in the same file. */
  unknownEntity: (name: string, suggestion?: string, line?: number): string => {
    if (suggestion === undefined) return `Unknown entity ${code(name)} — no file in the project declares an entity with that name.`;
    const where = line === undefined ? '' : ` (line ${line})`;
    return `Unknown entity ${code(name)} — did you mean ${code(suggestion)}${where}?`;
  },
  /** On the outer architecture's header. Plain words: it is drawn without code font. */
  alreadyInsideArchitecture: (): string => 'You are already inside this architecture.',
  /** An `end` after the design unit was already closed. */
  extraEnd: (closedLine: number, kind = 'design unit'): string =>
    `Extra ${code('end')} — line ${closedLine} already closed the ${kind}. Delete this line.`,
  /** An architecture's statements started without `begin`: `statement` names the first (`assignment`, `process` …). */
  missingBegin: (statement: string): string => `Missing ${BEGIN} — insert ${BEGIN} before this ${statement}.`,
  /** The word written where the architecture's `begin` belongs (`begisasa`). */
  misspelledBegin: (word: string): string => `Missing ${BEGIN} — ${code(word)} is probably a misspelled ${BEGIN}.`,
  /** A name that breaks VHDL's rules for names (illegalNames.ts): what is wrong with it, in one sentence. */
  illegalName: (name: string, problem: IllegalNameProblem): string => {
    const notValid = `${code(name)} is not a valid VHDL name`;
    switch (problem.kind) {
      case 'startsWithDigit':
        return `${notValid}: a name must start with a letter, not a digit.`;
      case 'startsWithUnderscore':
        return `${notValid}: a name must start with a letter, not ${code('_')}.`;
      case 'doubleUnderscore':
        return `${notValid}: two ${code('_')} in a row are not allowed — use a single ${code('_')}.`;
      case 'endsWithUnderscore':
        return `${notValid}: a name cannot end with ${code('_')}.`;
      case 'notAscii':
        return `${notValid}: ${code(problem.char)} is not allowed — use only the letters a–z, digits and ${code('_')}.`;
    }
  },
  /** Rule F. */
  followOn:(line: number): string => `Probably caused by the error on line ${line} — fix that one first and run again.`,
  /** Rule F, on the line of the first error itself. */
  followOnSameLine: (): string => 'Probably caused by the first error on this line — fix that one first and run again.',
};

/** Icarus-specific wording uses the same inline and tooltip presentation as VHDL. */
export const verilogAdviceText = {
  portComma: (line: number, name: string): string =>
    `Separate the ports with a comma. Add ${code(',')} after ${code(name)} on line ${line}.`,
  assignOperator: (operator: string, corrected: string): string =>
    `${code(operator)} is not the assignment operator here. Use a single ${code('=')} in ${code(corrected)}.`,
  missingAssign: (corrected: string): string =>
    `To drive this wire outside an ${code('always')} block, write ${code(corrected)}.`,
  portIndex: (corrected: string): string =>
    `Use square brackets to select a bit, as in ${code(corrected)}. Parentheses call a function.`,
  /** An input port assigned in `always` (verilogPortAdvice.ts), the two sides the wrong way round. */
  inputAssignedSwapped: (name: string, swapped: string): string =>
    `${code(name)} is an input from the board, so the module can only read it — swap the two sides: ${code(swapped)}.`,
  inputAssigned: (name: string): string =>
    `${code(name)} is an input from the board, so the module can only read it — assign an ${code('output reg')} or a ${code('reg')} instead.`,
  unknownSystemTask: (name: string, suggestion?: string): string => suggestion
    ? `${code(name)} is not a known system task or function — did you mean ${code(suggestion)}?`
    : `${code(name)} is not defined — check its spelling and any required simulator extension.`,
  portWidth: (port: string, module: string, expected: string, actual: string): string =>
    `Port ${code(port)} of ${code(module)} expects ${bitCount(Number(expected))}; the connection has ${actual} — check both widths.`,
  /** Appended to `portWidth`, hence the leading space. */
  highBitsDiscarded: (bits: string, target: string): string => ` Icarus discards ${bits} high bits of the ${target}.`,
  highBitsAdded: (bits: string, target: string): string => ` Icarus adds ${bits} high bits to the ${target}.`,
  bitSelect: (name: string, range: string, index: string): string =>
    `${code(name)} has range ${code(range)}; index ${code(index)} is outside it, so this select produces ${code('x')}.`,
  partSelect: (name: string, range: string, select: string): string =>
    `${code(select)} extends outside ${code(`${name}${range}`)} — out-of-range bits become ${code('x')}.`,
  reversedSelect: (name: string, select: string): string =>
    `${code(`${name}${select}`)} selects bits in the opposite direction to the declaration — check the order of its bounds.`,
  /** Rule H: the same words as for `assign`, about an instance's output. */
  regDrivenByPort: (name: string, { port, module }: { readonly port: string; readonly module: string }): string =>
    `${code(name)} is a ${code('reg')}, but it gets its value from ${code(port)} of ${code(module)}. Declare it as a ${code('wire')} instead.`,
  /** Rule H: `and g1 (y, a, b);`. */
  regDrivenByGate: (name: string): string =>
    `${code(name)} is a ${code('reg')}, but a gate drives it. Declare it as a ${code('wire')} instead.`,
  unknownModule: (name: string, suggestion?: string): string => suggestion
    ? `Module ${code(name)} was not found — did you mean ${code(suggestion)}?`
    : `Module ${code(name)} was not found — check its spelling and include its source file in the project.`,
  unknownMember: (kind: string, name: string, instance: string, suggestion?: string): string => suggestion
    ? `${code(instance)} has no ${kind} ${code(name)} — did you mean ${code(suggestion)}?`
    : `${code(instance)} has no ${kind} ${code(name)} — compare the name with its module declaration.`,
  portCount: (expected: string, actual: string): string =>
    `This instance has ${actual} connections, but its module accepts at most ${expected} — check their order or use named ports.`,
  undefinedMacro: (name: string): string =>
    `Macro ${code(name)} is not defined here — check spelling, earlier define/include directives and active conditional branches.`,
  duplicate: (name: string): string =>
    `${code(name)} is already declared in this scope — remove or rename one declaration.`,
  truncatedLiteral: (bits: string): string =>
    `This number does not fit its written width of ${bits} bits — high bits are discarded; increase the width or use a smaller value.`,
  reversedAssignment: (): string => `${code('=<')} is written the wrong way round. Write ${code('<=')} to assign a value in a clocked ${code('always')} block.`,
  reversedComparison: (): string => `${code('=<')} is written the wrong way round. Write ${code('<=')} for "less than or equal".`,
  comparison: (): string => `This ${code('if')} condition uses ${code('=')} — did you mean ${code('==')} to compare values?`,
  invalidDigit: (literal: string, base: string, digits: string): string =>
    `${code(literal)} contains an invalid base-${base} digit — use ${digits}, ${code('x')} or ${code('z')} (${code('?')} also means ${code('z')}).`,
  unclosed: (opener: string, closer: string, line: number): string =>
    `Probably a missing ${code(closer)} for ${code(opener)} on line ${line}.`,
  caseColon: (): string => `Probably a missing ${code(':')} between this case value and its statement.`,
  blockNeeded: (): string => `Only one statement follows an unbraced ${code('if')} — use ${code('begin ... end')} if both statements belong to it.`,
};

/** `an \`integer\``, `a \`std_logic_vector\``: a type named in a sentence. */
export function typeWithArticle(typeName: string): string {
  return `${/^[aeiou]/i.test(typeName) ? 'an' : 'a'} ${code(typeName)}`;
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function bitCount(n: number): string {
  return `${n} bit${n === 1 ? '' : 's'}`;
}

/**
 * The advice on GHDL's run-time checks (rangeAdvice.ts), which name a line but
 * never the object, its limit or the value. Each says what went outside what, then
 * what to do.
 */
/** A value assigned to a target with another number of bits. */
interface LengthMismatch {
  readonly target: string;
  readonly targetBits: number;
  readonly value: string;
  readonly valueBits: number;
}

/** A value of other bits than its target, what is done to its bits, and the code that fits: a statement or only the value. */
interface FittedLength extends LengthMismatch {
  readonly kind: FitKind;
  /** The vector whose bits are taken: `SW` in `to_bitvector(SW)`. */
  readonly vector: string;
  readonly code: string;
}

type FittedBits = Pick<FittedLength, 'kind' | 'vector' | 'valueBits' | 'targetBits'>;

function leftBitsAreZero(bits: number): string {
  return bits === 1 ? 'the bit on the left becomes 0' : `the ${bits} bits on the left become 0`;
}

function resizeStep({ valueBits, targetBits }: FittedBits): string {
  return `convert it from ${valueBits} to ${bitCount(targetBits)} with ${code('resize')}`;
}

/** What the student does to the value, by the way it is made to fit (vectorFit.ts). */
const FIT_STEPS: Readonly<Record<FitKind, (fit: FittedBits) => string>> = {
  lowestBits: ({ vector, targetBits }) => `take the lowest ${targetBits === 1 ? 'bit' : `${targetBits} bits`} of ${code(vector)}`,
  throughInteger: ({ vector, targetBits }) =>
    `read ${code(vector)} as a whole number with ${code('to_integer')}, and write it in ${bitCount(targetBits)} with ${code('to_unsigned')}`,
  resizedWithZeros: resizeStep,
  resizedWithSign: resizeStep,
  longerCalculation: ({ targetBits }) => `calculate with ${bitCount(targetBits)}`,
  cut: resizeStep,
  zerosInFront: ({ valueBits, targetBits }) => `put ${count(targetBits - valueBits, 'zero')} in front`,
};

function addedBitsAreZero({ valueBits, targetBits }: FittedBits): string {
  return leftBitsAreZero(targetBits - valueBits);
}

/** What then happens to the bits that one side has and the other has not. */
const FIT_CONSEQUENCES: Readonly<Record<FitKind, (fit: FittedBits) => string>> = {
  lowestBits: ({ valueBits, targetBits }) => {
    const left = valueBits - targetBits;
    return left === 1 ? 'the other bit is left out' : `the other ${left} bits are left out`;
  },
  throughInteger: addedBitsAreZero,
  resizedWithZeros: addedBitsAreZero,
  resizedWithSign: () => 'the new bits on the left are copies of the sign bit, so the number stays the same',
  longerCalculation: () => 'each number is made longer first, so that no carry is lost',
  cut: ({ targetBits }) => `a number that needs more than ${bitCount(targetBits)} is changed`,
  zerosInFront: addedBitsAreZero,
};

/** An argument, and the parameter or port it goes to. */
interface ArgumentLength {
  readonly value: string;
  readonly valueBits: number;
  readonly formal: string;
  readonly formalBits: number;
  readonly callee: Callee;
}

/** An argument of another type than its parameter or port. */
interface ArgumentType {
  readonly value: string;
  readonly valueType: string;
  readonly formal: string;
  readonly formalType: string;
  readonly callee: Callee;
}

/** `parameter `a` of `f``, `port `a` of `sub``. */
function formalOfCallee(formal: string, callee: Callee): string {
  return `${callee.kind === 'subprogram' ? 'parameter' : 'port'} ${code(formal)} of ${code(callee.name)}`;
}

const CHECK_THE_BITS = 'check that each bit goes where you want it.';

export const rangeText = {
  indexOutside: (index: number, array: string, range: string, low: number, high: number): string =>
    `Index ${index} is outside ${code(array)}, which has indexes ${range} — an index of ${code(array)} must be from ${low} to ${high}.`,
  indexOutsideLoop: (index: number, array: string, range: string, loopVariable: string, loopLine: number): string =>
    `Index ${index} is outside ${code(array)}, which has indexes ${range} — the loop on line ${loopLine} lets ${code(loopVariable)} reach ${index}.`,
  /** The index is `to_integer` of a vector that can hold more values than the array has. */
  indexOutsideWideIndex: (index: number, array: string, range: string, indexText: string, vector: string, bits: number): string =>
    `Index ${index} is outside ${code(array)}, which has indexes ${range} — ${code(vector)} has ${bitCount(bits)}, so ${code(indexText)} can be up to ${2 ** bits - 1}.`,
  indexOutsideUnknownArray: (index: number, range: string): string =>
    `Index ${index} is outside the indexes ${range} of the array on this line.`,
  returnOutside: (fn: string, type: string, range: string): string =>
    `${code(fn)} returns a value outside ${code(type)} (${range}) — the value after ${code('return')} must stay within ${range}.`,
  stepPastLast: (type: string, attribute: string, last: string): string =>
    `${code(last)} is the last value of ${code(type)}, so ${code(`${type}'${attribute}`)} has nothing after it — test for ${code(`${type}'high`)} first and go back to the first value yourself.`,
  stepBeforeFirst: (type: string, attribute: string, first: string): string =>
    `${code(first)} is the first value of ${code(type)}, so ${code(`${type}'${attribute}`)} has nothing before it — test for ${code(`${type}'low`)} first.`,
  sliceDirection: (vector: string, range: string, direction: string, suggestion: string): string =>
    `${code(vector)} is declared ${code(range)}, so a slice of it must use ${code(direction)} too: ${code(suggestion)}.`,
  sliceOutside: (slice: string, vector: string, range: string): string =>
    `${code(slice)} reaches outside ${code(vector)}, which only has indexes ${range}.`,
  sliceMayLeave: (slice: string, vector: string, range: string, names: readonly string[], bits?: number, target?: string): string => {
    const fit = bits === undefined || target === undefined ? '' : ` and have ${bitCount(bits)}, like ${code(target)}`;
    const check = names.length === 0 ? '' : ` — check the value of ${names.map(code).join(' and ')} here`;
    return `The slice ${code(slice)} must stay inside ${code(vector)} (${range})${fit}${check}.`;
  },
  /** After a width mismatch, when a slice in the value may have failed first. */
  sliceMustAlsoStayInside: (slice: string, vector: string, range: string, names: readonly string[]): string => {
    const check = names.length === 0 ? '' : ` — check the value of ${names.map(code).join(' and ')} here`;
    return `The slice ${code(slice)} must also stay inside ${code(vector)} (${range})${check}.`;
  },
  lengthMismatch: (target: string, targetBits: number, value: string, valueBits: number): string =>
    `${code(target)} has ${bitCount(targetBits)} but ${code(value)} has ${bitCount(valueBits)} — both sides of an assignment need the same number of bits.`,
  /** After `lengthMismatch`, when the target is the longer one: a reminder that it can be sliced, not which bits are meant. */
  selectBits: (target: string, slice: string): string => `To assign only some bits of ${code(target)}, select them, for example ${code(slice)}.`,
  /** As `lengthMismatch`, with one way to make the value fit: which bits go where is the student's to decide. */
  fittedLength: (fit: FittedLength): string => {
    const mismatch = rangeText.lengthMismatch(fit.target, fit.targetBits, fit.value, fit.valueBits);
    return `${mismatch} For example, ${FIT_STEPS[fit.kind](fit)}: ${code(fit.code)} — ${FIT_CONSEQUENCES[fit.kind](fit)}; ${CHECK_THE_BITS}`;
  },
  argumentLength: ({ value, valueBits, formal, formalBits, callee }: ArgumentLength): string =>
    `${code(value)} has ${bitCount(valueBits)} but ${formalOfCallee(formal, callee)} has ${bitCount(formalBits)} — both need the same number of bits.`,
  /** As `argumentLength`, with one way to make the argument fit. */
  fittedArgument: (argument: ArgumentLength, fit: FittedBits & { readonly text: string }): string =>
    `${rangeText.argumentLength(argument)} For example, ${FIT_STEPS[fit.kind](fit)}: ${code(fit.text)} — ${FIT_CONSEQUENCES[fit.kind](fit)}; ${CHECK_THE_BITS}`,
  /** After a conversion that also makes the value fit `target`. */
  fittedToo: (fit: FittedBits, target: string): string =>
    `${code(fit.vector)} has ${bitCount(fit.valueBits)}, but ${code(target)} has ${fit.targetBits}, so ${FIT_CONSEQUENCES[fit.kind](fit)} — ${CHECK_THE_BITS}`,
  lengthUnknown: (target: string, bits: number, range: string): string =>
    `${code(target)} has ${bitCount(bits)} (${range}), so the value assigned to it must have exactly ${bitCount(bits)} too.`,
  numberAbove: (value: string, target: string, low: number, high: number): string =>
    `${code(value)} went above ${high}, the top of the range of ${code(target)} (${low} to ${high}) — a range does not wrap around: set ${code(target)} back to ${low} yourself before it passes ${high}.`,
  numberBelow: (value: string, target: string, low: number, high: number): string =>
    `${code(value)} went below ${low}, the bottom of the range of ${code(target)} (${low} to ${high}) — check ${code(target)} before you subtract.`,
  naturalBelowZero: (value: string, target: string, type: string): string =>
    `${code(value)} went below 0, but ${code(target)} is ${typeWithArticle(type)} and cannot be negative — check it before you subtract.`,
  numberOutside: (value: string, target: string, range: string): string =>
    `${code(value)} gave ${code(target)} a value outside its range ${range} — keep the value within the range, or make the range wider.`,
  integerAbove: (value: string): string =>
    `${code(value)} went above 2147483647, the largest ${code('integer')} — keep the number smaller, or use ${code('unsigned')} for wider values.`,
  integerBelow: (value: string): string =>
    `${code(value)} went below -2147483648, the smallest ${code('integer')} — keep the number larger, or use ${code('signed')} for wider values.`,
  /** The direction is not known: `i * 2` overflows at either end when `i` may be negative. */
  integerOutside: (value: string): string =>
    `${code(value)} is outside what an ${code('integer')} can hold (-2147483648 to 2147483647) — keep the numbers smaller, or use ${code('signed')} or ${code('unsigned')} for wider values.`,
  initialOutside: (value: string, name: string, range: string): string =>
    `The start value ${code(value)} is outside the range of ${code(name)} (${range}).`,
  initialLength: (value: string, valueBits: number, name: string, bits: number, range: string): string =>
    `The start value ${code(value)} has ${bitCount(valueBits)}, but ${code(name)} has ${bitCount(bits)} (${range}) — write exactly ${bitCount(bits)}.`,
  anyBound: (): string =>
    'A value on this line is outside what its type allows — check each number against its range, and that both sides of each assignment have the same number of bits.',
  /** On the declaration the advice points at: plain words, drawn without code font. */
  declaredHere: (name: string, typeText: string): string => `${name} is declared here: ${typeText}`,
  loopHere: (variable: string, range: string): string => `This loop runs ${variable} through ${range}`,
};

/** The advice on an argument of another type than its parameter or port (argumentTypeAdvice.ts): the types, then one of the remedies. */
export const argumentText = {
  otherType: ({ value, valueType, formal, formalType, callee }: ArgumentType, remedy: string): string =>
    `${code(value)} is ${typeWithArticle(valueType)}, but ${formalOfCallee(formal, callee)} is ${typeWithArticle(formalType)} — ${remedy}`,
  convert: (conversion: string, widenedTo: number | undefined): string =>
    `convert it${widenedTo === undefined ? '' : `, with ${code('resize')} to ${bitCount(widenedTo)}`}: ${code(conversion)}.`,
  unquoted: ({ value, formal, formalType, callee }: Omit<ArgumentType, 'valueType'>, written: string): string =>
    `${capitalized(formalOfCallee(formal, callee))} is ${typeWithArticle(formalType)}, so write ${code(written)}, not ${code(value)}.`,
  conditionAsBit: (choice: string, type: string): string => `first give a ${code(type)} signal the value ${code(choice)}, and use that signal here.`,
  compare: (condition: string): string => `compare it: ${code(condition)}.`,
  noConversion: (): string => 'VHDL never converts between types by itself.',
  bitForVector: (example: string | undefined): string =>
    example === undefined ? 'one bit is not a whole vector.' : `one bit is not a whole vector. For example, put zeros in front of it: ${code(example)}.`,
  vectorForBit: (example: string | undefined): string => `pick one bit of it${example === undefined ? '' : `, for example ${code(example)}`}.`,
  castOutput: (port: string, association: string): string => `${code(port)} is an output, so convert it on the port's side: ${code(association)}.`,
  takesOnly: (kind: string, type: string): string => `only a ${kind} that is ${typeWithArticle(type)} fits here, and no conversion.`,
  writeNumber: (bits: string | undefined, conversion: string): string => (bits === undefined ? '' : `write its bits, ${code(bits)}, or `) + `convert it: ${code(conversion)}.`,
  writeBits: (bits: string | undefined): string => `write every bit${bits === undefined ? '' : `: ${code(bits)}`}.`,
};

/** Who needs the value: the target's name (`leds`), or `undefined` when it is not an assignment. */
function needs(target: string | undefined, type: string): string {
  return target === undefined ? `${typeWithArticle(type)} is needed here` : `${code(target)} is ${typeWithArticle(type)}`;
}

/** A calculation with the vector `name`, rewritten with the `numeric` type that has the operator. */
interface VectorArithmetic {
  readonly name: string;
  readonly type: string;
  readonly operator: string;
  readonly numeric: 'unsigned' | 'signed';
  readonly rewritten: string;
  /** When the calculation is widened to the bits of its target. */
  readonly widenedTo?: TargetBits;
}

/** A calculation with vectors of bits, by the names of its vectors and their declared type, and how to write it. */
interface BitsCalculation {
  readonly names: readonly string[];
  /** Undefined when the vectors are of different types. */
  readonly type?: string;
  readonly operator: string;
  /** The calculation with numeric_std's `unsigned`. */
  readonly conversion: string;
}

/** `` `A` is of type `std_ulogic_vector` ``, `` `A` and `B` are vectors of bits ``. */
function namedVectors({ names, type }: BitsCalculation): string {
  const verb = names.length === 1 ? 'is' : 'are';
  const vectors = names.length === 1 ? 'a vector of bits' : 'vectors of bits';
  const what = type === undefined ? vectors : `of type ${code(type)}`;
  return `${codeList(names)} ${verb} ${what}`;
}

/** A target, and its number of bits. */
interface TargetBits {
  readonly target: string;
  readonly bits: number;
}

/** A value of one type converted to the target's, with `resize` to the target's bits. */
interface WidenedConversion {
  readonly value: string;
  readonly valueType: string;
  readonly targetType: string;
  readonly widenedTo: TargetBits;
  readonly conversion: string;
}

/** `to_bit(SW)` where a `bit_vector` is needed, and the conversion that gives one. */
interface WrongConversion {
  readonly fn: string;
  readonly value: string;
  readonly valueType: string;
  readonly targetType: string;
  readonly conversion: string;
}

/** ` in the 10 bits of `LEDR``, when a calculation is widened to its target. */
function inBits(widenedTo: TargetBits | undefined): string {
  return widenedTo === undefined ? '' : ` in the ${widenedTo.bits} bits of ${code(widenedTo.target)}`;
}

/** Numbers of two types, `unsigned` and `signed`, calculated with into the `integer` `target`. */
interface MixedNumbers {
  readonly numbers: readonly { readonly name: string; readonly type: string }[];
  readonly operator: string;
  readonly target: string;
  readonly rewritten: string;
}

/** One side of an operator: as written, and its type's name, or `string literal` or `character literal`. */
export interface TypedSide {
  readonly text: string;
  readonly type: string;
}

/** The two sides of `operator`, of different types, and the operation with one side converted when that is safe. */
interface MismatchedSides {
  readonly left: TypedSide;
  readonly right: TypedSide;
  readonly operator: string;
  readonly converted?: { readonly side: TypedSide; readonly operation: string };
}

/** A literal has no type of its own: a beginner knows it by its quotes. */
const LITERAL_KINDS: Readonly<Record<string, string>> = {
  'string literal': 'a bit string',
  'character literal': 'a single bit',
};

function sideType(type: string): string {
  return LITERAL_KINDS[type] ?? typeWithArticle(type);
}

/**
 * The advice on GHDL's type errors (typeAdvice.ts): GHDL names its own types
 * (`STD_ULOGIC_VECTOR`, `UNRESOLVED_UNSIGNED`), never the conversion to write.
 */
export const typeText = {
  mismatchedSides: ({ left, right, operator, converted }: MismatchedSides): string => {
    const types = `${code(left.text)} is ${sideType(left.type)} but ${code(right.text)} is ${sideType(right.type)}`;
    const rule = `${code(operator)} needs two values of the same type`;
    if (converted === undefined) return `${types} — ${rule}; convert one of them to the other's type.`;
    const { side, operation } = converted;
    return `${types} — ${rule}, so write ${code(side.text)} as ${sideType(side.type)}: ${code(operation)}.`;
  },
  convert: (value: string, valueType: string, target: string | undefined, targetType: string, conversion: string): string =>
    `${code(value)} is ${typeWithArticle(valueType)}, but ${needs(target, targetType)} — convert it: ${code(conversion)}.`,
  /** As `convert`, into a target with more bits: the number is not cut, it gets every bit of the target. */
  convertWidened: ({ value, valueType, targetType, widenedTo, conversion }: WidenedConversion): string =>
    `${code(value)} is ${typeWithArticle(valueType)}, but ${needs(widenedTo.target, targetType)} — convert it, with ${code('resize')} to its ${widenedTo.bits} bits: ${code(conversion)}.`,
  noConversion: (value: string, valueType: string, target: string | undefined, targetType: string): string =>
    `${code(value)} is ${typeWithArticle(valueType)}, but ${needs(target, targetType)} — VHDL never converts between types by itself.`,
  bitToVector: (value: string, target: string, oneBit: string, everyBit: string): string =>
    `${code(value)} is a single bit, but ${code(target)} is a vector — assign it to one bit, ${code(oneBit)}, or to every bit, ${code(everyBit)}.`,
  vectorToBit: (value: string, target: string | undefined, oneBit: string): string =>
    `${code(value)} is a vector, but ${target === undefined ? 'a single bit is needed here' : `${code(target)} is a single bit`} — pick one bit of it, for example ${code(oneBit)}.`,
  bitInQuotes: (literal: string): string => `A single bit is written in single quotes: ${code(`'${literal}'`)}, not ${code(literal)}.`,
  notABit: (literal: string, target: string | undefined): string =>
    `${target === undefined ? 'A single bit' : code(target)} can only be ${code("'0'")} or ${code("'1'")} — ${code(literal)} is a number.`,
  numberToVector: (type: string, bits: string | undefined, conversion: string): string => {
    const written = bits === undefined ? '' : `write its bits, ${code(`"${bits}"`)}, or `;
    return `${capitalized(typeWithArticle(type))} is not a number — ${written}convert: ${code(conversion)}.`;
  },
  characterToVector: (literal: string, target: string, bits: number | undefined, written: string | undefined): string => {
    const all = bits === undefined || written === undefined ? 'write all of its bits' : `write all ${bits} bits, ${code(`"${written}"`)}`;
    return `${code(literal)} is a single bit, but ${code(target)} is a vector — ${all}, or set every bit to it with ${code(`(others => ${literal})`)}.`;
  },
  stringToBit: (literal: string, bit: string | undefined): string =>
    bit === undefined
      ? `${code(literal)} is a vector (double quotes), but a single bit is needed here.`
      : `${code(literal)} in double quotes is a vector — a single bit is written in single quotes: ${code(`'${bit}'`)}.`,
  vectorArithmetic: ({ name, type, operator, numeric, rewritten, widenedTo }: VectorArithmetic): string =>
    `${code(name)} is ${typeWithArticle(type)}, which has no ${code(operator)} — calculate with ${code(numeric)}${inBits(widenedTo)}: ${code(rewritten)}.`,
  /** `use ieee.numeric_std.unsigned;`: the type is visible, its operators are not. */
  partialNumericStd: (operator: string): string =>
    `${code('numeric_std')} is used only in part here, so its ${code(operator)} is not visible — use ${code('use ieee.numeric_std.all;')} instead.`,
  /** A single bit beside an `unsigned`, which Quartus Prime Lite's numeric_std has no operator for. */
  bitBesideUnsigned: (bit: string, operator: string, asVector: string): string =>
    `${code(bit)} is a single bit, and ${code('numeric_std')} in Quartus Prime Lite has no ${code(operator)} for an ${code('unsigned')} and a bit — write it as ${code(asVector)}.`,
  /** `L` of `U <= A + L`, `A` a `std_ulogic_vector`: both need writing as `unsigned` operands. */
  bitBesideVector: (bit: string, operator: string, { asVector, converted }: { readonly asVector: string; readonly converted: string }): string =>
    `${code(bit)} is a single bit, and ${code('numeric_std')} in Quartus Prime Lite has no ${code(operator)} for a vector of bits and a bit — ${bitWriting(asVector)}, and each vector of bits as an ${code('unsigned')}, as ${code(converted)}; convert the result to the type it goes to.`,
  /** `L` of `V <= A + L`, `V` of 5 bits: each vector as wide as the result, so that the carry stays. */
  bitInWiderCalculation: (bit: string, operator: string, { asVector, bits, converted }: { readonly asVector: string; readonly bits: number; readonly converted?: string }): string =>
    `${code(bit)} is a single bit, and ${code('numeric_std')} in Quartus Prime Lite has no ${code(operator)} for a vector of bits and a bit — ${bitWriting(asVector)}, and each vector as an ${code('unsigned')} of ${bits} bits, ${converted === undefined ? `with ${code('resize')}` : `as ${code(`resize(${converted}, ${bits})`)}`}, so that the carry stays; convert the result to the type it goes to if that is no ${code('unsigned')}.`,
  /** `'1'` of `A + L + '1'`, beside the bit the advice is on. */
  writtenBitAsNumber: (bit: string, number: string): string => `Write ${code(bit)} as the number ${code(number)}.`,
  /** `L` of `N <= A + L`, `N` an `integer`: each operand a number, so that the carry stays. */
  bitToInteger: (bit: string, operator: string, { bitNumber, vectorNumber }: { readonly bitNumber: string; readonly vectorNumber?: string }): string =>
    `${code(bit)} is a single bit, and ${code('numeric_std')} in Quartus Prime Lite has no ${code(operator)} for a vector of bits and a bit — the result is used as an ${code('integer')}, so calculate with numbers: write each bit as a number, as ${code(bitNumber)}${vectorNumber === undefined ? '' : `, and each vector as one, as ${code(vectorNumber)}`}.`,
  /** `A / 0`, which stops the run. */
  divisionByWrittenZero: (divisor: string): string => `${code(divisor)} is 0, and a division by 0 stops the simulation — divide by another number.`,
  /** `"000x"` in a calculation with `unsigned`. */
  notBinaryBits: (written: string): string =>
    `${code(written)} has a bit that is neither ${code('0')} nor ${code('1')}, which is no number to calculate with — write it with ${code('0')} and ${code('1')} only.`,
  /** `"0000_0001"`: only a bit string, `B"0000_0001"`, may have an underscore. */
  underscoreInBits: (written: string, isBetweenBits: boolean): string =>
    isBetweenBits
      ? `${code(written)} has an ${code('_')}, which only a bit string with ${code('B')} in front may have — write ${code(`B${written}`)}, or leave the ${code('_')} out.`
      : `${code(written)} has an ${code('_')} where no bit string may have one: only one at a time, between two bits — write ${code(written.replace(/_/g, ''))}.`,
  /** `not (L & M)` beside a calculation: a concatenation of bits with no type of its own. */
  untypedBits: (written: string): string =>
    `${code(written)} joins single bits, which have no type of their own beside the calculation, so no conversion of it compiles in Quartus Prime Lite — give them a signal of their own (${code(`bits <= ${written};`)}) and write that signal here; the next run shows the conversion.`,
  /** `A + 1` of `f((A + 1) & (L & M))` or `(not (A + 1)) & C`: converted, the sum would be an `integer`, which `operator` takes no bits from. */
  calculationAmongBits: (written: string, operator: string): string =>
    `${code(written)} is used as bits by ${code(operator)}, but its conversion would make it an ${code('integer')}, which ${code(operator)} cannot take — give it a signal of its own (${code(`sum <= ${written};`)}) and write that signal here; the next run shows the conversion.`,
  /** `not B` of `A + 1 < not B`: converted to an `integer`, the calculation compares with no bits. */
  comparedBits: (written: string, operator: string): string =>
    `${code(written)} is bits, but the conversion would make the calculation an ${code('integer')}, which ${code(operator)} compares only with a number or an ${code('unsigned')} — write this side as one of them, and the next run shows the conversion.`,
  /** `'2'`, which no `std_logic` is. */
  notLogicValue: (written: string): string =>
    `${code(written)} is no value of a bit — a ${code('std_logic')} is one of ${code("'0'")}, ${code("'1'")}, ${code("'Z'")}, ${code("'X'")}, ${code("'U'")}, ${code("'W'")}, ${code("'L'")}, ${code("'H'")} and ${code("'-'")}.`,
  /** `16` beside a calculation of 4 bits: numeric_std cuts it to its last 4 bits. */
  numberLongerThanResult: (written: string, bits: number): string =>
    `${code(written)} needs more than the ${count(bits, 'bit')} of the result, so ${code('numeric_std')} would cut it to ${code(String(Number(written.replace(/_/g, '')) % 2 ** bits))} — give the result more bits, or use a smaller number.`,
  /** `16 / A` of 4 bits: numeric_std divides 16 and cuts the quotient to 4 bits. */
  quotientLongerThanResult: (written: string, bits: number): string =>
    `${code(written)} needs more than the ${count(bits, 'bit')} of the result, so the quotient may too, and ${code('numeric_std')} cuts it to its last ${count(bits, 'bit')} — give the result more bits, or use a smaller number.`,
  /** `16 rem A` of 4 bits: GHDL 6's numeric_std stops the run on a number longer than `A`. */
  remainderOfLongerNumber: (written: string, bits: number): string =>
    `${code(written)} needs more than the ${count(bits, 'bit')} of the result, and ${code('numeric_std')} stops the run on a ${code('rem')} of such a number — use a smaller number, or give the result more bits.`,
  /** `B and C`: a `std_ulogic_vector` and a `std_logic_vector` are two types to Quartus Prime Lite. */
  vectorTypes: (written: string, operator: string): string =>
    `${code(written)} takes a ${code('std_ulogic_vector')} and a ${code('std_logic_vector')}, which are two types in Quartus Prime Lite, with no ${code(operator)} for them — cast one to the other's type.`,
  /** `B and L`: Quartus Prime Lite has no logical operator for a vector and a single bit. */
  vectorAndBit: (written: string, operator: string, asVector: string | undefined): string =>
    `${code(written)} takes a vector and a single bit, which Quartus Prime Lite has no ${code(operator)} for — write the bit as a vector as long${asVector === undefined ? '' : `: ${code(asVector)}`}.`,
  /** Vectors of bits have no `operator`: the calculation with numeric_std's `unsigned`, which Quartus Prime Lite compiles. */
  vectorCalculation: (calculation: BitsCalculation): string => {
    const { names, type, operator, conversion } = calculation;
    const verb = type === undefined && names.length > 1 ? 'have' : 'has';
    return `${namedVectors(calculation)}, which ${verb} no ${code(operator)} — calculate with ${code('unsigned')} from ${code('numeric_std')}: ${code(conversion)}.`;
  },
  /** Added when the calculation's bits are known and are not the target's. */
  resultBits: (bits: number, target: string, targetBits: number): string =>
    `The result has ${bits} bits, but ${code(target)} has ${targetBits}.`,
  mixedNumbers: ({ numbers, operator, target, rewritten }: MixedNumbers): string => {
    const named = numbers.map(({ name, type }) => `${code(name)} is ${typeWithArticle(type)}`).join(' and ');
    return `${named}, and no ${code(operator)} takes both — ${code(target)} is an ${code('integer')}, so make each an ${code('integer')} first: ${code(rewritten)}.`;
  },
  /** As `vectorArithmetic`, into the `integer` `target`: each vector is made a number. */
  integerArithmetic: ({ name, type, operator, rewritten }: VectorArithmetic, target: string): string =>
    `${code(name)} is ${typeWithArticle(type)}, which has no ${code(operator)} — ${code(target)} is an ${code('integer')}, so make each vector an ${code('integer')} first: ${code(rewritten)}.`,
  /** Added after a rewrite whose number may be below 0: GHDL stops the run at `unsigned + (-1)`. */
  negativeNextToUnsigned: (number: string): string =>
    `${code(number)} may be below 0, and an ${code('unsigned')} calculates only with a ${code('natural')} — make ${code(number)} one.`,
  /** Added after a rewrite with a number in `*`, `/`, `mod` or `rem` that may not fit in the bits of the vector next to it. */
  numberCut: (number: string, vector: string, bits: number | undefined): string =>
    `numeric_std first cuts ${code(number)} to the ${bits === undefined ? '' : `${bits} `}bits of ${code(vector)}, and it may not fit.`,
  /** Added after a rewrite that cannot be calculated in the bits of its target. */
  /** `signed(u)`, `unsigned(s)`. */
  sameBitsOtherNumber: (): string =>
    `The same bits may then be another number: ${code('"101"')} is 5 as an ${code('unsigned')} and -3 as a ${code('signed')}.`,
  otherBits: (bits: number, target: string, targetBits: number): string => `It has ${bits} bits, but ${code(target)} has ${targetBits}.`,
  shiftCount: (count: string, type: string, operator: string, conversion: string): string =>
    `${code(operator)} needs an ${code('integer')} as the number of places, but ${code(count)} is ${typeWithArticle(type)} — convert it: ${code(conversion)}.`,
  conditionAsBit: (condition: string, type: string, statement: string): string =>
    `${code(condition)} is a condition (true or false), not ${typeWithArticle(type)} — write it as ${code(statement)}.`,
  compareVectorWithNumber: (name: string, type: string, asNumber: string, asBits: string | undefined): string => {
    const bits = asBits === undefined ? '' : `, or with bits, ${code(asBits)}`;
    return `${code(name)} is ${typeWithArticle(type)}, not a number — compare it as a number, ${code(asNumber)}${bits}.`;
  },
  needsNumericType: (fn: string, argument: string, type: string, rewritten: string): string =>
    `${code(fn)} takes an ${code('unsigned')} or a ${code('signed')}, not ${typeWithArticle(type)} — say which ${code(argument)} is: ${code(rewritten)}.`,
  wrongConversion: ({ fn, value, valueType, targetType, conversion }: WrongConversion): string =>
    `${code(fn)} does not make ${typeWithArticle(targetType)} of ${code(value)}, which is ${typeWithArticle(valueType)} — use ${code(conversion)}.`,
  castNotAllowed: (valueType: string, castType: string, conversion: string): string =>
    `${capitalized(typeWithArticle(valueType))} cannot be cast to ${code(castType)} — convert it: ${code(conversion)}.`,
  /** Undefined when neither a comparison nor one bit can be written. */
  notACondition: (name: string, type: string, comparison: string | undefined, oneBit: string | undefined): string | undefined => {
    const notOne = `${code(name)} is ${typeWithArticle(type)}, not a condition`;
    if (comparison === undefined) return oneBit && `${notOne} — test one bit, for example ${code(oneBit)}.`;
    const bit = oneBit === undefined ? '' : `, or test one bit: ${code(oneBit)}`;
    return `${notOne} — compare it, for example ${code(comparison)}${bit}.`;
  },
  variableWithArrow: (name: string): string => `${code(name)} is a variable: assign it with ${code(':=')}, not ${code('<=')}.`,
  signalWithColon: (name: string): string =>
    `${code(name)} is a signal: assign it with ${code('<=')} — ${code(':=')} is only for variables.`,
};

/** A value of logical operators with vectors in it, where a single bit is needed. */
interface VectorForBit {
  readonly value: string;
  /** The vectors in it, each once. */
  readonly vectors: readonly string[];
  readonly target: string;
  /** The value with one bit of each vector. */
  readonly example?: string;
  /** The vector the target is one bit of, when the value has as many bits, and the statement that gives it the value. */
  readonly whole?: { readonly vector: string; readonly statement: string };
}

/** How a single bit is written in a calculation with `unsigned`: `1` as the number, `L` as a vector, `('0' & L)`. */
function bitWriting(asVector: string): string {
  return /^\d+$/.test(asVector) ? `write it as the number ${code(asVector)}` : `write each bit in the calculation as a vector, as ${code(asVector)}`;
}

/** `` `SW` and `KEY` ``. */
function codeList(names: readonly string[]): string {
  return names.map(code).join(' and ');
}

/**
 * The advice on vectors and single bits mixed in logical operators and comparisons
 * (logicWidthAdvice.ts): VHDL-2008 allows `SW and SW(1)`, a vector, so GHDL only
 * says that it has no operator, and points at one that is not wrong.
 */
export const logicText = {
  vectorForBit: ({ value, vectors, target, example, whole }: VectorForBit): string => {
    const vectorsAre = vectors.length === 1 ? `${code(vectors[0])} is a vector` : `${codeList(vectors)} are vectors`;
    const pick = vectors.length === 1 ? `pick one bit of ${code(vectors[0])}` : 'pick one bit of each';
    const forExample = example === undefined ? '' : `, for example ${code(example)}`;
    const all = whole === undefined ? '' : `, or give all of ${code(whole.vector)} the value: ${code(whole.statement)}`;
    return `${vectorsAre}, so ${code(value)} is one too, but ${code(target)} is a single bit — ${pick}${forExample}${all}.`;
  },
  /** A single bit in a statement that is more than one assignment: the value stays where it is. */
  bitForVector: (value: string, target: string, everyBit: string): string =>
    `${code(value)} is a single bit, but ${code(target)} is a vector — to give every bit the value, write ${code(everyBit)}.`,
  compareVectorWithBit: (vector: string, bit: string, example: string): string =>
    `${code(vector)} is a vector, but ${code(bit)} is a single bit — compare one bit of ${code(vector)}, for example ${code(example)}.`,
};

/** A port assigned that the design may only read (portModeAdvice.ts). */
/**
 * The advice on a check that failed inside the IEEE library (operandLengthAdvice.ts):
 * GHDL names the library's own line, and only the statement that ran it.
 */
export const libraryText = {
  /** Both sides of one operator on the line have known widths, and they differ. */
  operandLengths: (operator: string, left: string, leftBits: number, right: string, rightBits: number): string =>
    `${code(left)} has ${bitCount(leftBits)} but ${code(right)} has ${bitCount(rightBits)} — ${code(operator)} works bit by bit, so both sides need the same number of bits.`,
  /** The widths are not known, or the failing operator is not on this line: only the statement is. */
  operandLengthsSomewhere: (operator: string, where: 'line' | 'process' | 'statement'): string =>
    `The two sides of ${code(operator)} ${where === 'line' ? 'on this line' : `in this ${where}`} (or in a function it calls) have different numbers of bits — ${code(operator)} works bit by bit, so both sides need the same number of bits.`,
};

export const portText = {
  /** `SW <= LEDR;`: the two sides the wrong way round, an output on the right. */
  swapped: (input: string, fix: string): string =>
    `${code(input)} is an input from the board, so the design can only read it — swap the two sides: ${code(fix)}.`,
  inputAssigned: (input: string): string =>
    `${code(input)} is an input port (in): the board drives it, so the design can only read it — assign an output port or a signal instead.`,
};

/** Where an earlier declaration is: a line of the same file, or of `fileName`. */
export interface EarlierPlace {
  readonly line: number;
  readonly fileName?: string;
}

/**
 * HDLBoard's own warnings about the project, checked at Start. Written as the
 * compiler's message, which the console and the code window show as GHDL's.
 */
/** The output a testbench drives as well, for `projectCheckText.outputDrivenTwice`. */
export interface OutputDrivenBy {
  readonly port: string;
  readonly entity: string;
  readonly label?: string;
  readonly line: number;
  /** The design's `in` ports, in declaration order; the first few are named. */
  readonly inputs: readonly string[];
  /** The design's statement that assigns the output, when it is certain. */
  readonly source?: { readonly file: string; readonly line: number; readonly statement: string };
}

const MAX_INPUTS_NAMED = 3;

/** The design's side of a driven output, for `projectCheckText.outputAlsoDriven`. */
export interface OutputAlsoDrivenBy {
  readonly port: string;
  readonly signal: string;
  readonly entity: string;
  readonly label?: string;
  /** On the port's name, since no assignment of it is certain; else on the assignment. */
  readonly onPort: boolean;
  /** The testbench's first driving statement, and how many more drive it. */
  readonly testbench: { readonly file: string; readonly line: number; readonly statement: string };
  readonly more: number;
}

export const projectCheckText = {
  /** Two architectures of one entity with one name: the later replaces the earlier in the library. */
  duplicateArchitecture: (name: string, entity: string, earlier: EarlierPlace): string => {
    const architecture = `architecture "${name}" of "${entity}"`;
    const advice = 'give each architecture its own name.';
    return earlier.fileName === undefined
      ? `${architecture} is already defined on line ${earlier.line}, and this one replaces it – ${advice}`
      : `${architecture} is already defined in ${earlier.fileName} (line ${earlier.line}), and only one of them is used – ${advice}`;
  },
  /** An `out` port read inside its own design: VHDL-2008 allows it, VHDL-93 does not. */
  outputRead: (port: string): string =>
    `output port "${port}" is read here: fine in VHDL-2008, an error in VHDL-93 (many FPGA tools) – read a signal instead, and assign the port from it.`,
  /**
   * A testbench drives a signal connected to its design's output port (drivenOutputs.ts):
   * the design's own assignment when it is certain, otherwise what an output port does.
   */
  outputDrivenTwice: (signal: string, by: OutputDrivenBy): string => {
    const instance = by.label ?? `the ${by.entity} instance`;
    const design = by.source
      ? `, and the design assigns that output (${by.source.file} line ${by.source.line}: ${by.source.statement})`
      : `, and an output always drives the signal it is connected to: where the design assigns nothing, with its initial value ('U' for std_logic unless the port declares one)`;
    const shown = by.inputs.slice(0, MAX_INPUTS_NAMED);
    const inputs = shown.length === 0 ? '' : ` (such as ${shown.join(', ')}${by.inputs.length > shown.length ? ', …' : ''})`;
    return `signal "${signal}" is connected to output "${by.port}" of ${instance} (${by.entity}, line ${by.line})${design}. Driving it here as well gives it two drivers, resolved together: '0' against '1' gives 'X'. The board is not part of a testbench run. Drive the design's inputs${inputs} and check ${signal} with assert.`;
  },
  /**
   * The design's side of a driven output (drivenOutputs.ts, § 7c), quiet in the RTL's gutter:
   * on the design's assignment, or else on the port, naming the testbench's line.
   */
  outputAlsoDriven: (by: OutputAlsoDrivenBy): string => {
    const instance = by.label ?? `the ${by.entity} instance`;
    const others = by.more > 0 ? `, and ${by.more} more place${by.more === 1 ? '' : 's'}` : '';
    const where = `${by.testbench.file} line ${by.testbench.line}: ${by.testbench.statement}${others}`;
    const head = by.onPort
      ? `output "${by.port}" is connected in ${instance} to signal "${by.signal}", which the testbench drives too (${where})`
      : `output "${by.port}" is assigned here, and the testbench drives the signal it is connected to in ${instance} too (${where})`;
    return `${head}: two drivers, resolved together, so '0' against '1' gives 'X'. ${by.onPort ? 'The port' : 'This line'} is fine: the testbench should drive the design's inputs and check ${by.signal} with assert.`;
  },
  /** Verilog's `assign SW = LEDR;`: what Icarus reports as its testbench's port coerced to inout. */
  outputDrivesInput: (output: string, input: string, swapped: string | undefined): string =>
    `output port ${output} is coerced to inout. This assignment drives input ${input} from output ${output}; inputs can only be read.${swapped === undefined ? ' Assign an output port or a wire instead.' : ` The sides are probably reversed: ${swapped}`}`,
  /** Verilog's `assign SW = …;` from anything else: Icarus accepts it silently, and the port gets a second driver. */
  inputAssigned: (port: string): string =>
    `This assignment drives input ${port}; inputs can only be read. Assign an output port or a wire instead.`,
};

/** The Quick Fix button: what it will add. */
export function quickFixTitle(fix: QuickFix): string {
  switch (fix.kind) {
    case 'addIeeeLibrary':
      return `Add ${code('library ieee;')}`;
    case 'addUseClause':
      return `Add ${code(useClauseText(fix.pkg))}`;
    case 'insertBegin':
      return `Insert ${BEGIN}`;
    case 'replaceWithBegin':
      return `Replace with ${BEGIN}`;
    case 'replaceEntityName':
      return `Replace with ${code(fix.entity)}`;
    case 'convertValue':
    case 'convertArgument':
    case 'convertOperand':
      // Both do not fit on the button; the message above it shows the conversion.
      return fix.pkg === undefined ? `Replace with ${code(fix.conversion)}` : `Convert it and add ${code(useClauseText(fix.pkg))}`;
  }
}

/** The keyboard shortcut of the Quick Fix, as VS Code has it. */
export const QUICK_FIX_SHORTCUT = 'Ctrl+.';

/** One message as the problem card shows it (DiagnosticCard.tsx): the headline, then who says what, and why. */
export interface CardMessage {
  readonly severity: LineMessage['severity'];
  readonly headline: string;
  /** Who the explanation is from: `HDLBoard design check`, `GHDL`; absent without advice. */
  readonly source?: string;
  /** The explanation, or the compiler's own sentence; may hold code lines indented by two spaces. */
  readonly body?: string;
  readonly details: readonly string[];
}

/** The line's messages for the problem card, in the tooltip's order. */
export function cardMessages(line: LineDiagnostic): CardMessage[] {
  return inDisplayOrder(line).map((m) => {
    const headline = m.advice?.headline;
    if (headline === undefined) return { severity: m.severity, headline: m.message, details: m.details };
    return { severity: m.severity, headline, source: m.advice?.compiler ?? DEFAULT_COMPILER, body: m.message, details: m.details };
  });
}

function inDisplayOrder(line: LineDiagnostic): LineMessage[] {
  return line.messages.filter((m) => !m.repeated).sort(byDisplayOrder);
}

function visibleInDisplayOrder(line: LineDiagnostic): LineMessage[] {
  return inDisplayOrder(line).filter((m) => !isMuted(m));
}

/** What the student reads first about a message: the advice when there is one, else the compiler's text. */
function headlineOf(message: LineMessage): string {
  return message.advice?.headline ?? message.message;
}

function describeMessage(m: LineMessage): string {
  const details = m.details.map((d) => `${DETAIL_INDENT}${d}`);
  const headline = m.advice?.headline;
  if (headline === undefined) return [`${m.severity}: ${m.message}`, ...details].join('\n');
  const compiler = m.advice?.compiler ?? DEFAULT_COMPILER;
  return [`${m.severity}: ${headline}`, '', `${compiler}: ${m.message}`, ...details].join('\n');
}

/**
 * The tooltip: every kept message, errors first, each detail on its own indented
 * line. With advice, the headline comes first and the compiler's own sentence
 * follows after a blank line, prefixed with its name (`GHDL:`, `Icarus:`); a
 * blank line then also separates the messages.
 */
export function describeLine(line: LineDiagnostic): string {
  const hasAdvice = line.messages.some((m) => m.advice?.headline !== undefined);
  return inDisplayOrder(line).map(describeMessage).join(hasAdvice ? '\n\n' : '\n');
}

/** The note a visible message of `from` puts on `line`, the line it points at (`relatedNote`). */
export function hintNote(from: LineDiagnostic, line: number): string | undefined {
  const pointing = visibleInDisplayOrder(from).find((m) => m.advice?.relatedLine === line && m.advice.relatedNote);
  return pointing?.advice?.relatedNote;
}

/** The tooltip of `line`, which a message on `from` points at: its note, if any, then that message. */
export function describeHint(from: LineDiagnostic, line: number): string {
  const [first] = visibleInDisplayOrder(from);
  if (first === undefined) return '';
  const note = hintNote(from, line);
  const pointer = `Line ${from.line}: ${headlineOf(first)}`;
  return note === undefined ? pointer : `${note}\n\n${pointer}`;
}

/**
 * The text the editor shows with the line's code: the first message (its advice
 * headline when there is one), whole, plus how many more there are. It is never cut:
 * when it does not fit after the code, it is wrapped on rows below (extraRows.ts).
 * Muted follow-ons are not counted, and a line of only muted follow-ons has no text.
 */
export function inlineText(line: LineDiagnostic): string {
  const [first, ...others] = visibleInDisplayOrder(line);
  if (first === undefined) return '';
  return `${headlineOf(first)}${others.length > 0 ? ` (+${others.length} more)` : ''}`;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

function asSentence(text: string): string {
  return ENDS_A_SENTENCE.test(text) ? text : `${text}.`;
}

/** The screen-reader and status summary of one file; `''` when nothing is marked. */
export function summarize(fileName: string, lines: readonly LineDiagnostic[]): string {
  const shown = lines.filter((line) => !isMutedLine(line));
  if (shown.length === 0) return '';
  const first = [...shown].sort((a, b) => a.line - b.line)[0];
  const [message] = visibleInDisplayOrder(first);
  const fix = quickFixOf(first);
  const offer = fix ? ` Quick Fix, ${QUICK_FIX_SHORTCUT}: ${quickFixTitle(fix)}.` : '';
  const clearHint = lines.some(isClearedByEditing) ? ` ${CLEAR_HINT}` : '';
  return `${fileName}: ${problemCountText(countSeverities(lines))}. First on line ${first.line}: ${asSentence(headlineOf(message))}${offer}${clearHint}`;
}

/** A click hides the line's messages and an edit of the line clears its marker, unless every message on it is from the live design check. */
const isClearedByEditing = (line: LineDiagnostic): boolean => line.messages.some((m) => m.advice?.liveCheck !== true);

/** "2 errors, 1 warning" — the counts a file's problem mark stands for; `''` for none. */
export function problemCountText({ errors, warnings }: { errors: number; warnings: number }): string {
  return [errors > 0 && count(errors, 'error'), warnings > 0 && count(warnings, 'warning')].filter(Boolean).join(', ');
}
