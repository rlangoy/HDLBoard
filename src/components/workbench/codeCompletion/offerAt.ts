// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { componentOffer } from '../componentCompletion/componentOffer';
import type { Language } from '../fileKinds';
import { moduleConnectionOffer } from '../instanceCompletion/connectionOffer';
import { instanceOffer } from '../instanceCompletion/instanceOffer';
import { connectionOffer } from '../portMapCompletion/connectionOffer';
import { entityNameOffer } from '../portMapCompletion/entityNameOffer';
import { portMapOffer } from '../portMapCompletion/portMapOffer';
import type { CodePlace, CompletionOffer, OfferAt } from './completionOffer';

/** Everything the editor completes. No two of a language have something to say at the same place. */
const OFFERS: Readonly<Record<Language, readonly OfferAt[]>> = {
  vhdl: [componentOffer, entityNameOffer, portMapOffer, connectionOffer],
  verilog: [instanceOffer, moduleConnectionOffer],
};

/** What the editor offers to write where the student is typing. Pure. */
export function offerAt(language: Language, place: CodePlace): CompletionOffer | undefined {
  for (const offer of OFFERS[language]) {
    const offered = offer(place);
    if (offered !== undefined) return offered;
  }
  return undefined;
}
