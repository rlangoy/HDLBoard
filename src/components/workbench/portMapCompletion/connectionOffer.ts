// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup in a value of a port map or generic map: the signals, ports and constants that
 * can be connected there (docs/impl_portmap_completion.md § 6). Pure.
 */

import { endOfEdit, type CodePlace, type CompletionOffer } from '../codeCompletion/completionOffer';
import { agreedUnit } from './instantiatedUnit';
import { connectionsFor, type Connection } from './connections';
import { connectionSources } from './connectionScope';
import { formalOf, type Formal } from './formal';
import { genericNumbers, withNumbers } from './genericNumbers';
import type { Association, AssociationValue } from './instanceAt';
import { mapPlace, type MapPlace } from './mapPlace';
import { caretAfterWriting, isIn, neighbourValue } from './mapValues';

/** The value the caret is in, as far as it is typed. */
interface TypedValue {
  readonly formalName: string;
  readonly value: AssociationValue;
  /** The start of a name, or nothing. */
  readonly typed: string;
}

/** Not a comment, an expression, or a name with a space after it. */
const START_OF_NAME = /^\w*$/;

export function connectionOffer(place: CodePlace): CompletionOffer | undefined {
  const at = mapPlace(place);
  const typedValue = at && typedValueAt(at);
  if (at === undefined || typedValue === undefined) return undefined;
  const formal = formalAt(at, typedValue.formalName);
  if (formal === undefined) return undefined;
  const connections = startingWith(typedValue.typed, connectionsFor(formal, connectionSources(place)));
  const isNothingToSay = connections === undefined || (connections.length === 0 && typedValue.typed !== '');
  return isNothingToSay ? undefined : offerOf(formal, connections, { place, value: typedValue.value });
}

/** The caret is in an empty value, or just after the start of a name that is all of it. */
function typedValueAt({ text, caret, map }: MapPlace): TypedValue | undefined {
  const isAtCaret = ({ value }: Association) => value !== undefined && isIn(text, value, { from: caret, to: caret });
  const { value, formal } = map.list?.associations.find(isAtCaret) ?? {};
  if (value === undefined || formal === undefined) return undefined;
  const typed = text.slice(value.region.from, caret).trimStart();
  const isAllOfIt = value.isEmpty || value.written.to <= caret;
  return isAllOfIt && START_OF_NAME.test(typed) ? { formalName: formal, value, typed } : undefined;
}

/** The port or generic as declared, but as long as this instance's generics make it. */
function formalAt(at: MapPlace, name: string): Formal | undefined {
  const unit = agreedUnit(at.instance.unit, at);
  if (unit === undefined) return undefined;
  const wanted = { kind: at.map.kind, name };
  const declared = formalOf(unit.entity, unit.source, wanted);
  const inInstance = formalOf(withNumbers(unit.entity, genericNumbers(unit.entity, at.instance)), unit.source, wanted);
  return declared && inInstance && { ...inInstance, type: { ...inInstance.type, text: declared.type.text } };
}

/** Those that go on from what is typed; `undefined` when one of them is typed in full already. */
function startingWith(typed: string, connections: readonly Connection[]): readonly Connection[] | undefined {
  const start = typed.toLowerCase();
  const isWritten = connections.some(({ text }) => text.toLowerCase() === start);
  return isWritten ? undefined : connections.filter(({ text }) => text.toLowerCase().startsWith(start));
}

interface ValuePlace {
  readonly place: CodePlace;
  readonly value: AssociationValue;
}

function offerOf(formal: Formal, connections: readonly Connection[], { place, value }: ValuePlace): CompletionOffer {
  const start = value.written.from;
  const end = Math.max(place.caret, start);
  const space = place.text[start - 1] === '>' ? ' ' : '';
  const comma = value.lacksComma ? ',' : '';
  const about = `${formal.name} : ${formal.kind === 'generic' ? '' : `${formal.kind} `}${formal.type.text}`;
  const toDeclare = formal.kind === 'generic' ? 'constant' : 'signal';
  const note = `Nothing here fits ${formal.name}. Type a value, or declare a ${toDeclare} of type \`${formal.type.text}\` first.`;
  return {
    name: `value of ${value.region.from}`,
    anchor: start,
    title: `\`${about}\``,
    keys: keysAt(place, connections.length),
    listLabel: `What ${formal.name} can be connected to`,
    announcement: connections.length === 0 ? `${about}. ${note}` : announcementOf(about, connections.length),
    options: connections.map(({ text, detail }) => ({ key: text, label: text, detail, edit: { start, end, text: `${space}${text}${comma}` } })),
    ...(connections.length === 0 && { note }),
    acceptsOnTab: false,
    caretAfter: (text, edit) => caretAfterWriting(text, endOfEdit(edit)),
  };
}

/** Tab goes nowhere from the last value of a map without its `)`. */
function keysAt({ text, caret }: CodePlace, count: number): string {
  const hasNext = neighbourValue(text, { from: caret, to: caret }, 'next') !== undefined;
  return [...(count > 0 ? ['Enter: connect'] : []), ...(hasNext ? ['Tab: next'] : [])].join(', ');
}

function announcementOf(about: string, count: number): string {
  const choices = count === 1 ? '1 choice' : `${count} choices`;
  return `${about}. ${choices}. Up and Down choose, Enter connects, Escape closes.`;
}
