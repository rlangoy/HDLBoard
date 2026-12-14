// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** More parts of one vector would make the list too long to choose from. */
const MOST_PARTS = 64;

/** The lowest index of each part of `length` that is all in a vector of `total` from `lowest`. Pure. */
export function partStarts(lowest: number, total: number, length: number): number[] {
  const count = Math.min(Math.floor(total / length), MOST_PARTS);
  return Array.from({ length: count }, (_, part) => lowest + part * length);
}
