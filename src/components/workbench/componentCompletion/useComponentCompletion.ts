// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The component completion of one editor surface (docs/impl_component_completion.md § 3.5):
 * after each edit and caret move it asks whether the caret is where a component
 * declaration may be completed, and if so which entities to offer. Accepting one
 * writes the declaration as one native edit, so Ctrl+Z gives back what was typed.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { visualColumn } from '../diagnosticLocation';
import { isVhdlFile } from '../fileKinds';
import type { VhdlFile } from '../files';
import { applyEdit } from '../find/applyEdit';
import { cellAtCaret } from '../symbols/caretPosition';
import { measureText } from '../symbols/textMetrics';
import { candidateKey, candidatesAt, projectEntities, type ComponentCandidate } from './componentCandidates';
import { componentDeclaration } from './componentDeclaration';
import { componentCompletionAt, type CompletionContext } from './completionContext';
import { listPlacement, type LineBox, type ListPlacement } from './listPlacement';

export interface OpenCompletion {
  readonly candidates: readonly ComponentCandidate[];
  /** The index of the candidate Enter would accept. */
  readonly active: number;
  readonly placement: ListPlacement;
}

export interface ComponentCompletion {
  /** The open list; undefined while closed. */
  readonly open: OpenCompletion | undefined;
  /** After a caret move or a scroll: opens, moves or closes the list. */
  readonly refresh: () => void;
  readonly close: () => void;
  /** A key pressed in the code; true when the open list took it. */
  readonly onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  readonly choose: (index: number) => void;
  readonly accept: (index: number) => void;
}

interface Surface {
  readonly file: Pick<VhdlFile, 'id' | 'name' | 'content'>;
  readonly projectFiles: readonly VhdlFile[];
  /** How many extra rows (messages, Quick Fixes) are drawn above 1-based `line`. */
  readonly extraRowsAbove: (line: number) => number;
}

interface ListState extends OpenCompletion {
  readonly context: CompletionContext;
}

/** What a key does to the open list. */
type ListAction = 'next' | 'previous' | 'accept' | 'dismiss';

const LIST_KEYS: Readonly<Record<string, ListAction>> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  Enter: 'accept',
  Tab: 'accept',
  Escape: 'dismiss',
};

/** None with a modifier: Shift+Tab still outdents, Ctrl+Enter is not Enter. */
function listActionOf(e: KeyboardEvent<HTMLTextAreaElement>): ListAction | undefined {
  const hasModifier = e.ctrlKey || e.altKey || e.metaKey || e.shiftKey;
  return hasModifier ? undefined : LIST_KEYS[e.key];
}

/** `from` moved by `step`, wrapping round the ends of a list of `count`. */
function wrapped(from: number, step: number, count: number): number {
  return (from + step + count) % count;
}

export function useComponentCompletion(textareaRef: RefObject<HTMLTextAreaElement>, surface: Surface): ComponentCompletion {
  const [list, setList] = useState<ListState | undefined>(undefined);
  // The text Esc closed the list on: it stays closed until the text changes.
  const dismissedOn = useRef<string | undefined>(undefined);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;

  const refresh = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea?.value !== dismissedOn.current) dismissedOn.current = undefined;
    const isDismissed = dismissedOn.current !== undefined;
    setList((previous) => (textarea && !isDismissed ? listFor(textarea, surfaceRef.current, previous) : undefined));
  }, [textareaRef]);

  // After every edit, wherever it came from: typing, a paste, an undo.
  useLayoutEffect(refresh, [surface.file.content, refresh]);
  useRefreshOnResize(list !== undefined, refresh);

  const close = useCallback(() => setList(undefined), []);
  const choose = (index: number) => setList((previous) => previous && { ...previous, active: index });
  const accept = (index: number) => {
    const textarea = textareaRef.current;
    const candidate = list?.candidates[index];
    if (!textarea || !list || !candidate) return;
    setList(undefined);
    applyEdit(textarea, list.context.start, list.context.end, componentDeclaration(candidate.entity, list.context.indent));
  };

  const actions: Readonly<Record<ListAction, (open: ListState, textarea: HTMLTextAreaElement) => void>> = {
    next: (open) => choose(wrapped(open.active, 1, open.candidates.length)),
    previous: (open) => choose(wrapped(open.active, -1, open.candidates.length)),
    accept: (open) => accept(open.active),
    dismiss: (_open, textarea) => {
      dismissedOn.current = textarea.value;
      close();
    },
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const action = list && listActionOf(e);
    if (!list || !action) return false;
    actions[action](list, e.currentTarget);
    return true;
  };

  return { open: list, refresh, close, onKeyDown, choose, accept };
}

/** While the list is open, a resized window places it again: it is fixed in the window. */
function useRefreshOnResize(isOpen: boolean, refresh: () => void): void {
  useEffect(() => {
    if (!isOpen) return undefined;
    window.addEventListener('resize', refresh);
    return () => window.removeEventListener('resize', refresh);
  }, [isOpen, refresh]);
}

/** The list for the textarea as it is now: undefined when nothing is to be offered there. */
function listFor(textarea: HTMLTextAreaElement, surface: Surface, previous: ListState | undefined): ListState | undefined {
  const { value, selectionStart, selectionEnd } = textarea;
  const isTypingHere = document.activeElement === textarea && selectionStart === selectionEnd;
  if (!isTypingHere || !isVhdlFile(surface.file)) return undefined;
  const context = componentCompletionAt(value, selectionStart);
  if (context === undefined) return undefined;
  const candidates = candidatesAt(projectEntities(surface.projectFiles, surface.file.id, value), context);
  const line = lineBoxOf(textarea, context.start, surface.extraRowsAbove);
  if (candidates.length === 0 || line === undefined) return undefined;
  const placement = listPlacement(line, { width: window.innerWidth, height: window.innerHeight });
  return { context, candidates, placement, active: keptActive(previous, candidates) };
}

/** The candidate chosen before stays chosen while it is still offered; otherwise the first. */
function keptActive(previous: ListState | undefined, candidates: readonly ComponentCandidate[]): number {
  const chosen = previous?.candidates[previous.active];
  const index = chosen ? candidates.findIndex((candidate) => candidateKey(candidate) === candidateKey(chosen)) : -1;
  return Math.max(index, 0);
}

/** Where the line of `offset` is drawn, from that offset on; undefined when it is scrolled out of view. */
function lineBoxOf(textarea: HTMLTextAreaElement, offset: number, extraRowsAbove: (line: number) => number): LineBox | undefined {
  const { paddingTop, paddingLeft, lineHeight, charWidth, tabSize } = measureText(textarea);
  const { line, offset: index } = cellAtCaret(textarea.value, offset);
  const lineText = textarea.value.split('\n')[line] ?? '';
  const top = paddingTop + (line + extraRowsAbove(line + 1)) * lineHeight - textarea.scrollTop;
  const left = paddingLeft + visualColumn(lineText, index, tabSize) * charWidth - textarea.scrollLeft;
  const isInView = top >= 0 && top + lineHeight <= textarea.clientHeight && left >= 0 && left <= textarea.clientWidth;
  if (!isInView) return undefined;
  const box = textarea.getBoundingClientRect();
  const client = { left: box.left + textarea.clientLeft + left, top: box.top + textarea.clientTop + top };
  return { ...client, bottom: client.top + lineHeight };
}
