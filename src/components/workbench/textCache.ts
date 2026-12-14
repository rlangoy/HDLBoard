// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** Enough for every file of a student project and a few edits of the one being typed. */
const CACHED_TEXTS = 64;

/**
 * `read`, remembering its answer for each text: a completion asks on every caret move and
 * scroll, and a file whose text did not change is not read again. `read` must be pure, so
 * the cache changes how fast an answer comes, never the answer.
 */
export function cachedByText<Answer>(read: (text: string) => Answer): (text: string) => Answer {
  const answers = new Map<string, Answer>();
  return (text) => {
    const known = answers.get(text);
    if (known !== undefined) return known;
    if (answers.size >= CACHED_TEXTS) answers.clear();
    const answer = read(text);
    answers.set(text, answer);
    return answer;
  };
}
