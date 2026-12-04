// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The checks GHDL's IEEE library makes at run time that HDLBoard places in the
 * design (libraryCheck.ts) and gives advice on (operandLengthAdvice.ts), by their
 * file and their words. Kept apart so the parser (diagnostics.ts) can tell them
 * without reading any design. Pure.
 */

import { LOGICAL_OPERATORS } from './vhdlOperations';

/**
 * A source file of GHDL's own libraries, by its name: `../../src/ieee2008/std_logic_1164-body.vhdl`,
 * and the bare `std_logic_1164.vhdl` GHDL prints for VHDL-2008's matching operators.
 */
const LIBRARY_FILE =
  /(?:^|[\\/])(?:std_logic_1164|numeric_std|numeric_bit|numeric_std_unsigned|numeric_bit_unsigned|std_logic_arith|std_logic_unsigned|std_logic_signed|std_logic_misc)(?:-body)?\.vhdl?$/i;

/** `STD_LOGIC_1164."and": arguments of overloaded 'and' operator are not of the same length`, from VHDL-87 to 2008. */
const LOGICAL_LENGTH = /^STD_LOGIC_1164\."(?<operator>\w+)": arguments of overloaded '\w+' operator are not of the same length$/i;
/** VHDL-2008's matching operators on vectors: `parameters of '?=' array operator are not of the same length`. */
const MATCHING_LENGTH = /^parameters of '(?<operator>\?(?:\/=|<=|>=|=|<|>))' array operator are not of the same length$/;

export const MATCHING_OPERATORS: ReadonlySet<string> = new Set(['?=', '?/=', '?<', '?<=', '?>', '?>=']);

/** The operator a library message says got two sides of different lengths, in lower case. */
export function lengthCheckOperator(message: string): string | undefined {
  const logical = LOGICAL_LENGTH.exec(message)?.groups?.operator.toLowerCase();
  if (logical !== undefined) return LOGICAL_OPERATORS.has(logical) ? logical : undefined;
  return MATCHING_LENGTH.exec(message)?.groups?.operator;
}

/** A message GHDL placed in its own library that HDLBoard knows how to place in the design. */
export function isLibraryCheck(fileName: string, message: string): boolean {
  return LIBRARY_FILE.test(fileName) && lengthCheckOperator(message) !== undefined;
}
