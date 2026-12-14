// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup after `half_adder`, `half_adder u1` and `half_adder u1 (`: writes the ports of the
 * module with every value empty, and its parameters too when the student chooses so
 * (docs/impl_verilog_instance_completion.md § 4). Pure.
 */

import type { CodePlace, CompletionOffer, CompletionOption, TextReplacement } from '../codeCompletion/completionOffer';
import { lineStartOf } from '../linePlace';
import { isInBlockComment, sourceText, type SourceText } from '../testbenchTemplate/sourceText';
import type { DesignInterface } from '../testbenchTemplate/types';
import { indentOf } from '../textLines';
import { isVerilogReservedWord } from '../verilogWords';
import { connectionListText } from './instanceText';
import { caretAfterConnecting } from './instanceValues';
import { ANOTHER_INSTANCE, moduleInstanceAt, type ConnectionList, type ListKind, type ModuleInstance } from './moduleInstance';
import { enclosingModule, isInModule } from './moduleLevel';
import { modulesNamed, type ProjectModule } from './projectModules';

/** An instance the caret is in, with a list to write there. */
interface InstancePlace extends CodePlace {
  readonly read: SourceText;
  readonly instance: ModuleInstance;
  /** The list the caret is in or just in front of. */
  readonly kind: ListKind;
}

export function instanceOffer(place: CodePlace): CompletionOffer | undefined {
  const at = instancePlace(place);
  const options = at === undefined ? [] : modulesToUse(at).flatMap((module) => optionsFor(at, module));
  if (at === undefined || options.length === 0) return undefined;
  return {
    name: 'instance',
    anchor: at.instance.module.from >= lineStartOf(place.text, place.caret) ? at.instance.module.from : place.caret,
    listLabel: 'Instance to write',
    announcement: `${options.map(({ label }) => label).join(', ')}. Enter writes it, Escape closes.`,
    options,
    acceptsOnTab: true,
    caretAfter: (text, edit) => caretAfterConnecting(text, edit.start),
  };
}

/** Not one without ports, such as a testbench, nor the module the instance would be in. */
function modulesToUse(at: InstancePlace): ProjectModule[] {
  const { text: name, from } = at.instance.module;
  return isInModule(at.read.code, from, name) ? [] : modulesNamed(name, at).filter(({ design }) => design.ports.length > 0);
}

function instancePlace(place: CodePlace): InstancePlace | undefined {
  const read = sourceText('verilog', place.text);
  const instance = isInBlockComment(read, place.caret) ? undefined : moduleInstanceAt(read, place.caret);
  if (instance === undefined) return undefined;
  const at = { ...place, read, instance, kind: listKindAt(instance, place.caret) };
  return isWellBegun(at) && isListToCome(at) ? at : undefined;
}

/** In or just after `#(`, the parameters; else the ports. */
function listKindAt({ parameters }: ModuleInstance, caret: number): ListKind {
  const isInParameters = parameters !== undefined && caret > parameters.start && caret <= (parameters.close ?? parameters.end);
  return isInParameters ? 'parameter' : 'port';
}

/** Ports after a `#( … ` that lacks its `)`, or in front of connections outside the brackets, would make the mistake larger. */
function isWellBegun({ read, instance, kind }: InstancePlace): boolean {
  const { parameters, ports, end } = instance;
  const rest = read.code.slice(end);
  const isAnotherNext = ports?.close !== undefined && ANOTHER_INSTANCE.test(rest);
  if (!isAnotherNext && !isEndedBy(rest)) return false;
  return kind === 'parameter' || parameters === undefined || parameters.close !== undefined;
}

/** Nothing is connected yet where the caret is, and nothing but its end follows on the line. */
function isListToCome({ read, instance, kind, caret }: InstancePlace): boolean {
  const list = kind === 'parameter' ? instance.parameters : instance.ports;
  const isAtEnd = (end: number) => caret >= end && REST_OF_STATEMENT.test(read.code.slice(caret));
  if (list === undefined) return isAtEnd(instance.end);
  if (list.connections.length + list.byPosition.length > 0) return false;
  return list.close === undefined ? isAtEnd(list.end) : caret > list.start;
}

const REST_OF_STATEMENT = /^[ \t]*;?[ \t]*(?:\n|$)/;
/** `full_adder u2`, `counter #(` or `` `ifdef ``; a connection, by name or by position, is not. */
const STATEMENT = /^(?:\w+(?:\s*#|\s+\w)|`(?:ifdef|ifndef|elsif|else|endif|include|define|timescale|default_nettype)\b)/;
const ON_THE_LINE = /^[ \t]*[^\s;]/;

/**
 * What follows the instance is another statement or nothing: no connections, which a missing
 * `(` or a `;` too early leaves outside it.
 */
function isEndedBy(rest: string): boolean {
  if (ON_THE_LINE.test(rest)) return false;
  const next = rest.replace(/^\s*;?\s*/, '');
  const word = /^\w+/.exec(next)?.[0] ?? '';
  return next === '' || next.startsWith(';') || isVerilogReservedWord(word) || STATEMENT.test(next);
}

/** The ports alone come first: an instance seldom needs other parameters than the module's own. */
function optionsFor(at: InstancePlace, { design, fileName }: ProjectModule): CompletionOption[] {
  const options = listChoices(at, design).map((kinds) => ({
    key: `${fileName}/${kinds.join()}`,
    label: `${labelOf(kinds)} of ${design.name}`,
    detail: fileName,
    edit: instanceEdit(at, design, kinds),
  }));
  return options.filter(({ edit }) => isAllRead(at.read, edit));
}

/** A comment, a string, or a line for the compiler such as `` `ifdef ``, would be lost. */
function isAllRead({ code, source }: SourceText, { start, end }: TextReplacement): boolean {
  return code.slice(start, end) === source.slice(start, end);
}

const NAMES_OF: Readonly<Record<ListKind, (design: DesignInterface) => string[]>> = {
  parameter: ({ parameters }) => parameters.map(({ name }) => name),
  port: ({ ports }) => ports.map(({ name }) => name),
};

/** The lists each option writes: those the module has, and the instance has not begun. */
function listChoices({ instance, kind }: InstancePlace, design: DesignInterface): ListKind[][] {
  const isToCome = (list: ListKind, begun: ConnectionList | undefined) => NAMES_OF[list](design).length > 0 && (kind === list || begun === undefined);
  const parameters: ListKind[] = isToCome('parameter', instance.parameters) ? ['parameter'] : [];
  const ports: ListKind[] = isToCome('port', instance.ports) ? ['port'] : [];
  const both = [...parameters, ...ports];
  const choices = kind === 'parameter' ? [both] : [ports, both];
  return choices.filter((kinds, index) => kinds.includes(kind) && kinds.length !== choices[index - 1]?.length);
}

function labelOf(kinds: readonly ListKind[]): string {
  const words = kinds.map((kind) => `${kind}s`).join(' and ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Writes `kinds` in their places; what the student has written stays. */
function instanceEdit(at: InstancePlace, design: DesignInterface, kinds: readonly ListKind[]): TextReplacement {
  const { module, parameters, name, ports } = at.instance;
  const indent = indentOf(at.text.slice(lineStartOf(at.text, module.from)));
  const textOf = (kind: ListKind) => connectionListText(NAMES_OF[kind](design), indent);
  if (!kinds.includes('parameter')) return portsEdit(at, textOf('port'));
  const parameterText = ` #${textOf('parameter')}`;
  if (!kinds.includes('port')) {
    const label = name === undefined && ports !== undefined ? ` ${freeName(at)}` : '';
    return { start: module.to, end: parameters?.end ?? module.to, text: `${parameterText}${label}` };
  }
  const { end, text } = portsEdit(at, textOf('port'));
  return { start: module.to, end, text: `${parameterText}${name === undefined ? '' : ` ${name.text}`}${text}` };
}

/** From after the name, which is written too when there is none yet. */
function portsEdit(at: InstancePlace, list: string): TextReplacement {
  const { module, parameters, name, end: written } = at.instance;
  const end = Math.max(written, at.caret);
  const label = name === undefined ? ` ${freeName(at)}` : '';
  const semicolon = isEndedAfter(at.read.code, end) ? '' : ';';
  return { start: name?.to ?? parameters?.end ?? module.to, end, text: `${label} ${list}${semicolon}` };
}

/** Its `;` is there already, or another instance of the module follows. */
function isEndedAfter(code: string, offset: number): boolean {
  return /^\s*[;,]/.test(code.slice(offset));
}

/** `u1`, or the next number no name of the module has. */
function freeName({ read, instance }: InstancePlace): string {
  const module = enclosingModule(read.code, instance.module.from);
  const words = new Set(read.code.slice(module?.from, module?.to).match(/\w+/g));
  let number = 1;
  while (words.has(`u${number}`)) number++;
  return `u${number}`;
}
