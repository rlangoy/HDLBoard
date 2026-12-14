// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What a beginner reads about a Verilog mistake. Each text names the student's own code,
 * then says what to type. No compiler vocabulary, and nothing the source does not show.
 */

import { code } from '../codeMarkup';

const BLOCK = `${code('begin')} and ${code('end')}`;
const COMBINATIONAL = code('always @(*)');
const CLOCKED = code('always @(posedge clk)');

/** Words and symbols from VHDL, C and other languages. */
export const foreignText = {
  operator: (written: string, verilog: string): string => `${code(written)} is not an operator in Verilog. Write ${code(verilog)} instead.`,
  notEqual: (written: string): string => `Verilog writes "not equal" as ${code('!=')}, not ${code(written)}.`,
  atLeast: (): string => `Write ${code('>=')} for "greater than or equal". ${code('=>')} is not a comparison in Verilog.`,
  colonEquals: (): string => `Verilog has no ${code(':=')}. Use ${code('=')}, or ${code('<=')} in a clocked ${code('always')} block.`,
  others: (): string => `${code("(others => '0')")} is VHDL. In Verilog, ${code('0')} clears every bit of a vector and ${code('~0')} sets every bit.`,
  characterLiteral: (written: string, bit: string): string => `Verilog writes a single bit as ${code(`1'b${bit}`)}, not ${code(written)}.`,
  whenElse: (): string => `${code('when ... else')} is VHDL. Verilog writes ${code('condition ? value1 : value2')}.`,
  caseWhen: (): string => `A Verilog case value has no ${code('when')}. Write the value and a colon, as in ${code("2'b00: LEDR = 1;")}`,
  then: (): string => `Verilog has no ${code('then')}. Delete it. Put ${BLOCK} around the statements if there are several.`,
  caseIs: (): string => `Verilog has no ${code('is')} after ${code('case (...)')}. Delete it.`,
  closing: (written: string, verilog: string): string => `Verilog writes ${code(written)} as ${code(verilog)}.`,
  switchWord: (): string => `Verilog uses ${code('case (...)')} and ${code('endcase')} instead of ${code('switch')}.`,
  brace: (brace: string, word: string): string => `Verilog starts and ends a block with ${BLOCK}. Write ${code(word)} instead of ${code(brace)}.`,
  range: (word: string): string => `Verilog writes a range with a colon, as in ${code('[3:0]')}, not with ${code(word)}.`,
  signal: (word: string): string =>
    `${code(word)} is VHDL. Verilog has ${code('wire')} (driven by ${code('assign')}) and ${code('reg')} (set in ${code('always')}), as in ${code('wire [9:0] count;')}`,
  constant: (): string => `${code('constant')} is VHDL. Verilog writes ${code('localparam WIDTH = 10;')}`,
  process: (): string => `${code('process')} is VHDL. Verilog uses ${CLOCKED} for registers, and ${COMBINATIONAL} for logic without a clock.`,
  port: (verilog: string): string => `This port is written as in VHDL. Verilog writes ${code(verilog)}.`,
  portDirection: (word: string, verilog: string): string => `Verilog has no port direction ${code(word)}. Write ${code(verilog)}.`,
  comment: (marker: string): string => `${code(marker)} does not start a comment in Verilog. Use ${code('//')}.`,
  curlyQuote: (): string => `This is a typographic quote, often copied from a web page or a document. Type a straight ${code("'")} instead.`,
  systemVerilog: (word: string, verilog: string): string => `${code(word)} is SystemVerilog. In Verilog, write ${verilog}.`,
  loopVariable: (): string =>
    `Verilog cannot declare the loop variable inside ${code('for')}. Write ${code('integer i;')} above the ${code('always')} block, then ${code('for (i = 0; ...)')}.`,
  vhdlWord: (word: string): string => `${code(word)} is VHDL. A Verilog design is written between ${code('module')} and ${code('endmodule')}.`,
  moduleBrace: (): string => `A Verilog module has no braces. End the port list with ${code(');')} and the module with ${code('endmodule')}.`,
  singleQuotes: (text: string): string => `Verilog writes text in double quotes. Write ${code(`"${text}"`)}.`,
  directive: (word: string): string => `${code(word)} needs a backtick character directly in front of it, with no space.`,
};

/** How numbers and names are written. */
export const spellingText = {
  missingBaseQuote: (written: string, verilog: string): string => `${code(written)} is missing the ${code("'")} after the width. Write ${code(verilog)}.`,
  cNumber: (written: string, verilog: string): string => `Verilog writes ${code(written)} as ${code(verilog)}: the width in bits, ${code("'")}, the base and the digits.`,
  digitBeforeUnderscore: (): string => `A number must have a digit right after its base, as in ${code("8'b0000_0001")}.`,
  startsWithDigit: (name: string): string => `${code(name)} is not a valid name. A Verilog name starts with a letter or ${code('_')}.`,
  hyphen: (name: string): string => `${code(name)} is not a valid name, because ${code('-')} means minus. Write ${code(name.replace(/-/g, '_'))}.`,
  reservedWord: (word: string): string => `${code(word)} is a word Verilog uses itself, so it cannot be a name here. Choose another name.`,
  partSelect: (verilog: string): string => `Use square brackets to select bits, as in ${code(verilog)}. Parentheses call a function.`,
};

/** How statements and blocks fit together. */
export const blockText = {
  conditionParentheses: (word: string): string => `The condition needs parentheses: write ${code(`${word} (condition)`)}.`,
  missingAt: (): string => `An ${code('always')} block needs ${code('@')} before its parentheses, as in ${CLOCKED}.`,
  semicolonAfterHeader: (word: string, line: number): string =>
    `The ${code(';')} at the end of line ${line} ends the ${code(word)} there, so nothing after it belongs to it. Delete that ${code(';')}.`,
  semicolonInHeader: (word: string): string => `This ${code(';')} ends the ${code(word)}, so the block after it does not belong to it. Delete the ${code(';')}.`,
  endBeforeElse: (line: number): string => `The ${code('begin')} on line ${line} is still open here. Add ${code('end')} before this ${code('else')}.`,
  semicolonAfterEnd: (line: number): string => `The ${code(';')} after ${code('end')} on line ${line} ends the ${code('if')}, so ${code('else')} has nothing to belong to. Delete that ${code(';')}.`,
  elseNeedsBlock: (line: number): string =>
    `Only one statement can stand between ${code('if')} and ${code('else')}. Put ${BLOCK} around the statements after line ${line}.`,
  headerNeedsBlock: (word: string, line: number): string =>
    `Only the first statement belongs to the ${code(word)} on line ${line}. Put ${BLOCK} around all its statements.`,
  caseNeedsBlock: (line: number): string => `Only one statement can follow the case value on line ${line}. Put ${BLOCK} around its statements.`,
  extraEnd: (): string => `This ${code('end')} has no ${code('begin')}. Add the missing ${code('begin')}, or delete this ${code('end')}.`,
  moduleEnd: (): string => `A module ends with ${code('endmodule')}. ${code('end')} only closes a ${code('begin')}.`,
  outsideAlways: (word: string): string =>
    `${code(word)} must be inside an ${code('always')} block. Put ${code('always @(*) begin')} before it and ${code('end')} after it.`,
  openComment: (line: number): string => `The comment that starts with ${code('/*')} on line ${line} never ends. Add ${code('*/')} where it should stop.`,
};

/** One statement with a part missing. */
export const statementText = {
  missingBracket: (opening: string, closing: string): string => `This line has more ${code(opening)} than ${code(closing)}. Add the missing ${code(closing)}.`,
  extraBracket: (opening: string, closing: string): string => `This line has more ${code(closing)} than ${code(opening)}. Delete the extra ${code(closing)}, or add the missing ${code(opening)}.`,
  missingEquals: (name: string): string => `Write ${code('=')} between ${code(name)} and its value.`,
  missingSemicolonBefore: (word: string): string => `Every statement ends with ${code(';')}. Add one before ${code(word)}.`,
  missingElseValue: (): string => `${code('?')} needs two values with a colon between them, as in ${code('condition ? 1 : 0')}.`,
  missingValue: (operator: string): string => `A value is missing after ${code(operator)}.`,
  missingOperator: (left: string, right: string): string => `Something is missing between ${code(left)} and ${code(right)}, such as an operator or a comma.`,
  afterCaseHeader: (word: string): string => `Nothing goes after ${code('case (...)')} on its line. Delete this ${code(word)}. ${code('endcase')} ends the list.`,
};

/** A module's port list. */
export const portListText = {
  comma: (name: string): string => `Separate the ports with a comma. Add ${code(',')} after ${code(name)}.`,
  semicolonBetween: (): string => `Separate ports with a comma. Replace ${code(';')} with ${code(',')} here.`,
  lastComma: (): string => `No port follows this comma. Delete the last ${code(',')} in the port list.`,
  lastSemicolon: (): string => `No ${code(';')} goes after the last port. Delete it. The ${code(';')} belongs after the closing ${code(')')}.`,
  notClosed: (line: number): string => `The port list is not closed. Add ${code(');')} after line ${line}.`,
  notClosedBefore: (): string => `The port list is not closed. Write ${code(');')} here instead of ${code(';')}.`,
  noDirection: (name: string): string => `${code(name)} has no direction. Write ${code('input')} or ${code('output')} before it in the port list.`,
  rangeAfterName: (): string => `Put the range before the port name, as in ${code('input [9:0] SW')}.`,
};

/** An instance of a module. */
export const instanceText = {
  missingSemicolon: (line: number): string => `Probably a missing ${code(';')} after the module instance, at the end of line ${line}.`,
  notClosed: (module: string, line: number): string => `The instance of ${code(module)} on line ${line} is not closed. Add ${code(');')} after its last connection.`,
  extraClose: (): string => `This ${code(')')} has no ${code('(')}. Delete it.`,
  missingComma: (port: string, line: number): string => `Separate the connections with a comma. Add ${code(',')} after ${code(port)} on line ${line}.`,
  lastComma: (line: number): string => `No connection follows the last comma, on line ${line}. Delete that ${code(',')}.`,
  arrow: (verilog: string): string => `${code('=>')} connects a port in VHDL. Verilog writes ${code(verilog)}.`,
  missingDot: (port: string): string => `A port connection starts with a dot. Write ${code(`.${port}(...)`)}.`,
  mixed: (): string => `Connect every port by name, as in ${code('.a(x)')}, or every port by position. One instance cannot do both.`,
  parameter: (name: string, value: string): string => `A parameter is set with a dot and parentheses. Write ${code(`#(.${name}(${value}))`)}.`,
  insideBlock: (module: string): string =>
    `An instance of ${code(module)} cannot be inside an ${code('always')} or ${code('initial')} block. Move it out of the block.`,
  needsName: (module: string): string => `Give this instance of ${code(module)} a name of its own, as in ${code(`${module} u1 (...);`)}`,
  unconnectedInput: (port: string, module: string): string =>
    `Input ${code(port)} of ${code(module)} is not connected, so its value is unknown. Add ${code(`.${port}(...)`)} to the instance.`,
  /** `half u1 (x, , s, c)`. */
  emptyPosition: (port: string, module: string, number: string): string =>
    `Input ${code(port)} of ${code(module)} is not connected, so its value is unknown. Write a signal as number ${number} in the list.`,
  /** `.en()` is there, with nothing in it. */
  emptyInput: (port: string, module: string): string =>
    `Input ${code(port)} of ${code(module)} is not connected, so its value is unknown. Write a signal between the parentheses of ${code(`.${port}()`)}.`,
};

/** Names and values Icarus could not use. */
export const nameText = {
  undeclared: (name: string): string => `${code(name)} is not declared in this module. Check the spelling, or declare it with ${code('wire')} or ${code('reg')} above this line.`,
  declaredLater: (name: string, line: number): string => `${code(name)} is declared on line ${line}, after it is used here. Move the declaration above this line.`,
  macro: (name: string): string => `${code(name)} was made with ${code('define')}. Put a backtick character directly in front of it to use its value.`,
  loopVariable: (name: string): string => `${code(name)} is not declared. If it is a loop variable, write ${code(`integer ${name};`)} above the ${code('always')} block.`,
  edgeFunction: (written: string, edge: string): string => `Verilog has no ${code(written)}. Write the clock edge in the header: ${code(`always @(${edge} clk)`)}.`,
  noFunction: (name: string): string => `${code(`${name}(...)`)} calls a function, but no function is named ${code(name)}. To select a bit, use square brackets.`,
  noTask: (name: string): string => `There is no task named ${code(name)}. Check the spelling.`,
  systemTask: (name: string): string => `Write ${code(`$${name}`)}. Verilog's built-in tasks start with ${code('$')}.`,
  taskOutside: (name: string): string => `${code(name)} must be inside an ${code('initial')} or ${code('always')} block.`,
  closingQuote: (): string => `This text has no closing ${code('"')}. Add it before the end of the line.`,
  declarationInBlock: (): string => `Verilog does not allow a declaration after ${code('begin')}. Move it above the ${code('always')} or ${code('initial')} block.`,
  alwaysNeverWaits: (): string => `This ${code('always')} block never waits. Write ${COMBINATIONAL} for logic, or ${CLOCKED} for registers.`,
  nestedModule: (line: number): string => `A module cannot be inside another module. Add ${code('endmodule')} before line ${line} to close the first one.`,
  noSuchBit: (select: string, name: string, range?: string): string =>
    range === undefined
      ? `${code(select)} does not exist. Check the range in the declaration of ${code(name)}.`
      : `${code(select)} does not exist, because ${code(name)} is declared ${code(range)}.`,
  array: (name: string): string => `The range after ${code(name)} makes it a list of separate bits. For a vector, put the range before the name, as in ${code(`[9:0] ${name}`)}.`,
  constantSelect: (): string => `The limits of a range must be constant numbers. To select one bit with a signal, write ${code('SW[index]')}.`,
  constantNeeded: (name: string): string => `${code(name)} can change while the design runs, but a constant is needed here.`,
  backtickInNumber: (): string => `A number has a straight quote ${code("'")} after its width, as in ${code("8'b00000001")}, not a backtick.`,
};
