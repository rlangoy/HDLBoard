// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { Fragment, memo, useCallback, useId, useLayoutEffect, useMemo, useRef, type ClipboardEvent, type CSSProperties, type PointerEvent, type RefObject, type UIEvent } from 'react';
import { cx } from '../board';
import { CodeText } from './CodeText';
import { cardMessages, describeHint, describeLine, hintNote, inlineText, summarize } from './diagnosticText';
import { copyableText, withCardHint } from './diagnosticCardText';
import { DiagnosticCard } from './DiagnosticCard';
import { gutterRowAt, useDiagnosticCard, usePinCardOnReveal, type CardState, type DiagnosticCardApi } from './useDiagnosticCard';
import { hintLines, isFollowOnLine, isQuietLine, visibleSpans, type LineDiagnostic } from './diagnosticStore';
import { OverlayScrollbar, SCROLLBAR_PX, useScrollMetrics } from './OverlayScrollbar';
import { isOverflowing } from './scrollThumb';
import { applyEdit } from './find/applyEdit';
import { unwrapCodeFence } from './pasteFence';
import { PasteArchitectureDialog } from './PasteArchitectureDialog';
import { usePastedArchitecture } from './usePastedArchitecture';
import { languageOfName } from './fileKinds';
import type { VhdlFile } from './files';
import { tabEdit } from './tabIndent';
import { showCaret, useRevealLine, type RevealRequest } from './useRevealLine';
import { useQuickFix } from './useQuickFix';
import { countExtraRows, drawnRows, extraRowsAbove, extraRowsByLine, hasMessageRows, type ExtraRow, type ExtraRowsByLine } from './extraRows';
import { ExtraRowLine } from './ExtraRowLine';
import { useEditorWidth } from './useEditorWidth';
import { useExtraRowClicks } from './useExtraRowClicks';
import { useSteadyView } from './useSteadyView';
import type { CharRange, Token } from './vhdlHighlight';
import type { FindDecor } from './find/useFind';
import { decorateLine, type DecoratedPiece } from './symbols/decorateLine';
import { occurrencesByLine } from './symbols/occurrences';
import type { FileSymbols } from './symbols/fileSymbols';
import type { HdlSymbol, Occurrence, OccurrenceKind } from './symbols/types';
import { useCaretSymbol } from './symbols/useCaretSymbol';
import { useHoveredSymbol } from './symbols/useHoveredSymbol';
import { StoppedValueTip } from './stoppedValues/StoppedValueTip';
import { usePinnedSymbol } from './symbols/usePinnedSymbol';
import { CompletionPopup, popupAria } from './codeCompletion/CompletionPopup';
import { BracketPartnerStrip } from './brackets/BracketPartnerStrip';
import type { BracketMarkKind, BracketRange } from './brackets/bracketMarks';
import type { Bracket } from './brackets/bracketPairs';
import { moveCaretTo, useBracketMatch } from './brackets/useBracketMatch';
import { useCodeCompletion } from './codeCompletion/useCodeCompletion';
import { neighbourValueIn } from './codeCompletion/neighbourValueIn';

/** The file a surface edits. */
export interface EditorTab {
  id: string;
  name: string;
  content: string;
}

/** Ctrl+. (Cmd+. on a Mac) applies the Quick Fix of the caret's line, as in VS Code. */
function isQuickFixKey(e: { key: string; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.key === '.' && (e.ctrlKey || e.metaKey);
}

/** Alt+Enter shows the problem card of the caret's line, with Copy (the gutter is for the pointer). */
function isProblemCardKey(e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey;
}

/** Ctrl+Shift+\ (Cmd+Shift+\ on a Mac) moves the caret to the matching bracket, as in VS Code. */
function isGoToBracketKey(e: { code: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.code === 'Backslash' && e.shiftKey && (e.ctrlKey || e.metaKey);
}

/** The 1-based line of the textarea's caret. */
const caretLine = (textarea: HTMLTextAreaElement): number => textarea.value.slice(0, textarea.selectionStart).split('\n').length;

/** Keys that only modify another: they neither end nor start the Esc-then-Tab escape. */
const MODIFIER_KEYS: readonly string[] = ['Shift', 'Control', 'Alt', 'Meta', 'Tab'];

const NO_RANGES: readonly CharRange[] = [];
const NO_OCCURRENCES: readonly Occurrence[] = [];
const NO_EXTRA_ROWS: readonly ExtraRow[] = [];
const NO_FILES: readonly VhdlFile[] = [];
const NO_BRACKETS: readonly BracketRange[] = [];

const BRACKET_CLASS: Record<BracketMarkKind, string> = {
  match: 'wb-editor__bracket is-match',
  enclosing: 'wb-editor__bracket is-enclosing',
  unmatched: 'wb-editor__bracket is-unmatched',
  unclosed: 'wb-editor__bracket is-unclosed',
  region: 'wb-editor__bracket-region',
};

const OCCURRENCE_CLASS: Record<OccurrenceKind, string> = {
  declaration: 'wb-editor__occ-decl',
  reference: 'wb-editor__occ-ref',
};

const TOKEN_CLASS: Partial<Record<Token['type'], string>> = {
  keyword: 'wb-tok-keyword',
  type: 'wb-tok-type',
  comment: 'wb-tok-comment',
  string: 'wb-tok-string',
  number: 'wb-tok-number',
  directive: 'wb-tok-directive',
  system: 'wb-tok-system',
  punctuation: 'wb-tok-punct',
};

/** A hint line's note: a string, so the memoised line is not redrawn for nothing. */
function noteOf(hintFrom: LineDiagnostic | undefined, line: number): string | undefined {
  return hintFrom && hintNote(hintFrom, line);
}

/** The marker classes of a line: its severity, muted when every message is a follow-on, untinted when every one is quiet; or a hint. */
function markerClasses(diagnostic: LineDiagnostic | undefined, hintFrom: LineDiagnostic | undefined): string {
  if (diagnostic) {
    return cx(`is-${diagnostic.severity}`, isFollowOnLine(diagnostic) && 'is-followon', isQuietLine(diagnostic) && 'is-quiet');
  }
  return hintFrom ? 'is-hint' : '';
}

/**
 * One highlighted piece; an underlined one is wrapped, and so is a hovered symbol's
 * occurrence. Neither wrapper changes the glyphs' metrics.
 */
function TokenPiece({ piece }: { piece: DecoratedPiece }) {
  const className = TOKEN_CLASS[piece.type];
  const coloured = className ? <span className={className}>{piece.text}</span> : piece.text;
  // Innermost: the occurrence and search backgrounds paint over a bracket region's shading.
  const text = piece.bracket ? <span className={BRACKET_CLASS[piece.bracket]}>{coloured}</span> : coloured;
  const underlined = piece.marked ? <span className="wb-editor__diag-span">{text}</span> : text;
  const occurrence = piece.occurrence ? <span className={OCCURRENCE_CLASS[piece.occurrence]}>{underlined}</span> : underlined;
  // A search match wraps everything else, so its background wins (docs/impl_search.md D16).
  if (!piece.find) return <>{occurrence}</>;
  return <span className={cx('wb-editor__find-match', piece.find === 'current' && 'wb-editor__find-current')}>{occurrence}</span>;
}

const HighlightedLine = memo(function HighlightedLine({
  line,
  tokens,
  diagnostic,
  hintFrom,
  note,
  occurrences,
  findRanges,
  currentFind,
  brackets,
  messageBelow,
}: {
  line: string;
  /** The line's tokens (`tokenizeSource`); together they are `line`. */
  tokens: readonly Token[];
  diagnostic?: LineDiagnostic;
  /** Rules D and E point at this line from that marked line. */
  hintFrom?: LineDiagnostic;
  /** What the pointing message says about this line (`hintNote`), drawn after its code. */
  note?: string;
  /** The hovered symbol's declaration and references on this line. */
  occurrences: readonly Occurrence[];
  /** Search matches on this line (docs/impl_search.md § 5.4), and the current one if it is here. */
  findRanges: readonly CharRange[];
  currentFind?: CharRange;
  /** The bracket marks on this line (docs/impl_bracket_matching.md § 4.3). */
  brackets: readonly BracketRange[];
  /** The message is drawn on rows of its own below the line (extraRows.ts), not after the code. */
  messageBelow: boolean;
}) {
  const diagnostics = diagnostic ? visibleSpans(diagnostic) : NO_RANGES;
  const pieces = decorateLine(tokens, { diagnostics, occurrences, find: findRanges, currentFind, brackets });
  const inline = diagnostic && !messageBelow ? inlineText(diagnostic) : '';
  return (
    <div className={cx('wb-editor__line', markerClasses(diagnostic, hintFrom))}>
      {line.length === 0 ? ' ' : pieces.map((piece, i) => <TokenPiece key={i} piece={piece} />)}
      {diagnostic && inline && (
        <span className={cx('wb-editor__diag-inline', `is-${diagnostic.severity}`)}>
          <CodeText text={inline} />
        </span>
      )}
      {!diagnostic && note && <span className="wb-editor__diag-inline is-hint">{note}</span>}
    </div>
  );
});

/**
 * Line numbers; a marked line gets a glyph and an edge (colour is never the only cue), and
 * its text shows in the problem card (DiagnosticCard.tsx) when the pointer rests on it.
 * Memoised: a symbol highlight changes nothing here, so hovering skips every line number.
 */
const EditorGutter = memo(function EditorGutter({
  lines,
  linesByNumber,
  hints,
  extraRows,
  gutterRef,
}: {
  lines: readonly string[];
  linesByNumber: ReadonlyMap<number, LineDiagnostic>;
  hints: ReadonlyMap<number, LineDiagnostic>;
  extraRows: ExtraRowsByLine;
  gutterRef: RefObject<HTMLDivElement>;
}) {
  return (
    <div className="wb-editor__gutter" ref={gutterRef} aria-hidden="true">
      {lines.map((_, i) => {
        const diagnostic = linesByNumber.get(i + 1);
        const hintFrom = hints.get(i + 1);
        return (
          <Fragment key={i}>
            <div className={cx('wb-editor__gutter-line', markerClasses(diagnostic, hintFrom))} data-line={i + 1}>
              {i + 1}
            </div>
            {(extraRows.get(i + 1) ?? NO_EXTRA_ROWS).map((row, r) => (
              <div className={cx('wb-editor__gutter-line', 'is-extra', row.kind === 'message' && `is-${row.severity}`)} key={r} />
            ))}
          </Fragment>
        );
      })}
    </div>
  );
});

/** The problem card of the card's line: its messages, or the note of the message that points at it. */
function LineProblemCard({ card, fileName, lines, linesByNumber, hints }: {
  card: { readonly state: CardState } & Pick<DiagnosticCardApi, 'onCardEnter' | 'onCardLeave'>;
  fileName: string;
  lines: readonly string[];
  linesByNumber: ReadonlyMap<number, LineDiagnostic>;
  hints: ReadonlyMap<number, LineDiagnostic>;
}) {
  const { line, pinned, style, focused } = card.state;
  const diagnostic = linesByNumber.get(line);
  const hintFrom = hints.get(line);
  const note = !diagnostic && hintFrom ? describeHint(hintFrom, line) : undefined;
  const description = diagnostic ? describeLine(diagnostic) : note ?? '';
  return (
    <DiagnosticCard
      line={line}
      messages={diagnostic ? cardMessages(diagnostic) : []}
      note={note}
      copyText={copyableText({ fileName, line }, lines[line - 1], description)}
      pinned={pinned}
      autoFocus={focused}
      style={style}
      onPointerEnter={card.onCardEnter}
      onPointerLeave={card.onCardLeave}
    />
  );
}

export interface EditorSurfaceProps {
  file: EditorTab;
  /** This file's compiler problems. */
  diagnostics: readonly LineDiagnostic[];
  onChange: (id: string, content: string) => void;
  onDismissDiagnostics?: (fileId: string) => void;
  /** A click on a line number or its `!`: that line's warnings show again. */
  onShowLineDiagnostics?: (fileId: string, line: number) => void;
  reveal?: RevealRequest | null;
  /** The textarea's accessible name; defaults to "<name> source". */
  label?: string;
  /** Whether this surface speaks the diagnostics live region (only one of two showing a file does). */
  announces?: boolean;
  /** The pane was clicked or focused. */
  onFocusWithin?: () => void;
  /** The file's analysis (`useFileSymbols`), shared with the split view. */
  symbols: FileSymbols;
  /**
   * Names in this file linked to the symbol highlighted in the other pane, by line
   * (symbols/portLinks.ts). While there are any, they are shown instead of this
   * pane's own highlight.
   */
  linkedOccurrences?: ReadonlyMap<number, readonly Occurrence[]>;
  /** The symbol this pane highlights changed (or there is none any more). */
  onHighlightChange?: (symbol: HdlSymbol | undefined) => void;
  /**
   * Whether the symbol at the text cursor is highlighted. Of two panes side by side
   * only the focused one does, so a click in the other pane drops the highlight
   * just as a click elsewhere in the same pane does. Hovering works in both.
   */
  highlightsCursor?: boolean;
  /** The pane's search highlights (docs/impl_search.md D5); null while its Find bar is closed. */
  findDecor?: FindDecor | null;
  /** The pane's search takes the textarea (a callback ref) to read the caret and to replace. */
  findAttach?: (textarea: HTMLTextAreaElement | null) => void;
  /** Esc in the code: closes the pane's Find bar; true when it did (D12). */
  onFindEscape?: () => boolean;
  /** A click in the code: hides the pane's Find bar and its marks; the query is kept for the next open. */
  onFindDismiss?: () => void;
  /** Every file of the project, for the questions a pasted architecture raises (pastedArchitecture.ts). */
  projectFiles?: readonly VhdlFile[];
}

/**
 * One file's code: gutter, a highlighted `<pre>`, and a transparent `<textarea>`
 * over it with identical font metrics — the standard overlay technique, so
 * typing, selection and the caret are all native while the visible text is
 * coloured. Each surface owns its scroll and caret; content lives in Workbench.
 */
export function EditorSurface({
  file,
  diagnostics,
  onChange,
  onDismissDiagnostics,
  onShowLineDiagnostics,
  reveal,
  label,
  announces = true,
  onFocusWithin,
  symbols,
  linkedOccurrences,
  onHighlightChange,
  highlightsCursor = true,
  findDecor,
  findAttach,
  onFindEscape,
  onFindDismiss,
  projectFiles = NO_FILES,
}: EditorSurfaceProps) {
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scroll = useScrollMetrics(textareaRef);
  // Tab indents, as in an IDE (tabIndent.ts); Esc then Tab moves on to the next control, and
  // Esc then Shift+Tab to the previous one. Any click or leaving the editor forgets the Esc.
  const tabLeaves = useRef(false);
  const handleTab = (textarea: HTMLTextAreaElement, outdent: boolean, withModifier: boolean): boolean => {
    if (withModifier || tabLeaves.current) {
      tabLeaves.current = false;
      return false;
    }
    if (goToNeighbourValue(textarea, outdent)) return true;
    const edit = tabEdit(textarea.value, textarea.selectionStart, textarea.selectionEnd, outdent);
    if (edit !== undefined) {
      applyEdit(textarea, edit.start, edit.end, edit.text);
      textarea.setSelectionRange(edit.selectStart, edit.selectEnd);
    }
    return true;
  };
  // In a port map or a module instance, Tab goes to the next port's value and Shift+Tab back. Below extra rows the drawn
  // text is not where the textarea's caret is, so they go first, as for a key that moves the caret.
  const goToNeighbourValue = (textarea: HTMLTextAreaElement, backwards: boolean): boolean => {
    const language = languageOfName(file.name);
    if (language === undefined) return false;
    const selection = { from: textarea.selectionStart, to: textarea.selectionEnd };
    const value = neighbourValueIn(language)(textarea.value, selection, backwards ? 'previous' : 'next');
    if (value === undefined) return false;
    if (extraRowCount > 0) onDismissDiagnostics?.(file.id);
    textarea.setSelectionRange(value.from, value.to);
    showCaret(textarea);
    completion.refresh();
    return true;
  };
  // Where both bars show, each stops short of the corner the other one runs into.
  const bothBars = isOverflowing(scroll.x) && isOverflowing(scroll.y);
  const cornerInset = bothBars ? SCROLLBAR_PX : 0;
  // Built once per edit by the caller; the same arrays let the memoised gutter and lines skip a highlight change.
  const { lines, tokenLines, index: symbolIndex } = symbols;
  // Symbol occurrence highlighting: looked up on hover or at the text cursor.
  // The pointer wins while it rests on a name.
  const editorWidth = useEditorWidth(textareaRef, scroll.x.viewSize);
  const extraRows = useMemo(() => extraRowsByLine(diagnostics, lines, editorWidth), [diagnostics, lines, editorWidth]);
  const extraRowCount = countExtraRows(extraRows);
  useSteadyView(textareaRef, { fileId: file.id, lines, extraRows });
  // Where each line is drawn, once extra rows push the lines below them down.
  const textRows = useMemo(
    () => ({ lines, rows: extraRowCount > 0 ? drawnRows(lines.length, extraRows) : undefined }),
    [lines, extraRows, extraRowCount],
  );
  const extraRowClicks = useExtraRowClicks(textRows);
  const hovered = useHoveredSymbol(file.id, textRows, symbolIndex);
  const atCaret = useCaretSymbol(file.id, file.content, symbolIndex);
  // A declaration that Go to declaration jumped to stays highlighted until the next click.
  const pinned = usePinnedSymbol(file.id, symbolIndex, reveal, hovered.symbol);
  const highlighted = hovered.symbol ?? pinned ?? (highlightsCursor ? atCaret.symbol : undefined);
  // Before paint: the other pane's link follows in the same frame, without a flash of the old one.
  useLayoutEffect(() => onHighlightChange?.(highlighted), [highlighted, onHighlightChange]);
  const ownOccurrences = useMemo(() => occurrencesByLine(highlighted), [highlighted]);
  const occurrences = linkedOccurrences?.size ? linkedOccurrences : ownOccurrences;
  const linesByNumber = useMemo(() => new Map(diagnostics.map((d) => [d.line, d])), [diagnostics]);
  const hints = useMemo(() => hintLines(diagnostics), [diagnostics]);
  // Computed only from the stored lines, so a repeating assertion that adds
  // nothing leaves the text unchanged and the live region silent.
  const status = useMemo(() => withCardHint(summarize(file.name, diagnostics)), [file.name, diagnostics]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isMarked = useCallback((line: number) => linesByNumber.has(line) || hints.has(line), [linesByNumber, hints]);
  const card = useDiagnosticCard({ body: bodyRef, gutter: gutterRef, returnFocus: () => textareaRef.current?.focus() }, isMarked);
  usePinCardOnReveal(reveal, file.id, gutterRef, { isMarked, pin: card.pin });
  const statusId = useId();
  useRevealLine(textareaRef, { ...file, extraRowsAbove: (line) => extraRowsAbove(line, extraRows) }, reveal);
  const quickFix = useQuickFix(textareaRef, diagnostics, () => onDismissDiagnostics?.(file.id));
  const pastedArchitecture = usePastedArchitecture(textareaRef, file.id, { files: projectFiles, onChange });
  // A component declaration, a port map or a module instance, and what its ports can be connected to
  // (docs/impl_component_completion.md, docs/impl_portmap_completion.md, docs/impl_verilog_instance_completion.md).
  const completion = useCodeCompletion(textareaRef, { file, projectFiles, extraRowsAbove: (line) => extraRowsAbove(line, extraRows) });
  const completionListId = useId();
  // The brackets at the caret, as the symbol highlight only in the focused pane (docs/impl_bracket_matching.md).
  const bracketMatch = useBracketMatch(textareaRef, { fileId: file.id, text: file.content, lines, brackets: symbols.brackets });
  const bracketView = highlightsCursor ? bracketMatch.withCaret : bracketMatch.withoutCaret;
  useLayoutEffect(() => {
    findAttach?.(textareaRef.current);
    return () => findAttach?.(null);
  }, [findAttach]);

  // A Markdown code block (```vhdl … ```) goes in without its fence lines; an
  // architecture that needs a question waits for the Review pasted architecture dialog.
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    const unfenced = unwrapCodeFence(pasted);
    const textarea = e.currentTarget;
    if (pastedArchitecture.offer(unfenced ?? pasted, textarea.selectionStart, textarea.selectionEnd)) {
      e.preventDefault();
      return;
    }
    if (unfenced === null) return;
    e.preventDefault();
    applyEdit(textarea, textarea.selectionStart, textarea.selectionEnd, unfenced);
  };

  // A click in the text clears this file's markers (hovering does not); a click on a line
  // number or its `!` shows that line's warnings instead, and pins its problem card.
  // The reveal's own focus and scroll are not clicks, and a scrollbar is not the text:
  // clearing the rows above the view would also stop the bar's smooth scroll (useSteadyView).
  const handleBodyPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    onFocusWithin?.();
    if (e.target instanceof Element && e.target.closest('.wb-scrollbar')) return;
    const row = gutterRowAt(e.target);
    if (row) {
      onShowLineDiagnostics?.(file.id, row.line);
      if (isMarked(row.line)) card.pin(row);
      else card.close();
      return;
    }
    card.close();
    if (diagnostics.length > 0) onDismissDiagnostics?.(file.id);
  };

  // The caret moves to the matching bracket. Below extra rows the drawn text is not where the
  // textarea's caret is, so they go first, as for a key that moves the caret.
  const goToBracket = (bracket: Bracket) => {
    if (extraRowCount > 0) onDismissDiagnostics?.(file.id);
    if (textareaRef.current) moveCaretTo(textareaRef.current, bracket);
  };

  const handleScroll = (e: UIEvent<HTMLTextAreaElement>) => {
    hovered.clear(); // the text moved under the pointer; the next pointer move highlights again
    completion.refresh(); // the list follows its line, and closes once the line is out of view
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
      // Extra rows stay at the left edge of the view (CodeEditor.css).
      preRef.current.style.setProperty('--wb-scroll-left', `${scrollLeft}px`);
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
    card.reposition(); // after the gutter moved: a pinned card follows its line
  };

  return (
    <>
    <div
      ref={bodyRef}
      className="wb-editor__body"
      onPointerDown={handleBodyPointerDown}
      onPointerOver={card.onPointerOver}
      onPointerLeave={card.onPointerLeave}
      onFocus={onFocusWithin}
    >
      <p id={statusId} className="wb-sr-only" role="status" aria-live="polite">
        {announces ? status : ''}
      </p>
      <EditorGutter lines={lines} linesByNumber={linesByNumber} hints={hints} extraRows={extraRows} gutterRef={gutterRef} />
      <div className="wb-editor__surface">
        <pre className="wb-editor__highlight" ref={preRef} aria-hidden="true">
          {lines.map((line, i) => {
            const below = extraRows.get(i + 1) ?? NO_EXTRA_ROWS;
            return (
              <Fragment key={i}>
                <HighlightedLine
                  line={line}
                  tokens={tokenLines[i] ?? []}
                  diagnostic={linesByNumber.get(i + 1)}
                  hintFrom={hints.get(i + 1)}
                  note={noteOf(hints.get(i + 1), i + 1)}
                  occurrences={occurrences.get(i) ?? NO_OCCURRENCES}
                  findRanges={findDecor?.byLine.get(i) ?? NO_RANGES}
                  currentFind={findDecor?.currentLine === i ? findDecor.current : undefined}
                  brackets={bracketView.marks.get(i) ?? NO_BRACKETS}
                  messageBelow={hasMessageRows(below)}
                />
                {below.map((row, r) => (
                  <ExtraRowLine row={row} onApplyFix={quickFix.apply} key={r} />
                ))}
              </Fragment>
            );
          })}
        </pre>
        <textarea
          ref={textareaRef}
          className="wb-editor__textarea wb-scrollbar-host"
          value={file.content}
          spellCheck={false}
          wrap="off"
          // The textarea scrolls as far as the drawn text, extra rows included.
          style={{ '--wb-extra-rows': extraRowCount } as CSSProperties}
          onScroll={handleScroll}
          onChange={(e) => onChange(file.id, e.target.value)}
          onPaste={handlePaste}
          {...hovered.handlers}
          onSelect={(e) => {
            atCaret.onSelect(e);
            bracketMatch.onSelect(e);
            completion.refresh();
          }}
          onPointerDown={(e) => {
            tabLeaves.current = false;
            onFindDismiss?.();
            extraRowClicks.onPointerDown(e);
          }}
          onMouseDown={extraRowClicks.onMouseDown}
          onBlur={() => {
            tabLeaves.current = false;
            completion.close();
          }}
          onKeyDown={(e) => {
            if (completion.onKeyDown(e)) {
              e.preventDefault();
              return;
            }
            if (isQuickFixKey(e) && quickFix.applyAtCaret()) {
              e.preventDefault();
              return;
            }
            if (isProblemCardKey(e) && card.openAt(caretLine(e.currentTarget))) {
              e.preventDefault();
              return;
            }
            // A key that may move the caret clears the extra rows first: below them the
            // drawn text is not where the textarea's caret is.
            if (extraRowCount > 0 && !MODIFIER_KEYS.includes(e.key)) onDismissDiagnostics?.(file.id);
            if (isGoToBracketKey(e) && bracketView.partner) {
              e.preventDefault();
              goToBracket(bracketView.partner);
              return;
            }
            if (e.key === 'Tab' && handleTab(e.currentTarget, e.shiftKey, e.ctrlKey || e.altKey || e.metaKey)) {
              e.preventDefault();
              return;
            }
            if (MODIFIER_KEYS.includes(e.key)) return; // Esc, Shift, Tab: the Shift of Shift+Tab must not undo the Esc
            const closedFind = e.key === 'Escape' && onFindEscape?.();
            if (closedFind) e.preventDefault();
            // After Esc, the next Tab leaves the editor, so the keyboard is never trapped in it.
            tabLeaves.current = e.key === 'Escape' && !closedFind;
          }}
          aria-label={label ?? `${file.name} source`}
          aria-describedby={statusId}
          aria-autocomplete="list"
          {...popupAria(completionListId, completion.open)}
        />
        <BracketPartnerStrip
          textareaRef={textareaRef}
          pair={bracketView}
          lines={lines}
          view={scroll.y}
          extraRowsAbove={(line) => extraRowsAbove(line, extraRows)}
          onJump={goToBracket}
        />
        <OverlayScrollbar targetRef={textareaRef} axis="y" metrics={scroll.y} endInset={cornerInset} />
        <OverlayScrollbar targetRef={textareaRef} axis="x" metrics={scroll.x} endInset={cornerInset} />
      </div>
      {card.state && isMarked(card.state.line) && (
        <LineProblemCard card={{ ...card, state: card.state }} fileName={file.name} lines={lines} linesByNumber={linesByNumber} hints={hints} />
      )}
    </div>
    {/* After a run stopped on an error: the hovered name's last value, beside the pointer (docs/impl_values_at_error.md § 5). */}
    <StoppedValueTip symbol={hovered.symbol} lines={lines} at={hovered.restPoint} />
    {/* Outside the body, as the dialog below: a click in the list is not a click in the code. */}
    <CompletionPopup listId={completionListId} completion={completion} />
    {/* Outside the body: a click in the dialog is not a click in the code. */}
    {pastedArchitecture.pending && (
      <PasteArchitectureDialog
        questions={pastedArchitecture.pending.questions}
        targetFileId={file.id}
        onPaste={pastedArchitecture.paste}
        onClose={pastedArchitecture.cancel}
      />
    )}
    </>
  );
}
