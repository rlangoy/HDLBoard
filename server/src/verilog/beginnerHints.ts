// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What Icarus cannot tell a beginner: why a file seems to hold no module, and which of
 * the design's ports the board leaves alone. Pure.
 */

import { boardInputNames, boardPortKeys, type BoardIo } from '../engines/boardPorts.js';
import { editDistance, suggestBoardInput, suggestBoardOutput } from '../engines/boardPortSuggestions.js';
import { codeOnly, type Port } from './ports.js';

const MODULE = 'module';
/** `modul`, `moduel` and `modulle`, but not `model`'s neighbours further away. */
const MAX_MODULE_EDITS = 2;
/** A word of 5 to 7 letters, a name, then a port list or the end: shaped like a module header. */
const MODULE_LIKE_HEADER = /^[ \t]*(?<word>[a-z]{5,7})[ \t]+[a-z_][\w$]*\s*[#(;]/im;
const MODULE_NAME_WITH_DIGIT = /\bmodule\s+(?<word>\d\w*)/;
const VHDL_ENTITY = /^[ \t]*(?<word>entity)\s+\w+\s+is\b/im;

const inBackticks = (text: string): string => `\`${text}\``;

/** One way a file can seem to hold no module: how it looks, and what to do about it. */
interface HeaderMistake {
  readonly pattern: RegExp;
  readonly advice: (word: string, fileName: string) => string | undefined;
}

const HEADER_MISTAKES: readonly HeaderMistake[] = [
  {
    pattern: MODULE_NAME_WITH_DIGIT,
    advice: (name) => `${inBackticks(name)} is not a valid module name. A Verilog name starts with a letter or \`_\`.`,
  },
  {
    pattern: VHDL_ENTITY,
    advice: (_, fileName) => `This is VHDL code in a Verilog file. Rename ${fileName} so that its name ends in .vhdl.`,
  },
  {
    pattern: MODULE_LIKE_HEADER,
    advice: (word) => (isModuleTypo(word) ? `Replace "${word}" with "${MODULE}" to start a Verilog module.` : undefined),
  },
];

const isModuleTypo = (word: string): boolean => word !== MODULE && editDistance(word.toLowerCase(), MODULE) <= MAX_MODULE_EDITS;

/** Why the scanner found no module in the file; undefined when nothing in it looks like one. */
export function moduleDeclarationHint(source: string, fileName: string): string | undefined {
  const code = codeOnly(source);
  for (const { pattern, advice } of HEADER_MISTAKES) {
    const found = pattern.exec(code);
    const text = found?.groups && advice(found.groups.word, fileName);
    if (found && text) return `${fileName}:${lineAt(code, found.index)}: error: ${text}`;
  }
  return undefined;
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split('\n').length;

/** The top module, and what it is run on. */
export interface TopOnBoard {
  readonly ports: readonly Port[];
  readonly board: BoardIo;
  /** The ports something else than the board is connected to: the serial terminal. */
  readonly connected: ReadonlySet<string>;
  readonly file: { readonly name: string; readonly content: string };
  readonly module: string;
}

const CLOCK_NAME = /clk|clock/i;

/** The ports that are neither the board's nor the serial terminal's. An `inout` is left alone: no board pin is one. */
function unconnectedPorts({ ports, board, connected }: TopOnBoard): Port[] {
  const boardNames = boardPortKeys(board);
  return ports.filter(({ name, direction }) => direction !== 'inout' && !boardNames.has(name.toLowerCase()) && !connected.has(name));
}

/**
 * Near misses of an unused board pin (`LED` for `LEDR`). Custom ports are legal, so
 * nothing is said about a name that only resembles a pin a little.
 */
export function misspelledPortHints(top: TopOnBoard): string[] {
  return unconnectedPorts(top).flatMap((port) => {
    const pin = meantPin(top, port);
    return pin === undefined ? [] : [hint(top, port, pin)];
  });
}

/**
 * For a design that runs on the board: also the inputs nothing drives. Icarus says only
 * "dangling input port 1 (clk) floating", and the LEDs show an unknown value.
 */
export function boardRunPortHints(top: TopOnBoard): string[] {
  return unconnectedPorts(top).flatMap((port) => {
    const pin = meantPin(top, port);
    return pin !== undefined || port.direction === 'input' ? [hint(top, port, pin)] : [];
  });
}

function hint(top: TopOnBoard, port: Port, pin: string | undefined): string {
  const { name, direction } = port;
  const subject = `Warning: ${inBackticks(name)} (${top.file.name}, line ${portLine(top, name)}) is not a board ${direction}`;
  const effect = direction === 'input' ? 'The board does not drive this input, so its value is unknown.' : 'The board does not show this output.';
  if (pin !== undefined) return `${subject} — did you mean ${inBackticks(pin)}? ${effect}`;
  return `${subject}. ${effect} ${inputAdvice(top.board, name)}`;
}

function inputAdvice(board: BoardIo, name: string): string {
  if (CLOCK_NAME.test(name)) return `The board's clock is named ${inBackticks(board.clock.port)}.`;
  return `The board's inputs are ${boardInputNames(board).map(inBackticks).join(', ')}.`;
}

/** The unused board pin a port was probably meant to be: one edit away, or without its active-low suffix. */
function meantPin({ ports, board }: TopOnBoard, { name, direction }: Port): string | undefined {
  if (name.length < 2) return undefined;
  const declared = new Set(ports.map((port) => port.name.toLowerCase()));
  const suggest = direction === 'input' ? suggestBoardInput : suggestBoardOutput;
  const pin = suggest(name, declared, board);
  const isNear = pin !== undefined && (pin.toLowerCase() === `${name.toLowerCase()}_n` || editDistance(name.toLowerCase(), pin.toLowerCase()) === 1);
  return isNear ? pin : undefined;
}

const NAME = /[A-Za-z_][\w$]*/g;

/** The line that declares the port: the first that names it, from the module's header on. */
function portLine({ file, module }: TopOnBoard, name: string): number {
  const code = codeOnly(file.content);
  const words = [...code.matchAll(NAME)];
  const header = words.findIndex(([word], i) => word === module && words[i - 1]?.[0] === MODULE);
  const found = words.slice(header + 1).find(([word]) => word === name);
  return lineAt(code, found?.index ?? 0);
}
