// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { cellAtCaret } from '../symbols/caretPosition';
import type { SourceText } from '../testbenchTemplate/sourceText';
import { splitLines, startOfLine } from '../textLines';
import { architectureAbove } from '../vhdlStructure';
import { architectureEntity } from '../vhdlUnits';

/** The architecture a place in the code is in. */
export interface EnclosingArchitecture {
  /** 1-based. */
  readonly headerLine: number;
  /** Where its header line starts. */
  readonly start: number;
  /** The entity it is `of`; `undefined` when its header cannot be read. */
  readonly entity: string | undefined;
}

/** The architecture `offset` is in; `undefined` outside one. Pure. */
export function enclosingArchitecture(read: SourceText, offset: number): EnclosingArchitecture | undefined {
  const line = cellAtCaret(read.code, offset).line + 1;
  const header = architectureAbove(splitLines(read.code), line);
  if (header === undefined) return undefined;
  const start = startOfLine(read.code, header.line);
  return { headerLine: header.line, start, entity: architectureEntity(read.code.slice(start, offset)) };
}
