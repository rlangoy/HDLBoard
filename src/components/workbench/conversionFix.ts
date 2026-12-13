// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a value of another type than its target, such as `LEDR <=
 * brytere;` with a `bit_vector`: the assigned value becomes one with the
 * conversions it needs, and the file gets the `use` clause they need. The same
 * for one side of an operator, such as `"111"` in `if antall = "111" then`. Pure.
 */

import { assignedValuesOn } from './assignmentValue';
import { offsetOfLine } from './diagnosticLocation';
import { joinEdits, splitLines, type TextEdit } from './textLines';
import { addUseClause } from './useClauseFix';
import type { VhdlPackage } from './vhdlPackages';

/** The assigned value as it was written, where it starts on its line, and the conversion to write instead. */
export interface ValueConversion {
  readonly written: string;
  /** 0-based. */
  readonly start: number;
  readonly conversion: string;
  /** What the value is assigned to, maybe on an earlier line; absent for one side of an operator. */
  readonly target?: string;
  /** The package the conversion needs, when the file does not use it yet. */
  readonly pkg?: VhdlPackage;
}

/**
 * `conversion` in place of a value assigned on `line`. `undefined` when the value
 * `written` is no longer at the same place, assigned to the same target.
 */
export function convertValue(content: string, line: number, conversion: ValueConversion): TextEdit | undefined {
  const isStillWritten = assignedValuesOn(splitLines(content), line).some(
    ({ target, value }) => target.text === conversion.target && value.start === conversion.start && value.text === conversion.written,
  );
  return isStillWritten ? replaced(content, line, conversion) : undefined;
}

/**
 * `conversion` in place of one side of an operator on `line`. `undefined` when
 * that side is no longer `written`, at the same place.
 */
export function convertOperand(content: string, line: number, conversion: ValueConversion): TextEdit | undefined {
  const { written, start } = conversion;
  const isStillWritten = lineOf(content, line).slice(start, start + written.length) === written;
  return isStillWritten ? replaced(content, line, conversion) : undefined;
}

function lineOf(content: string, line: number): string {
  return splitLines(content)[line - 1] ?? '';
}

function replaced(content: string, line: number, { written, start, conversion, pkg }: ValueConversion): TextEdit {
  const offset = offsetOfLine(content, line) + start;
  const replacement = { offset, removed: written.length, text: conversion, caret: offset + conversion.length };
  const added = pkg && addUseClause(content, pkg, line);
  return added ? joinEdits(content, added, replacement) : replacement;
}
