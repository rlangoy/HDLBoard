// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Whether to ask, and the question itself, after the size guard stopped a run in a desktop
 * app (docs/impl_wave_limit_question.md). *Not now* stops the question until the page is
 * reloaded, so a testbench that never ends does not ask after every run. A new run, another
 * project or the slider raised past the run's limit close it without that. It never opens
 * above another dialog: the waveform note still says how to raise the limit.
 */

import { useRef, useState, type ReactNode } from 'react';
import { RAISE_LIMIT_TEXT, RaiseLimitDialog } from './RaiseLimitDialog';
import { limitText, MIB, raiseOffer } from './waveLimit';

/** The page's modals: the shared Dialog (`aria-modal`) and native `<dialog>`s opened with `showModal()`. */
export const MODAL_SELECTOR = '[role="dialog"][aria-modal="true"], dialog:modal';

/** Whether a modal dialog is open in `root`. */
export function modalOpen(root: Pick<ParentNode, 'querySelector'> = document): boolean {
  return root.querySelector(MODAL_SELECTOR) !== null;
}

export interface QuestionState {
  /** In a desktop app: the browser page never asks. */
  readonly desktop: boolean;
  readonly sliderMib: number;
  /** *Not now* was chosen since the page was loaded. */
  readonly declined: boolean;
  readonly modalOpen: boolean;
}

/** The slider value to offer for a run the guard stopped at `limitBytes`, or null: no question. */
export function questionFor(limitBytes: number, state: QuestionState): number | null {
  if (!state.desktop || state.declined || state.modalOpen) return null;
  return raiseOffer(limitBytes, state.sliderMib);
}

export interface RaiseLimitInput {
  readonly desktop: boolean;
  readonly sliderMib: number;
  readonly setSliderMib: (mib: number) => void;
  /** Changes when another project is opened. */
  readonly projectKey: string;
  readonly log: (text: string) => void;
}

export interface Asked {
  readonly limitBytes: number;
  readonly offerMib: number;
  readonly projectKey: string;
}

/**
 * The question while it still holds, else null: the same project, and the slider not raised
 * past the run's limit since.
 */
export function stillAsked(asked: Asked | null, projectKey: string, sliderMib: number): Asked | null {
  if (asked === null || asked.projectKey !== projectKey) return null;
  return raiseOffer(asked.limitBytes, sliderMib) === null ? null : asked;
}

export interface RaiseLimitQuestion {
  /** The size guard stopped the run that just ended, at `limitBytes`: ask, when it should. */
  ask(limitBytes: number): void;
  /** A new run starts: an open question goes, without counting as *Not now*. */
  close(): void;
  readonly dialog: ReactNode;
}

export function useRaiseLimitQuestion(input: RaiseLimitInput): RaiseLimitQuestion {
  const [asked, setAsked] = useState<Asked | null>(null);
  const declined = useRef(false);
  const ask = (limitBytes: number) => {
    const state = { desktop: input.desktop, sliderMib: input.sliderMib, declined: declined.current, modalOpen: input.desktop && modalOpen() };
    const offerMib = questionFor(limitBytes, state);
    if (offerMib !== null) setAsked({ limitBytes, offerMib, projectKey: input.projectKey });
  };
  // A question that no longer holds is gone for good: the slider moved back, or the project, never brings it back.
  const shown = stillAsked(asked, input.projectKey, input.sliderMib);
  if (asked !== null && shown === null) setAsked(null);
  const dialog = shown && (
    <RaiseLimitDialog
      limitBytes={shown.limitBytes}
      offerMib={shown.offerMib}
      onRaise={() => {
        setAsked(null);
        input.setSliderMib(shown.offerMib);
        input.log(RAISE_LIMIT_TEXT.raised(limitText(shown.offerMib * MIB)));
      }}
      onClose={() => {
        declined.current = true;
        setAsked(null);
      }}
    />
  );
  return { ask, close: () => setAsked(null), dialog };
}
