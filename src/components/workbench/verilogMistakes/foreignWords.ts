// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Words, operators and numbers written the way VHDL, C or SystemVerilog writes them.
 * Icarus says only "syntax error" about all of these. Each entry finds one on a line
 * that Icarus has rejected; what it matches is exactly what gets underlined. Pure.
 */

import { isVerilogReservedWord } from '../verilogWords';
import { blockText, foreignText, instanceText, spellingText } from './mistakeText';

export interface LineMistake {
  /** The wrong text, and nothing else: context goes in lookarounds. */
  readonly pattern: RegExp;
  /** `before` is the line's code up to the match. No headline: this match is not a mistake after all. */
  readonly headline: (found: RegExpExecArray, before: string) => string | undefined;
}

/** A word operator: its symbol in an expression, and in a condition when that is another. */
interface Operator {
  readonly symbol: string;
  readonly inCondition?: string;
}

const CONDITION = /\b(?:if|while)\b/;

const OPERATORS: ReadonlyMap<string, Operator> = new Map([
  ['and', { symbol: '&', inCondition: '&&' }],
  ['or', { symbol: '|', inCondition: '||' }],
  ['not', { symbol: '~', inCondition: '!' }],
  ['xor', { symbol: '^' }],
  ['nand', { symbol: '~(a & b)' }],
  ['nor', { symbol: '~(a | b)' }],
  ['xnor', { symbol: '~^' }],
  ['mod', { symbol: '%' }],
  ['rem', { symbol: '%' }],
  ['sll', { symbol: '<<' }],
  ['srl', { symbol: '>>' }],
]);

function operatorHeadline([word]: RegExpExecArray, before: string): string | undefined {
  const operator = OPERATORS.get(word);
  if (operator === undefined) return undefined;
  const symbol = CONDITION.test(before) ? operator.inCondition ?? operator.symbol : operator.symbol;
  return foreignText.operator(word, symbol);
}

const CLOSING_WORDS: ReadonlyMap<string, string> = new Map([
  ['if', 'end'], ['loop', 'end'], ['process', 'end'],
  ['case', 'endcase'], ['module', 'endmodule'], ['function', 'endfunction'],
]);

/** Words of SystemVerilog, and what does the same job in Verilog. */
const SYSTEM_VERILOG: ReadonlyMap<string, string> = new Map([
  ['int', '`integer`'], ['byte', '`reg [7:0]`'], ['bit', '`reg`'],
  ['logic', '`wire` with `assign`, or `reg` with `always`'],
  ['always_comb', '`always @(*)`'], ['always_latch', '`always @(*)`'], ['always_ff', '`always`'],
]);

function systemVerilogHeadline([word]: RegExpExecArray): string | undefined {
  const verilog = SYSTEM_VERILOG.get(word);
  return verilog === undefined ? undefined : foreignText.systemVerilog(word, verilog);
}

const DIRECTIONS: ReadonlyMap<string, string> = new Map([['in', 'input'], ['out', 'output'], ['inout', 'inout'], ['buffer', 'output']]);

/** `SW : in std_logic_vector(9 downto 0)` as Verilog: `input [9:0] SW`. */
function vhdlPort({ groups = {} }: RegExpExecArray): string {
  const { name, mode, left, right } = groups;
  const range = left === undefined ? '' : `[${left}:${right}] `;
  return foreignText.port(`${DIRECTIONS.get(mode) ?? mode} ${range}${name}`);
}

const BITS_PER_HEX_DIGIT = 4;
const C_PREFIX_LENGTH = 2;

/** `0xFF` as `8'hFF`, `0b1010` as `4'b1010`. */
function cNumber(written: string, base: 'h' | 'b'): string {
  const digits = written.slice(C_PREFIX_LENGTH);
  const bitsPerDigit = base === 'h' ? BITS_PER_HEX_DIGIT : 1;
  const width = digits.replace(/_/g, '').length * bitsPerDigit;
  return spellingText.cNumber(written, `${width}'${base}${digits}`);
}

/** Two names before the parenthesis (`half h(`), or nothing before the port: a connection, not a comparison. */
const IN_PORT_MAP = /^\s*(?:[A-Za-z_]\w*\s+[A-Za-z_]\w*\s*\(.*)?$/;

function arrow({ groups = {} }: RegExpExecArray, before: string): string {
  const { name, value } = groups;
  return value !== undefined && IN_PORT_MAP.test(before) ? instanceText.arrow(`.${name}(${value})`) : foreignText.atLeast();
}

/** A time (`10ns`) or a real (`1e9`) is a number, not a name that starts with a digit. */
const TIME_OR_REAL = /^\d+(?:e\d+|[munpf]?s)$/i;

const nameWithDigit = ([written]: RegExpExecArray): string | undefined =>
  TIME_OR_REAL.test(written) ? undefined : spellingText.startsWithDigit(written);

const reservedName = ([word]: RegExpExecArray): string | undefined =>
  isVerilogReservedWord(word) ? spellingText.reservedWord(word) : undefined;

/** `SW(3:0)`; a keyword before the parenthesis is no vector. */
const partSelect = ({ groups = {} }: RegExpExecArray): string | undefined =>
  isVerilogReservedWord(groups.name) ? undefined : spellingText.partSelect(`${groups.name}[${groups.range.trim()}]`);

/** Comments, directives and declarations: the start of a line tells which language it is. */
const DECLARATIONS: readonly LineMistake[] = [
  { pattern: /(?<=^\s*|[;,]\s*|\b(?:begin|end)\s+)--/, headline: () => foreignText.comment('--') },
  { pattern: /(?<=^\s*)#(?=\s+[A-Za-z])/, headline: () => foreignText.comment('#') },
  { pattern: /(?<=^\s*)(?:include|define|timescale|ifdef|ifndef)\b/, headline: ([word]) => foreignText.directive(word) },
  {
    pattern: /(?<name>\w+)\s*:\s*(?<mode>in|out|inout|buffer)\s+\w+(?:\s*\(\s*(?<left>\w+)\s+downto\s+(?<right>\w+)\s*\))?/,
    headline: vhdlPort,
  },
  { pattern: /(?<=^\s*)(?:signal|variable)(?=\s+\w+[\s,\w]*:)/, headline: ([word]) => foreignText.signal(word) },
  { pattern: /(?<=^\s*)constant(?=\s+\w+\s*:)/, headline: () => foreignText.constant() },
  { pattern: /(?<=^\s*(?:\w+\s*:\s*)?)process\b(?=\s*(?:\(|begin\b|$))/, headline: () => foreignText.process() },
  { pattern: /(?<=(?:^|[(,])\s*)(?:in|out)(?=\s+[\w[])/, headline: ([word]) => foreignText.portDirection(word, DIRECTIONS.get(word) ?? word) },
  { pattern: /(?<=^\s*)(?:library|architecture|entity)(?=\s+\w+)/, headline: ([word]) => foreignText.vhdlWord(word) },
  { pattern: /(?<=^\s*module\b.*)\{(?=\s*$)/, headline: () => foreignText.moduleBrace() },
  { pattern: /(?<=\bfor\s*\(\s*)int(?:eger)?\b/, headline: () => foreignText.loopVariable() },
  { pattern: /(?<=(?:^|;|\b(?:input|output|begin)\b)\s*)\b[a-z_]+(?=\s+[\w[@]|\s*$)/, headline: systemVerilogHeadline },
];

const STATEMENTS: readonly LineMistake[] = [
  { pattern: /(?<=\)\s*)then\b|\bthen(?=\s*$)/, headline: () => foreignText.then() },
  { pattern: /(?<=\bcase[xz]?\b.*\)\s*)is\b/, headline: () => foreignText.caseIs() },
  {
    pattern: /\bend\s+(?<kind>if|loop|process|case|module|function)\b(?=\s*;?\s*$)/,
    headline: ({ 0: written, groups = {} }) => foreignText.closing(written, CLOSING_WORDS.get(groups.kind) ?? 'end'),
  },
  { pattern: /(?<=^\s*|;\s*|\bbegin\s+)switch(?=\s*\()/, headline: () => foreignText.switchWord() },
  { pattern: /(?<=^\s*)when\b/, headline: () => foreignText.caseWhen() },
  { pattern: /(?<=\b(?:if|else|for|while|always|initial)\b.*)\{(?=\s*$)/, headline: () => foreignText.brace('{', 'begin') },
  { pattern: /(?<=^\s*)\}(?=\s*(?:else\b.*)?$)/, headline: () => foreignText.brace('}', 'end') },
  { pattern: /\b(?:if|while)(?=\s+[^\s(])/, headline: ([word]) => blockText.conditionParentheses(word) },
  { pattern: /\balways(?=\s*\()/, headline: () => blockText.missingAt() },
];

const EXPRESSIONS: readonly LineMistake[] = [
  { pattern: /[‘’“”]/, headline: () => foreignText.curlyQuote() },
  { pattern: /(?<==.*)\bwhen\b.*\belse\b/, headline: () => foreignText.whenElse() },
  { pattern: /(?<=[(,]\s*)'(?<text>[A-Za-z][\w ]*)'(?=\s*[,)])/, headline: ({ groups = {} }) => foreignText.singleQuotes(groups.text) },
  { pattern: /\(\s*others\s*=>[^)]*\)?/, headline: () => foreignText.others() },
  { pattern: /(?<![\w$'])'(?<bit>[01xzXZ])'/, headline: ({ 0: written, groups = {} }) => foreignText.characterLiteral(written, groups.bit) },
  { pattern: /:=/, headline: () => foreignText.colonEquals() },
  { pattern: /\/=|<>/, headline: ([written]) => foreignText.notEqual(written) },
  { pattern: /(?<name>[\w$]+)(?:\[[^\]]*\])?\s*=>\s*(?<value>[\w$]+(?:\[[^\]]*\])?)?/, headline: arrow },
  { pattern: /(?<=[=(?:&|^,]\s*|\b(?:and|or|xor)\s+)not\b(?=\s*[\w(])/, headline: operatorHeadline },
  {
    pattern: /(?<=[\w$\])]\s*)(?<!\b(?:begin|else|generate)\s+)\b(?:and|or|xor|nand|nor|xnor|mod|rem|sll|srl)\b(?=\s*[\w$(~!'])/,
    headline: operatorHeadline,
  },
  { pattern: /(?<=[[(][^[\]()]*)\b(?:downto|to)\b/, headline: ([word]) => foreignText.range(word) },
  { pattern: /\b(?<name>[A-Za-z_][\w$]*)\s*\((?<range>\s*\w+\s*:\s*\w+\s*)\)/, headline: partSelect },
];

const NUMBERS_AND_NAMES: readonly LineMistake[] = [
  { pattern: /(?<![\w'$.])0x[\da-f]+\b/i, headline: ([written]) => cNumber(written, 'h') },
  { pattern: /(?<![\w'$.])0b[01_]+\b/i, headline: ([written]) => cNumber(written, 'b') },
  {
    pattern: /(?<![\w'$.])(?<width>\d+)(?<rest>[bodh][\da-f_xz]+)\b/i,
    headline: ({ 0: written, groups = {} }) => spellingText.missingBaseQuote(written, `${groups.width}'${groups.rest}`),
  },
  { pattern: /'[bodh]\s*_/i, headline: () => spellingText.digitBeforeUnderscore() },
  { pattern: /(?<![\w'$.]|'[bodh]\s*)\d[\d_]*[A-Za-z]\w*/i, headline: nameWithDigit },
  {
    pattern: /(?<=^\s*(?:module|wire|reg|integer|input|output|inout|parameter|localparam)\b(?:\s+(?:wire|reg|signed)\b)*\s*(?:\[[^\]]*\]\s*)?)[A-Za-z_]\w*(?:-\w+)+/,
    headline: ([name]) => spellingText.hyphen(name),
  },
  {
    pattern: /(?<=\b(?:wire|reg|integer|input|output|inout|genvar)\s+(?:(?:wire|reg|signed)\s+)*(?:\[[^\]]*\]\s*)?)[a-z]\w*(?=\s*[;,=)])/,
    headline: reservedName,
  },
  { pattern: /(?<=\bassign\s+)[a-z]\w*(?=\s*(?:\[[^\]]*\]\s*)?=)/, headline: reservedName },
];

/** In order: the first that fits a line explains it. */
export const FOREIGN_WORDS: readonly LineMistake[] = [...DECLARATIONS, ...NUMBERS_AND_NAMES, ...STATEMENTS, ...EXPRESSIONS];
