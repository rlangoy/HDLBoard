// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Where the completion list goes in the window: under the line `component` is on,
 * or above it when it does not fit below and there is more room above; moved left
 * when it would run out at the right, and never larger than the window. Pure.
 */

/** The list's largest size, in a window with room for it. */
const LIST_MAX_HEIGHT_PX = 240;
const LIST_MAX_WIDTH_PX = 420;
/** The room kept between the list and the window's edge. */
const WINDOW_MARGIN_PX = 8;

/** Where `component` starts on its line, in client coordinates. */
export interface LineBox {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

/** The list's fixed position and largest size: `top` under the line, or `bottom` above it. */
export type ListPlacement = { readonly left: number; readonly maxWidth: number; readonly maxHeight: number } & (
  | { readonly top: number }
  | { readonly bottom: number }
);

/** Under the line when the list fits there or there is more room below than above; as large as the window allows. */
export function listPlacement(line: LineBox, window: WindowSize): ListPlacement {
  const maxWidth = Math.min(LIST_MAX_WIDTH_PX, window.width - 2 * WINDOW_MARGIN_PX);
  const left = Math.max(WINDOW_MARGIN_PX, Math.min(line.left, window.width - maxWidth - WINDOW_MARGIN_PX));
  const roomBelow = window.height - line.bottom - WINDOW_MARGIN_PX;
  const roomAbove = line.top - WINDOW_MARGIN_PX;
  if (roomBelow >= LIST_MAX_HEIGHT_PX || roomBelow >= roomAbove) {
    return { left, maxWidth, top: line.bottom, maxHeight: Math.min(LIST_MAX_HEIGHT_PX, roomBelow) };
  }
  return { left, maxWidth, bottom: window.height - line.top, maxHeight: Math.min(LIST_MAX_HEIGHT_PX, roomAbove) };
}
