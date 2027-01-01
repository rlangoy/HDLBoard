// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { expect, test } from 'vitest';
import { undone } from '../hexEditor/byteEdits';
import { HexHistories } from '../hexEditor/hexHistories';
import { formatHex } from '../hexEditor/hexText';
import { MEMORY_HISTORY, recordFill } from './memoryHistory';

const BEFORE = Uint8Array.of(1, 2);
const AFTER = Uint8Array.of(3, 4);

test('filling is one undo step of the card', () => {
  const histories = new HexHistories();
  recordFill(histories, BEFORE, AFTER);
  const history = histories.of(MEMORY_HISTORY, formatHex(AFTER));
  expect(undone(history, { bytes: AFTER, cursor: 0 })?.restored.bytes).toEqual(BEFORE);
});
