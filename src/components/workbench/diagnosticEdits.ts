// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Markers that follow the student's edits: a marked line keeps its marker until the
 * line itself is edited, and lines added or removed above it move it
 * (docs/editor_diagnostics_implementation_plan.md, D4). An edit is read as the lines
 * between the unchanged start and the unchanged end of the text. Pure.
 *
 * Where equal lines meet the edit, the text cannot tell which of them changed
 * (`b` deleted from `a b b c`): every line that may have changed counts as edited,
 * as a marker left on the wrong line is worse than none.
 */

/**
 * One edit, as lines: the old text's lines `first` to `last` (1-based; none when
 * `last` is before `first`) were replaced, and the lines after them moved by `shift`.
 */
export interface LineEdit {
  readonly first: number;
  readonly last: number;
  readonly shift: number;
}

/** How many lines the two texts have the same, counted from the start, at most `limit`. */
function sameLines(oldLines: readonly string[], newLines: readonly string[], limit: number): number {
  let same = 0;
  while (same < limit && oldLines[same] === newLines[same]) same++;
  return same;
}

/** The lines the edit from `before` to `after` may have replaced. */
export function lineEdit(before: string, after: string): LineEdit {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const shorter = Math.min(oldLines.length, newLines.length);
  const sameAtStart = sameLines(oldLines, newLines, shorter);
  const sameAtEnd = sameLines([...oldLines].reverse(), [...newLines].reverse(), shorter);
  // Each without the lines the other may claim: equal lines at the edit count as edited.
  const unchangedAtStart = Math.min(sameAtStart, shorter - sameAtEnd);
  const unchangedAtEnd = Math.min(sameAtEnd, shorter - sameAtStart);
  return {
    first: unchangedAtStart + 1,
    last: oldLines.length - unchangedAtEnd,
    shift: newLines.length - oldLines.length,
  };
}

/** Where a line of the old text is after the edit; undefined when the edit replaced it. */
export function lineAfterEdit(line: number, edit: LineEdit): number | undefined {
  if (line < edit.first) return line;
  if (line > edit.last) return line + edit.shift;
  return undefined;
}

/** Where a line of the text as it ran is after every edit since; undefined once one replaced it. */
export function lineAfterEdits(line: number, edits: readonly LineEdit[]): number | undefined {
  const follow = (moved: number | undefined, edit: LineEdit) =>
    moved === undefined ? undefined : lineAfterEdit(moved, edit);
  return edits.reduce(follow, line);
}

/** Where a line of the text as it ran is now, or where the edit that replaced it began: a place to jump to. */
export function nearestLineAfterEdits(line: number, edits: readonly LineEdit[]): number {
  return edits.reduce((moved, edit) => lineAfterEdit(moved, edit) ?? edit.first, line);
}
