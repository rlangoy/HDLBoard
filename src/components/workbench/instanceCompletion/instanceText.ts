// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * An instance as the completion writes it (docs/impl_verilog_instance_completion.md § 4): one
 * connection a line, the brackets in a column, every value left for the student:
 *
 *     counter #(
 *         .WIDTH ()
 *     ) u1 (
 *         .clk (),
 *         .q   ()
 *     );
 */

import { indentStep } from '../tabIndent';
import { widest } from '../textLines';

/** `( … )` with a connection for each of `names`; its last line has the statement's `indent`. */
export function connectionListText(names: readonly string[], indent: string): string {
  const inner = indent + indentStep(indent);
  const width = widest(names);
  const lines = names.map((name) => `${inner}.${name.padEnd(width)} ()`);
  return `(\n${lines.join(',\n')}\n${indent})`;
}
