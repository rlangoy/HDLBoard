// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { componentOffer } from '../componentCompletion/componentOffer';
import { connectionOffer } from '../portMapCompletion/connectionOffer';
import { entityNameOffer } from '../portMapCompletion/entityNameOffer';
import { portMapOffer } from '../portMapCompletion/portMapOffer';
import type { CodePlace, CompletionOffer, OfferAt } from './completionOffer';

/** Everything the editor completes. No two have something to say at the same place. */
const OFFERS: readonly OfferAt[] = [componentOffer, entityNameOffer, portMapOffer, connectionOffer];

/** What the editor offers to write where the student is typing. Pure. */
export function offerAt(place: CodePlace): CompletionOffer | undefined {
  for (const offer of OFFERS) {
    const offered = offer(place);
    if (offered !== undefined) return offered;
  }
  return undefined;
}
