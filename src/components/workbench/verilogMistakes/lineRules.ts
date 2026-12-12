// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Finds another language's words on the line Icarus rejected, or on the one above it. Pure. */

import type { Advice } from '../diagnosticAdvice';
import { FOREIGN_WORDS, type LineMistake } from './foreignWords';
import { adviceOn, codeAt, codeLineAbove, type MistakePlace } from './sourceView';

/** Inside `@(a or b)`, `or` is Verilog's own word. The parentheses stay: they are part of the header's shape. */
const EVENTS = /(?<=@\s*\()[^()]*(?=\))/g;

const blank = (text: string): string => ' '.repeat(text.length);

function mistakeOn(place: MistakePlace, line: number, mistake: LineMistake): Advice | undefined {
  const text = codeAt(place.view, line).replace(EVENTS, blank);
  const found = mistake.pattern.exec(text);
  // A word the student declared is a name, whatever it means in VHDL.
  if (found === null || place.view.declared.has(found[0])) return undefined;
  const headline = mistake.headline(found, text.slice(0, found.index));
  if (headline === undefined) return undefined;
  return adviceOn(place, line, { headline, span: { start: found.index, end: found.index + found[0].length } });
}

/**
 * The reported line, then the one above it: Icarus notices `if (a) then` on the next line.
 * A line that ends in `;` would have been reported itself.
 */
function linesToCheck({ line, view }: MistakePlace): number[] {
  const above = codeLineAbove(view, line);
  const isFinished = above === undefined || codeAt(view, above).trimEnd().endsWith(';');
  return isFinished ? [line] : [line, above];
}

export function foreignWordAdvice(place: MistakePlace): Advice | undefined {
  for (const line of linesToCheck(place)) {
    for (const mistake of FOREIGN_WORDS) {
      const advice = mistakeOn(place, line, mistake);
      if (advice !== undefined) return advice;
    }
  }
  return undefined;
}
