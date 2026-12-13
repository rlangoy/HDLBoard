// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { insertBegin, replaceWithBegin } from './beginFix';
import { convertArgument, convertOperand, convertValue } from './conversionFix';
import type { QuickFix } from './diagnosticAdvice';
import { replaceEntityName } from './entityNameFix';
import type { TextEdit } from './textLines';
import { addIeeeLibrary, addUseClause } from './useClauseFix';

/** The change applying `fix`, offered on 1-based `line`, makes to the file; `undefined` when it no longer applies. */
export function quickFixEdit(content: string, fix: QuickFix, line: number): TextEdit | undefined {
  switch (fix.kind) {
    case 'addIeeeLibrary':
      return addIeeeLibrary(content, line);
    case 'addUseClause':
      return addUseClause(content, fix.pkg, line);
    case 'insertBegin':
      return insertBegin(content, line);
    case 'replaceWithBegin':
      return replaceWithBegin(content, line);
    case 'replaceEntityName':
      return replaceEntityName(content, line, fix);
    case 'convertValue':
      return convertValue(content, line, fix);
    case 'convertArgument':
      return convertArgument(content, line, fix);
    case 'convertOperand':
      return convertOperand(content, line, fix);
  }
}
