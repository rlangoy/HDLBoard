// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { listPlacement } from './listPlacement';

const WINDOW = { width: 1400, height: 900 };

describe('listPlacement', () => {
  test('goes under the line where there is room', () => {
    expect(listPlacement({ left: 470, top: 236, bottom: 256 }, WINDOW)).toEqual({ left: 470, top: 256, maxWidth: 420, maxHeight: 240 });
  });

  test('goes above the line near the bottom of the window', () => {
    expect(listPlacement({ left: 470, top: 780, bottom: 800 }, WINDOW)).toEqual({ left: 470, bottom: 120, maxWidth: 420, maxHeight: 240 });
  });

  test('moves left where it would run out at the right', () => {
    expect(listPlacement({ left: 1300, top: 236, bottom: 256 }, WINDOW).left).toBe(972);
  });

  test('stays under the line in a short window with more room below', () => {
    expect(listPlacement({ left: 40, top: 100, bottom: 120 }, { width: 800, height: 300 })).toMatchObject({ top: 120, maxHeight: 172 });
  });

  test('shrinks to the room above in a short window', () => {
    expect(listPlacement({ left: 40, top: 200, bottom: 220 }, { width: 800, height: 300 })).toMatchObject({ bottom: 100, maxHeight: 192 });
  });

  test('is no wider than a narrow window', () => {
    expect(listPlacement({ left: 40, top: 100, bottom: 120 }, { width: 300, height: 900 })).toMatchObject({ left: 8, maxWidth: 284 });
  });

  test('keeps clear of the left edge', () => {
    expect(listPlacement({ left: 2, top: 236, bottom: 256 }, WINDOW).left).toBe(8);
  });
});
