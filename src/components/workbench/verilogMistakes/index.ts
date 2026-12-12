// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Advice on the mistakes beginners make in Verilog, for the messages Icarus words for
 * itself rather than for a student (docs/impl_verilog_beginner_mistakes.md).
 * icarusAdvice.ts decides when these rules get their turn.
 */

import type { Advice } from '../diagnosticAdvice';
import { blockAdvice, openCommentAdvice } from './blockRules';
import { instanceAdvice } from './instanceRules';
import { foreignWordAdvice } from './lineRules';
import { portListAdvice } from './portListRules';
import { firstAdvice, type MistakePlace } from './sourceView';
import { statementAdvice } from './statementRules';

export { insidePortList, portListMessageAdvice, WRONG_SEPARATOR } from './portListRules';
export { isConsequence, messageAdvice } from './messageRules';
export { codeOf, openCommentLine, type MistakePlace, type SourceView } from './sourceView';

/** For a line Icarus could not read: what the line itself shows for certain. */
export function writtenMistakeAdvice(place: MistakePlace): Advice | undefined {
  return firstAdvice([openCommentAdvice, foreignWordAdvice, portListAdvice, instanceAdvice], place);
}

/** For a line Icarus could not read, when no word in it is wrong: what it lacks, or how the statements around it fit together. */
export function shapeMistakeAdvice(place: MistakePlace): Advice | undefined {
  return firstAdvice([statementAdvice, blockAdvice], place);
}
