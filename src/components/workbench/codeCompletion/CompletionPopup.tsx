// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { MouseEvent } from 'react';
import { cx } from '../../board';
import { CodeText } from '../CodeText';
import type { CodeCompletion, OpenCompletion } from './useCodeCompletion';
import './CompletionPopup.css';

/** The id of option `index` of the list `listId`, for the textarea's `aria-activedescendant`. */
export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

/** What the textarea, which keeps the focus, says of the open popup. */
export function popupAria(listId: string, open: OpenCompletion | undefined) {
  const active = open?.active;
  if (active === undefined) return {};
  return { 'aria-controls': listId, 'aria-activedescendant': optionId(listId, active) };
}

/** A press in the popup must not take the focus from the code, where the option is written. */
const keepFocusInCode = (e: MouseEvent) => e.preventDefault();

/** The chosen option stays in the list's view as ↑ and ↓ move through a long list. */
const keepInView = (option: HTMLLIElement | null) => option?.scrollIntoView({ block: 'nearest' });

/**
 * What can be written at the caret, under its line (docs/impl_component_completion.md
 * § 3.5). Fixed in the window, so the editor's scroll box does not clip it; the textarea
 * keeps the focus.
 */
export function CompletionPopup({ listId, completion }: { listId: string; completion: CodeCompletion }) {
  const { open } = completion;
  return (
    <>
      {/* Always there, so a screen reader hears the popup open: a live region added with its text is often missed. */}
      <p className="wb-sr-only" role="status">
        {open?.offer.announcement ?? ''}
      </p>
      {open && (
        <div className="wb-completion" style={open.placement} onMouseDown={keepFocusInCode}>
          {open.offer.title && (
            <p className="wb-completion__title">
              <span>
                <CodeText text={open.offer.title} />
              </span>
              {open.offer.keys && <span className="wb-completion__detail">{open.offer.keys}</span>}
            </p>
          )}
          {open.offer.note && (
            <p className="wb-completion__note">
              <CodeText text={open.offer.note} />
            </p>
          )}
          {open.active !== undefined && <OptionList listId={listId} open={open} completion={completion} />}
        </div>
      )}
    </>
  );
}

function OptionList({ listId, open, completion }: { listId: string; open: OpenCompletion; completion: CodeCompletion }) {
  const { offer, active } = open;
  return (
    <ul id={listId} className="wb-completion__list" role="listbox" aria-label={offer.listLabel}>
      {offer.options.map((option, index) => (
        <li
          id={optionId(listId, index)}
          key={option.key}
          className={cx('wb-completion__option', index === active && 'is-active')}
          ref={index === active ? keepInView : undefined}
          role="option"
          aria-selected={index === active}
          onMouseEnter={() => completion.choose(index)}
          onClick={() => completion.accept(index)}
        >
          <span className="wb-completion__name">{option.label}</span>
          <span className="wb-completion__detail">{option.detail}</span>
        </li>
      ))}
    </ul>
  );
}
