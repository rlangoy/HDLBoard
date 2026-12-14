// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The popup in a value of an instance: what it can be connected to, in either language. Pure. */

import type { CompletionOffer, TextReplacement } from './completionOffer';

/** One thing a port, generic or parameter can be connected to. */
export interface Connection {
  /** What is written as the value. */
  readonly text: string;
  /** A few words on what it is. */
  readonly detail: string;
}

export interface ValueToChoose {
  /** Where the room for the value starts: the same while the student types in it, a space too. */
  readonly place: number;
  /** The port, generic or parameter. */
  readonly name: string;
  /** Its declaration, for the heading: `A : in bit`. */
  readonly about: string;
  readonly connections: readonly Connection[];
  /** What to know about this value. */
  readonly note?: string;
  /** What choosing `text` writes, and where. */
  readonly editFor: (text: string) => TextReplacement;
  /** Tab goes on from here. */
  readonly hasNext: boolean;
  readonly caretAfter: CompletionOffer['caretAfter'];
}

export function valueOffer(value: ValueToChoose): CompletionOffer {
  const { place, name, about, connections, note } = value;
  return {
    name: `value of ${place}`,
    anchor: value.editFor('').start,
    title: about,
    keys: keysFor(value),
    listLabel: `What ${name} can be connected to`,
    announcement: announcementOf(value),
    options: connections.map(({ text, detail }) => ({ key: text, label: text, detail, edit: value.editFor(text) })),
    ...(note !== undefined && { note }),
    acceptsOnTab: false,
    caretAfter: value.caretAfter,
  };
}

function keysFor({ connections, hasNext }: ValueToChoose): string {
  return [...(connections.length > 0 ? ['Enter: connect'] : []), ...(hasNext ? ['Tab: next'] : [])].join(', ');
}

function announcementOf({ about, connections, note }: ValueToChoose): string {
  const count = connections.length;
  const choices = count === 1 ? '1 choice' : `${count} choices`;
  const keys = count === 0 ? [] : [`${choices}. Up and Down choose, Enter connects, Escape closes.`];
  return [`${about.replace(/`/g, '')}.`, ...(note === undefined ? [] : [note]), ...keys].join(' ');
}
