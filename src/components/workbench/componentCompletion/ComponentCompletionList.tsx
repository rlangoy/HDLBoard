// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { MouseEvent } from 'react';
import { cx } from '../../board';
import { candidateKey } from './componentCandidates';
import type { ComponentCompletion, OpenCompletion } from './useComponentCompletion';
import './ComponentCompletionList.css';

/** The id of option `index` of the list `listId`, for the textarea's `aria-activedescendant`. */
export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

/** What a screen reader hears when the list opens or changes. */
function announcement({ candidates }: OpenCompletion): string {
  const count = candidates.length === 1 ? '1 entity' : `${candidates.length} entities`;
  return `${count} to declare as a component. Up and Down choose, Enter declares, Escape closes.`;
}

/** A press on an option must not take the focus from the code, where the declaration goes. */
const keepFocusInCode = (e: MouseEvent) => e.preventDefault();

/** The chosen option stays in the list's view as ↑ and ↓ move through a long list. */
const keepInView = (option: HTMLLIElement | null) => option?.scrollIntoView({ block: 'nearest' });

/**
 * The entities the declaration may be completed with, under the line where
 * `component` was typed (docs/impl_component_completion.md § 3.5). Fixed in the
 * window, so the editor's scroll box does not clip it; the textarea keeps the focus.
 */
export function ComponentCompletionList({ listId, completion }: { listId: string; completion: ComponentCompletion }) {
  const { open } = completion;
  return (
    <>
      {/* Always there, so a screen reader hears the list open: a live region added with its text is often missed. */}
      <p className="wb-sr-only" role="status">
        {open ? announcement(open) : ''}
      </p>
      {open && (
        <ul id={listId} className="wb-completion" role="listbox" aria-label="Entities to declare" style={open.placement}>
          {open.candidates.map((candidate, index) => (
            <li
              id={optionId(listId, index)}
              key={candidateKey(candidate)}
              className={cx('wb-completion__option', index === open.active && 'is-active')}
              ref={index === open.active ? keepInView : undefined}
              role="option"
              aria-selected={index === open.active}
              onMouseDown={keepFocusInCode}
              onMouseEnter={() => completion.choose(index)}
              onClick={() => completion.accept(index)}
            >
              <span className="wb-completion__name">{candidate.entity.name}</span>
              <span className="wb-completion__file">{candidate.fileName}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
