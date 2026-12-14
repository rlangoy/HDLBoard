// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { CodePlace, CompletionOffer } from './completionOffer';

/** The text and the caret after option `index` of `offer` is accepted, as the editor does it. */
export function applyOffer({ text }: CodePlace, offer: CompletionOffer | undefined, index = 0): { readonly text: string; readonly caret: number } {
  const edit = offer?.options[index]?.edit;
  if (offer === undefined || edit === undefined) throw new Error('nothing is offered there');
  const written = `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`;
  return { text: written, caret: offer.caretAfter(written, edit) };
}
