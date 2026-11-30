// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for `LEDR <= brytere;` when one is a `bit_vector` and the other a
 * `std_logic_vector` (or a `bit` and a `std_logic`): the assigned value becomes
 * the conversion the advice shows. Pure.
 */

import { offsetOfLine } from './diagnosticLocation';
import { splitLines, type TextEdit } from './textLines';
import { assignmentOn } from './vhdlExpression';

/** The assigned value as it was written, where it starts on its line, and the conversion to write instead. */
export interface ValueConversion {
  readonly written: string;
  /** 0-based. */
  readonly start: number;
  readonly conversion: string;
}

/**
 * `conversion` in place of the value assigned on `line`. `undefined` when that
 * is no longer the value `written`, at the same place.
 */
export function convertValue(content: string, line: number, { written, start, conversion }: ValueConversion): TextEdit | undefined {
  const value = assignmentOn(splitLines(content)[line - 1] ?? '')?.value;
  if (value?.start !== start || value.text !== written) return undefined;
  const offset = offsetOfLine(content, line) + start;
  return { offset, removed: written.length, text: conversion, caret: offset + conversion.length };
}
