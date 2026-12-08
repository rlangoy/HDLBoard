// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The ids HDLBoard gives the files it adds: `file-1`, `file-2` … Pure. */

const FILE_ID = /^file-(\d+)$/;

/**
 * The number the next `file-N` may use: `seq`, or more when a file already has
 * that number or a higher one. Two files with one id open as one (the second
 * cannot be opened) and are deleted together.
 */
export function freeFileSeq(ids: Iterable<string>, seq: number): number {
  let free = seq;
  for (const id of ids) {
    const n = FILE_ID.exec(id);
    if (n) free = Math.max(free, Number(n[1]) + 1);
  }
  return free;
}

/** Hands out `file-N` ids, each once. */
export interface FileIds {
  next(): string;
  /** Never hands out these ids (a stored workspace's) again. */
  reserve(ids: Iterable<string>): void;
}

/**
 * A new id source. Workbench keeps one in a ref, not in module state: a Vite
 * hot update runs the module again, and a module counter started over at
 * `file-1` while the files stayed (the `+` button's file then opened another).
 * A ref survives it, and callbacks still running from before it share it.
 */
export function createFileIds(): FileIds {
  let seq = 1;
  return {
    next: () => `file-${seq++}`,
    reserve: (ids) => {
      seq = freeFileSeq(ids, seq);
    },
  };
}
