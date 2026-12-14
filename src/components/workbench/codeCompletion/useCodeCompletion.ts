// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The completion popup of one editor surface (docs/impl_component_completion.md § 3.5,
 * docs/impl_portmap_completion.md § 2, docs/impl_verilog_instance_completion.md): after each edit and caret move it asks what can be
 * written at the caret (offerAt.ts). Accepting an option writes it as one native edit, so
 * Ctrl+Z gives back what was typed.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { visualColumn } from '../diagnosticLocation';
import { languageOfName } from '../fileKinds';
import type { VhdlFile } from '../files';
import { applyEdit } from '../find/applyEdit';
import { cellAtCaret } from '../symbols/caretPosition';
import { measureText } from '../symbols/textMetrics';
import { showCaret } from '../useRevealLine';
import type { CompletionOffer, CompletionOption } from './completionOffer';
import { listPlacement, type LineBox, type ListPlacement } from './listPlacement';
import { offerAt } from './offerAt';

export interface OpenCompletion {
  readonly offer: CompletionOffer;
  /** The index of the option Enter would accept; `undefined` when there is only a note. */
  readonly active: number | undefined;
  readonly placement: ListPlacement;
}

export interface CodeCompletion {
  /** The open popup; undefined while closed. */
  readonly open: OpenCompletion | undefined;
  /** After a caret move or a scroll: opens, moves or closes the popup. */
  readonly refresh: () => void;
  readonly close: () => void;
  /** A key pressed in the code; true when the open popup took it. */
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

/** What Esc closed: that offer stays closed until the text changes. */
interface Dismissal {
  readonly text: string;
  readonly offerName: string;
}

/** What a key does to the open popup. */
type PopupAction = 'next' | 'previous' | 'accept' | 'dismiss';

const POPUP_KEYS: Readonly<Record<string, PopupAction>> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  Enter: 'accept',
  Tab: 'accept',
  Escape: 'dismiss',
};

/** Shift+Tab still outdents, Ctrl+Enter is not Enter. */
function hasModifier(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.altKey || e.metaKey || e.shiftKey;
}

/** With only a note to read, every key but Esc is the editor's own; so is Tab where it goes to the next value. */
function popupActionOf(e: KeyboardEvent, { offer, active }: OpenCompletion): PopupAction | undefined {
  const action = hasModifier(e) ? undefined : POPUP_KEYS[e.key];
  if (action === 'dismiss') return action;
  const isTabTheEditors = e.key === 'Tab' && !offer.acceptsOnTab;
  return active === undefined || isTabTheEditors ? undefined : action;
}

function unlessDismissed(popup: OpenCompletion | undefined, dismissed: Dismissal | undefined): OpenCompletion | undefined {
  return popup?.offer.name === dismissed?.offerName ? undefined : popup;
}

/** The option `step` from the chosen one, wrapping round the ends of the list. */
function neighbourOf({ offer, active = 0 }: OpenCompletion, step: number): number {
  const count = offer.options.length;
  return (active + step + count) % count;
}

export function useCodeCompletion(textareaRef: RefObject<HTMLTextAreaElement>, surface: Surface): CodeCompletion {
  const [popup, setPopup] = useState<OpenCompletion | undefined>(undefined);
  const dismissal = useRef<Dismissal | undefined>(undefined);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;

  const refresh = useCallback(() => {
    const textarea = textareaRef.current;
    if (textarea?.value !== dismissal.current?.text) dismissal.current = undefined;
    setPopup((previous) => unlessDismissed(textarea ? popupFor(textarea, surfaceRef.current, previous) : undefined, dismissal.current));
  }, [textareaRef]);

  // After every edit, wherever it came from: typing, a paste, an undo.
  useLayoutEffect(refresh, [surface.file.content, refresh]);
  useRefreshOnResize(popup !== undefined, refresh);

  const close = useCallback(() => setPopup(undefined), []);
  const choose = (index: number) => setPopup((previous) => previous && { ...previous, active: index });
  const accept = (index: number) => {
    const textarea = textareaRef.current;
    const option = popup?.offer.options[index];
    if (!textarea || !popup || !option) return;
    writeOption(textarea, popup.offer, option);
    refresh();
  };

  const actions: Readonly<Record<PopupAction, (open: OpenCompletion, textarea: HTMLTextAreaElement) => void>> = {
    next: (open) => choose(neighbourOf(open, 1)),
    previous: (open) => choose(neighbourOf(open, -1)),
    accept: ({ active }) => active !== undefined && accept(active),
    dismiss: ({ offer }, textarea) => {
      dismissal.current = { text: textarea.value, offerName: offer.name };
      close();
    },
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const action = popup && popupActionOf(e, popup);
    if (!popup || !action) return false;
    actions[action](popup, e.currentTarget);
    return true;
  };

  return { open: popup, refresh, close, onKeyDown, choose, accept };
}

/** Writes the option and puts the caret where it is needed next, which may be out of view. */
function writeOption(textarea: HTMLTextAreaElement, offer: CompletionOffer, { edit }: CompletionOption): void {
  applyEdit(textarea, edit.start, edit.end, edit.text);
  const caret = offer.caretAfter(textarea.value, edit);
  if (caret === textarea.selectionStart) return;
  textarea.setSelectionRange(caret, caret);
  showCaret(textarea);
}

/** While the popup is open, a resized window places it again: it is fixed in the window. */
function useRefreshOnResize(isOpen: boolean, refresh: () => void): void {
  useEffect(() => {
    if (!isOpen) return undefined;
    window.addEventListener('resize', refresh);
    return () => window.removeEventListener('resize', refresh);
  }, [isOpen, refresh]);
}

/** The popup for the textarea as it is now: undefined when nothing is to be offered there. */
function popupFor(textarea: HTMLTextAreaElement, surface: Surface, previous: OpenCompletion | undefined): OpenCompletion | undefined {
  const { value, selectionStart, selectionEnd } = textarea;
  const isTypingHere = document.activeElement === textarea && selectionStart === selectionEnd;
  const language = languageOfName(surface.file.name);
  if (!isTypingHere || language === undefined) return undefined;
  const offer = offerAt(language, { text: value, caret: selectionStart, fileId: surface.file.id, files: surface.projectFiles });
  const line = offer && lineBoxOf(textarea, offer.anchor, surface.extraRowsAbove);
  if (offer === undefined || line === undefined) return undefined;
  const placement = listPlacement(line, { width: window.innerWidth, height: window.innerHeight });
  return { offer, placement, active: keptActive(previous, offer) };
}

/** The option chosen before stays chosen while it is still offered; otherwise the first. */
function keptActive(previous: OpenCompletion | undefined, { name, options }: CompletionOffer): number | undefined {
  if (options.length === 0) return undefined;
  const isSameOffer = previous?.offer.name === name && previous.active !== undefined;
  const chosen = isSameOffer ? previous.offer.options[previous.active ?? 0] : undefined;
  return Math.max(options.findIndex(({ key }) => key === chosen?.key), 0);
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
