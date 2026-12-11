// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { PointerEvent, RefObject } from 'react';
import { measureText } from '../symbols/textMetrics';
import type { Bracket } from './bracketPairs';

/** Where the textarea's view is, as the scroll metrics give it. */
export interface VerticalView {
  readonly position: number;
  readonly viewSize: number;
}

export interface BracketPartnerStripProps {
  readonly textareaRef: RefObject<HTMLTextAreaElement>;
  /** The pair the caret is next to: the bracket it touches, and the other one. */
  readonly pair: { readonly touched: Bracket | undefined; readonly partner: Bracket | undefined };
  readonly lines: readonly string[];
  readonly view: VerticalView;
  /** The extra rows drawn above a 1-based line (extraRows.ts). */
  readonly extraRowsAbove: (line: number) => number;
  /** Puts the caret at the bracket (Go to Bracket). */
  readonly onJump: (bracket: Bracket) => void;
}

type Edge = 'above' | 'below';

/** The strip's padding and border, beyond its one line of code (CodeEditor.css). */
const STRIP_FRAME_PX = 5;

/** Where drawn rows are, in the textarea's scrolled content. */
class RowGeometry {
  private readonly paddingTop: number;
  readonly lineHeight: number;

  constructor(textarea: HTMLTextAreaElement, private readonly view: VerticalView) {
    ({ paddingTop: this.paddingTop, lineHeight: this.lineHeight } = measureText(textarea));
  }

  /** Which edge of the view the 0-based drawn `row` is past, if it is not in view. */
  edgePast(row: number): Edge | undefined {
    const top = this.topOf(row);
    if (top < this.view.position) return 'above';
    if (top + this.lineHeight > this.view.position + this.view.viewSize) return 'below';
    return undefined;
  }

  /** Whether a strip at `edge` would hide `row`, the caret's: then it is not shown. */
  stripHides(edge: Edge, row: number): boolean {
    const strip = this.lineHeight + STRIP_FRAME_PX;
    const top = this.topOf(row);
    if (edge === 'above') return top < this.view.position + strip;
    return top + this.lineHeight > this.view.position + this.view.viewSize - strip;
  }

  private topOf(row: number): number {
    return this.paddingTop + row * this.lineHeight;
  }
}

/**
 * The partner's line, at the edge of the code it is past, when the pair's other
 * bracket is out of view (docs/impl_bracket_matching.md § 4.3, as JetBrains and
 * Emacs show it). A click puts the caret there; Ctrl+Shift+\ does from the keyboard.
 */
export function BracketPartnerStrip({ textareaRef, pair, lines, view, extraRowsAbove, onJump }: BracketPartnerStripProps) {
  const { touched, partner } = pair;
  const textarea = textareaRef.current;
  if (partner === undefined || touched === undefined || textarea === null) return null;
  // Extra rows drawn above a line push it down (extraRows.ts).
  const rowOf = (bracket: Bracket): number => bracket.line + extraRowsAbove(bracket.line + 1);
  const rows = new RowGeometry(textarea, view);
  const edge = rows.edgePast(rowOf(partner));
  if (edge === undefined || rows.stripHides(edge, rowOf(touched))) return null;
  const text = lines[partner.line] ?? '';
  // One action on pointer-down: the focus stays in the code, and the editor does not take it
  // for a click in the text, whose dismissing of the diagnostics would move the strip away first.
  const jump = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onJump(partner);
  };
  return (
    <div
      className={`wb-editor__bracket-strip is-${edge}`}
      title="Go to the matching bracket (Ctrl+Shift+\)"
      aria-hidden="true"
      onPointerDown={jump}
    >
      <span className="wb-editor__bracket-strip-line">Line {partner.line + 1}:</span>
      <code className="wb-editor__bracket-strip-code">
        {text.slice(0, partner.offset).trimStart()}
        <span className="wb-editor__bracket is-match">{partner.char}</span>
        {text.slice(partner.offset + 1)}
      </code>
    </div>
  );
}
