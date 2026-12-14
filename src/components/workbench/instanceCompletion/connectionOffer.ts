// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup in a value of a Verilog instance: the signals a port can be connected to, or the
 * constants a parameter can be set to, and what to know about the value
 * (docs/impl_verilog_instance_completion.md § 6, § 7). Pure.
 */

import { endOfEdit, type CodePlace, type CompletionOffer, type TextReplacement } from '../codeCompletion/completionOffer';
import { isIn } from '../codeCompletion/valueForm';
import { valueOffer, type Connection } from '../codeCompletion/valueOffer';
import { hasComment, isInBlockComment, sourceText, type SourceText } from '../testbenchTemplate/sourceText';
import type { DesignInterface, DesignPort } from '../testbenchTemplate/types';
import { bitsOf, constantsIn, isVector, parameterValues, portBits, widthOf } from './bitWidth';
import { emptyParameterNote, emptyPortNote, nothingFitsNote, typedNameNote, undeclaredNote } from './connectionNotes';
import { connectionsFor, declarationOf, type NameWithBits, type PortToConnect } from './connections';
import { drivenByOthers, type DrivenBits } from './drivenHere';
import { caretAfterConnecting, neighbourConnection } from './instanceValues';
import type { KnownConstants } from './knownConstants';
import { isPartlyRead, moduleInstanceAt, type ConnectionValue, type ListKind, type ModuleInstance } from './moduleInstance';
import { enclosingModule, isInModule } from './moduleLevel';
import { namesAt } from './moduleNames';
import { theModuleNamed } from './projectModules';

/** The value the caret is in, as far as it is typed. */
interface ValuePlace extends CodePlace {
  readonly read: SourceText;
  readonly instance: ModuleInstance;
  readonly kind: ListKind;
  /** The port or parameter the value is for. */
  readonly name: string;
  readonly value: ConnectionValue;
  /** The start of a name, or nothing. */
  readonly typed: string;
}

/** What can be written as the value, and what to know about it. */
interface Choices {
  readonly about: string;
  readonly connections: readonly Connection[];
  readonly note: string | undefined;
}

/** Not a comment, an expression, a number, or a name with a space after it. */
const START_OF_NAME = /^(?:[A-Za-z_]\w*)?$/;

export function moduleConnectionOffer(place: CodePlace): CompletionOffer | undefined {
  const at = valuePlace(place);
  const design = at && theModuleNamed(at.instance.module.text, place);
  if (at === undefined || design === undefined) return undefined;
  const choices = at.kind === 'port' ? portChoices(at, design) : parameterChoices(at, design);
  return choices && offerOf(at, choices);
}

function valuePlace(place: CodePlace): ValuePlace | undefined {
  const read = sourceText('verilog', place.text);
  const instance = isInBlockComment(read, place.caret) ? undefined : moduleInstanceAt(read, place.caret);
  if (instance === undefined || isInModule(read.code, instance.module.from, instance.module.text)) return undefined;
  const lists = [instance.parameters, instance.ports].flatMap((list) => list ?? []);
  const connections = lists.flatMap(({ kind, connections: written }) => written.map((connection) => ({ kind, ...connection })));
  const selection = { from: place.caret, to: place.caret };
  const found = connections.find(({ value }) => isIn(place.text, value, selection));
  const typed = found && typedIn(read, found.value, place.caret);
  return found === undefined || typed === undefined ? undefined : { ...place, read, instance, ...found, typed };
}

/** What is typed of a name in front of the caret; `undefined` when the value is something else, or goes on after it. */
function typedIn(read: SourceText, { region, isEmpty, written }: ConnectionValue, caret: number): string | undefined {
  const typed = read.source.slice(region.from, caret).trimStart();
  const isAllOfIt = isEmpty || written.to <= caret;
  return isAllOfIt && START_OF_NAME.test(typed) ? typed : undefined;
}

function portChoices(at: ValuePlace, design: DesignInterface): Choices | undefined {
  const declared = design.ports.find(({ name }) => name === at.name);
  if (declared === undefined) return undefined;
  const declaredNames = namesBefore(at);
  const constants = constantsIn(moduleAround(at), declaredNames);
  const port = portToConnect(declared, areParametersUnsure(at, design) ? NOTHING_KNOWN : parameterValues(design, at.instance.parameters, constants));
  const names: NameWithBits[] = declaredNames.map((name) => ({ ...name, bits: bitsOf(name, constants) }));
  const driven = drivenByOthers({ read: at.read, from: at.instance.ports?.start ?? at.instance.end, design, constants: constants.values }, declared);
  const all = connectionsFor(port, names, driven);
  const connections = startingWith(at.typed, all);
  if (connections === undefined) return undefined;
  const typed: TypedPort = { port, names, connections, driven };
  const note = at.typed !== '' ? typedNote(at.typed, typed) : all.length > 0 ? emptyPortNote(port) : nothingFits(at, typed);
  return { about: aboutPort(declared, port), connections, note };
}

const NOTHING_KNOWN: KnownConstants = { values: new Map(), sized: new Set() };

/** Some of them are not read, not the module's, or set elsewhere: `defparam u1.WIDTH = 4;`, of older Verilog. */
function areParametersUnsure(at: ValuePlace, design: DesignInterface): boolean {
  const { name, parameters } = at.instance;
  const known = new Set(design.parameters.map((parameter) => parameter.name));
  const isMisspelled = parameters?.connections.some((connection) => !known.has(connection.name)) ?? false;
  if (isMisspelled || isPartlyRead(parameters)) return true;
  return name !== undefined && new RegExp(String.raw`\bdefparam\s[^;]*\b${name.text}\s*\.`).test(moduleAround(at));
}

interface TypedPort {
  readonly port: PortToConnect;
  readonly names: readonly NameWithBits[];
  /** Those that go on from what is typed. */
  readonly connections: readonly Connection[];
  /** By the other outputs of the instance. */
  readonly driven: readonly DrivenBits[];
}

/** A signal called as the port is there already, and does not fit: what is wrong with it, not another one of its name. */
function nothingFits(at: ValuePlace, { port, names, driven }: TypedPort): string {
  const namesake = names.find(({ name }) => name === port.name);
  const reason = namesake && typedNameNote(port, namesake, driven);
  return reason ?? nothingFitsNote(port, freeSignalName(moduleAround(at), port.name));
}

/** The port's name, or one made of it that is not used in the module. */
function freeSignalName(module: string, port: string): string {
  const used = new Set(module.match(/(?<!\.\s*)\b[A-Za-z_]\w*/g));
  const base = `${port}_wire`;
  let name = used.has(port) ? base : port;
  for (let number = 2; used.has(name); number++) name = `${base}${number}`;
  return name;
}

/** With the bits of `SW` to choose from, the note says why `SW` itself is none of them. */
function typedNote(typed: string, { port, names, connections, driven }: TypedPort): string | undefined {
  const name = names.find((declared) => declared.name === typed);
  if (name !== undefined) return typedNameNote(port, name, driven);
  return connections.length === 0 ? undeclaredNote(typed, names) : undefined;
}

function portToConnect(declared: DesignPort, parameters: KnownConstants): PortToConnect {
  const bits = portBits(declared, parameters);
  return { name: declared.name, mode: declared.mode, isVector: isVector(declared), width: bits && widthOf(bits) };
}

const DIRECTION_OF: Readonly<Record<DesignPort['mode'], string>> = { in: 'input', out: 'output', inout: 'inout' };
const PLAIN_RANGE = /\[\d+:\d+\]/;

/** `` `input [WIDTH-1:0] a`, 4 bits ``: the number of bits where the range does not say it. */
function aboutPort({ name, mode, type }: DesignPort, { width, isVector: hasRange }: PortToConnect): string {
  const declaration = [DIRECTION_OF[mode], type, name].filter((word) => word !== '').join(' ');
  const isWidthToTell = hasRange && width !== undefined && !PLAIN_RANGE.test(type.replace(/\s/g, ''));
  return `\`${declaration}\`${isWidthToTell ? `, ${width} ${width === 1 ? 'bit' : 'bits'}` : ''}`;
}

/** A parameter is set when the simulation is built: to a constant, never to a signal. */
function parameterChoices(at: ValuePlace, design: DesignInterface): Choices | undefined {
  const parameter = design.parameters.find(({ name }) => name === at.name);
  if (parameter === undefined) return undefined;
  const constants = namesBefore(at).filter(({ storage, isConnectable }) => storage === 'constant' && isConnectable);
  const connections = startingWith(at.typed, constants.map((name) => ({ text: name.name, detail: declarationOf(name) })));
  if (connections === undefined) return undefined;
  const about = `\`${['parameter', parameter.type, parameter.name].filter((word) => word !== '').join(' ')}\``;
  return { about, connections, note: at.typed === '' ? emptyParameterNote(parameter.name, parameter.value) : undefined };
}

/** Names declared in front of the instance: Icarus refuses one that comes later. */
function namesBefore({ read, instance }: ValuePlace) {
  return namesAt(read.code, instance.module.from);
}

function moduleAround({ read, instance }: ValuePlace): string {
  const module = enclosingModule(read.code, instance.module.from);
  return read.code.slice(module?.from, module?.to);
}

/**
 * Those that go on from what is typed, capitals or not: choosing one writes it as declared.
 * `undefined` when one of them is typed in full already.
 */
function startingWith(typed: string, connections: readonly Connection[]): readonly Connection[] | undefined {
  if (connections.some(({ text }) => text === typed)) return undefined;
  return connections.filter(({ text }) => text.toLowerCase().startsWith(typed.toLowerCase()));
}

function offerOf(at: ValuePlace, { about, connections, note }: Choices): CompletionOffer | undefined {
  if (connections.length === 0 && note === undefined) return undefined;
  const selection = { from: at.caret, to: at.caret };
  return valueOffer({
    place: at.value.region.from,
    name: at.name,
    about,
    connections,
    ...(note !== undefined && { note }),
    editFor: (text) => valueEdit(at, text),
    hasNext: neighbourConnection(at.text, selection, 'next') !== undefined,
    caretAfter: (text, edit) => caretAfterConnecting(text, endOfEdit(edit)),
  });
}

/** The white space in an empty value goes; a comment in it stays. A `)` and a comma that are missing are written too. */
function valueEdit({ read, value, caret }: ValuePlace, text: string): TextReplacement {
  const { region, written, isEmpty, lacksBracket, lacksComma } = value;
  const isOnlySpace = isEmpty && !lacksBracket && !hasComment(read, region);
  const end = isOnlySpace ? region.to : Math.max(caret, written.from);
  if (lacksBracket) return { start: written.from, end, text: `${text})${lacksComma ? ',' : ''}` };
  if (!lacksComma) return { start: written.from, end, text };
  return { start: written.from, end: region.to + 1, text: `${text}${read.source.slice(end, region.to)}),` };
}
