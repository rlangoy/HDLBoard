// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Quick Fix for a value of another type than its target, such as `LEDR <=
 * brytere;` with a `bit_vector`: the assigned value becomes one with the
 * conversions it needs, and the file gets the `use` clause they need. Pure.
 */

import { offsetOfLine } from './diagnosticLocation';
import { joinEdits, splitLines, type TextEdit } from './textLines';
import { addUseClause } from './useClauseFix';
import { assignmentOn } from './vhdlExpression';
import type { VhdlPackage } from './vhdlPackages';

/** The assigned value as it was written, where it starts on its line, and the conversion to write instead. */
export interface ValueConversion {
  readonly written: string;
  /** 0-based. */
  readonly start: number;
  readonly conversion: string;
  /** The package the conversion needs, when the file does not use it yet. */
  readonly pkg?: VhdlPackage;
}

/**
 * `conversion` in place of the value assigned on `line`. `undefined` when that
 * is no longer the value `written`, at the same place.
 */
export function convertValue(content: string, line: number, { written, start, conversion, pkg }: ValueConversion): TextEdit | undefined {
  const value = assignmentOn(splitLines(content)[line - 1] ?? '')?.value;
  if (value?.start !== start || value.text !== written) return undefined;
  const offset = offsetOfLine(content, line) + start;
  const replaced = { offset, removed: written.length, text: conversion, caret: offset + conversion.length };
  const added = pkg && addUseClause(content, pkg, line);
  return added ? joinEdits(content, added, replaced) : replaced;
}
