// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { expect, test, vi } from 'vitest';

test('reveal ids keep counting up when the module is loaded again, as a hot update does', async () => {
  const first = await import('./useRevealLine');
  const before = [first.nextRevealId(), first.nextRevealId()];
  vi.resetModules();
  const reloaded = await import('./useRevealLine');
  expect(reloaded).not.toBe(first);
  const after = reloaded.nextRevealId();
  expect(before[1]).toBe(before[0] + 1);
  expect(after).toBeGreaterThan(before[1]);
});
