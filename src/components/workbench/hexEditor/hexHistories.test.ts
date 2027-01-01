// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { expect, test } from 'vitest';
import { NO_HISTORY, recorded } from './byteEdits';
import { HexHistories } from './hexHistories';

const history = recorded(NO_HISTORY, { bytes: Uint8Array.of(0), cursor: 0 });

function keptFor(fileId: string): HexHistories {
  const histories = new HexHistories();
  histories.keep(fileId, { text: 'AA\n', history });
  return histories;
}

test('a file keeps its undo steps while its text is as they left it', () => expect(keptFor('a').of('a', 'AA\n')).toBe(history));
test('a file replaced from outside has none', () => expect(keptFor('a').of('a', 'BB\n')).toBe(NO_HISTORY));
test('a file that is gone is forgotten', () => {
  const histories = keptFor('a');
  histories.keepOnly([{ id: 'b', content: 'AA\n' }]);
  expect(histories.of('a', 'AA\n')).toBe(NO_HISTORY);
});
test('a file that is as its undo steps left it is kept', () => {
  const histories = keptFor('a');
  histories.keepOnly([{ id: 'a', content: 'AA\n' }]);
  expect(histories.of('a', 'AA\n')).toBe(history);
});
test('a file replaced from outside has no steps when its old text comes back either', () => {
  const histories = keptFor('a');
  histories.keepOnly([{ id: 'a', content: 'BB\n' }]);
  expect(histories.of('a', 'AA\n')).toBe(NO_HISTORY);
});
test('forgotten undo steps do not come back with their text', () => {
  const histories = keptFor('a');
  histories.forgetAll();
  expect(histories.of('a', 'AA\n')).toBe(NO_HISTORY);
});
