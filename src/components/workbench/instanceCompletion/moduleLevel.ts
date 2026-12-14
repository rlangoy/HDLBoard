// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Where in a Verilog file an instance may stand: in a module, and not in an `always` or
 * `initial` block, a function or a task (Icarus: "Malformed statement"). Pure.
 */

import type { Range } from '../testbenchTemplate/sourceText';

const MODULE = /\b(?:macro)?module\b[\s\S]*?(?:\bendmodule\b|$)/g;
const MODULE_NAME = /^\w+\s+(\w+)/;
const SEMICOLON = ';';

/** The module `offset` is in, from its `module` to its `endmodule`, or to the end of the file. */
export function enclosingModule(code: string, offset: number): Range | undefined {
  const modules = [...code.matchAll(MODULE)].map(({ index, 0: text }) => ({ from: index, to: index + text.length }));
  return modules.find(({ from, to }) => from <= offset && offset <= to);
}

/** Whether `offset` is in the module called `name`: an instance of it there would hold itself, without end. */
export function isInModule(code: string, offset: number, name: string): boolean {
  const module = enclosingModule(code, offset);
  return module !== undefined && MODULE_NAME.exec(code.slice(module.from, module.to))?.[1] === name;
}

/** Whether the statement that starts at `offset` is an item of its module, or of a generate block in it. */
export function isAtModuleLevel(code: string, offset: number): boolean {
  const module = enclosingModule(code, offset);
  if (module === undefined) return false;
  const before = code.slice(module.from, offset);
  return before.includes(SEMICOLON) && !endsInProcedure(before);
}

/** Its two `;` end no statement. */
const FOR_HEADER = /\bfor\s*\([^;]*;[^;]*;/g;
const PROCEDURE_WORD =
  /(?:;|\b(?<word>always\w*|initial|function|task|begin|fork|case[xz]?|end|join\w*|endcase|endfunction|endtask)\b)(?<goesOn>\s*else\b)?/g;
/** Their one statement may be a block: they end with it, or at its `;`. */
const STARTERS = /^(?:always\w*|initial)$/;
const SUBPROGRAMS = /^(?:function|task)$/;
const OPENERS = /^(?:begin|fork|case[xz]?|function|task)$/;

interface Nesting {
  readonly isInside: boolean;
  readonly depth: number;
}

/** Whether `code`, from the start of a module, stops inside a block that runs step by step. */
function endsInProcedure(code: string): boolean {
  let nesting: Nesting = { isInside: false, depth: 0 };
  const statements = code.replace(FOR_HEADER, 'for (');
  for (const { groups = {} } of statements.matchAll(PROCEDURE_WORD)) nesting = after(nesting, groups.word ?? SEMICOLON, groups.goesOn !== undefined);
  return nesting.isInside;
}

function after({ isInside, depth }: Nesting, word: string, goesOn: boolean): Nesting {
  if (STARTERS.test(word)) return { isInside: true, depth };
  if (!isInside && !SUBPROGRAMS.test(word)) return { isInside, depth };
  const depthAfter = depth + depthChange(word);
  return { isInside: depthAfter > 0 || goesOn, depth: depthAfter };
}

function depthChange(word: string): number {
  if (word === SEMICOLON) return 0;
  return OPENERS.test(word) ? 1 : -1;
}
