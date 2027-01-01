// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { recorded } from '../hexEditor/byteEdits';
import type { HexHistories } from '../hexEditor/hexHistories';
import { formatHex } from '../hexEditor/hexText';

/** The memory's undo steps among `HexHistories`, which each project has its own of. */
export const MEMORY_HISTORY = 'spi-memory';

/** Makes filling the memory one undo step of its card, which may not be on the page. */
export function recordFill(histories: HexHistories, before: Uint8Array, after: Uint8Array): void {
  const history = histories.of(MEMORY_HISTORY, formatHex(before));
  histories.keep(MEMORY_HISTORY, { text: formatHex(after), history: recorded(history, { bytes: before, cursor: 0 }) });
}
