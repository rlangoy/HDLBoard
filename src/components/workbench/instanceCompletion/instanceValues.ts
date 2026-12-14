// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** A Verilog instance's values as a form to fill in (docs/impl_verilog_instance_completion.md § 5). Pure. */

import { caretAfterWritingIn, neighbourIn, type Direction, type ValueForm } from '../codeCompletion/valueForm';
import { sourceText, type Range, type SourceText } from '../testbenchTemplate/sourceText';
import { ANOTHER_INSTANCE, isPartlyRead, moduleInstanceAt, type ModuleInstance } from './moduleInstance';

/** What Tab, or Shift+Tab, selects from `selection`; `undefined` when that is not in a value of an instance. */
export function neighbourConnection(source: string, selection: Range, direction: Direction): Range | undefined {
  const form = formAt(source, selection.from);
  return form && neighbourIn(form, selection, direction);
}

/** Where the caret goes once something is written at `at`: the first empty value after it, or after the instance. */
export function caretAfterConnecting(source: string, at: number): number {
  const form = formAt(source, at);
  return form === undefined ? at : caretAfterWritingIn(form, at);
}

function formAt(source: string, at: number): ValueForm | undefined {
  const read = sourceText('verilog', source);
  const instance = moduleInstanceAt(read, at);
  if (instance === undefined) return undefined;
  const { parameters, ports } = instance;
  const isCut = isPartlyRead(parameters);
  // Going from one list to the other would skip what is not read of the parameters.
  const isInParameters = isCut && at < (ports?.start ?? instance.end);
  const lists = isCut ? [isInParameters ? parameters : ports] : [parameters, ports];
  const values = lists.flatMap((list) => list?.connections ?? []).map(({ value }) => value);
  return { read, values, end: isInParameters ? undefined : endOfStatement(read, instance) };
}

/** `.a(x)),` has one `)` too many: the list goes on behind it. */
const CLOSED_TOO_EARLY = /^\s*(?:,|;?\s*\.)/;

/** After the instance's `;`; `undefined` while its ports are not closed, or not all read: `b(y)` without its dot. */
function endOfStatement({ code }: SourceText, { ports, end }: ModuleInstance): number | undefined {
  if (ports?.close === undefined || ports.byPosition.length > 0) return undefined;
  const rest = code.slice(end);
  if (CLOSED_TOO_EARLY.test(rest) && !ANOTHER_INSTANCE.test(rest)) return undefined;
  const semicolon = /^\s*;/.exec(rest);
  return end + (semicolon?.[0].length ?? 0);
}
