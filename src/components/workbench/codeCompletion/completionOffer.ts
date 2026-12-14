// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the code editor's popup shows at the caret, whatever it completes: a component
 * declaration, a port map, or what a port is connected to (docs/impl_portmap_completion.md
 * § 1). The popup knows nothing of VHDL; the offers know nothing of the popup.
 */

import type { VhdlFile } from '../files';

/** Where the student is typing. */
export interface CodePlace {
  /** The edited file as it is now. */
  readonly text: string;
  readonly caret: number;
  readonly fileId: string;
  /** Every file of the project. */
  readonly files: readonly VhdlFile[];
}

/** The text from `start` to `end` becomes `text`. */
export interface TextReplacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface CompletionOption {
  /** Names the option among those offered, so it stays chosen while the list changes. */
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly edit: TextReplacement;
}

export interface CompletionOffer {
  /** Esc closes this offer until the text changes; an offer by another name still opens. */
  readonly name: string;
  /** The character the popup is placed under. */
  readonly anchor: number;
  /** A heading above the options. */
  readonly title?: string;
  /** Beside the title: what the keys do here, where that is not plain. */
  readonly keys?: string;
  /** The list's accessible name. */
  readonly listLabel: string;
  /** What a screen reader hears when the popup opens or changes. */
  readonly announcement: string;
  readonly options: readonly CompletionOption[];
  /** Shown when there is nothing to choose. */
  readonly note?: string;
  /** Tab accepts the chosen option, as Enter does. */
  readonly acceptsOnTab: boolean;
  /** Where the caret goes in the text with the option written. */
  readonly caretAfter: (text: string, edit: TextReplacement) => number;
}

/** The end of the text an option wrote, once it is written. */
export function endOfEdit({ start, text }: TextReplacement): number {
  return start + text.length;
}

/** What one completion offers at a place; `undefined` when it has nothing to say there. */
export type OfferAt = (place: CodePlace) => CompletionOffer | undefined;
