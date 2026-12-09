// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Waveform button's question when the code has changed since its waveform was
 * recorded (docs/impl_changed_code_waveform.md § 3.2): `ask` compares what the run was
 * given with what the same run would be given now, and opens ChangedCodeDialog when they
 * differ. Whether the testbench can run again is decided when asking, so the buttons do
 * not change under the student's focus, and checked again when *Run and show* is pressed.
 * A question asked in another project is never shown (an opening that finished meanwhile).
 */

import { useState, type ReactNode } from 'react';
import type { VhdlFile } from '../workbench/files';
import { filesForRun } from '../workbench/hdlClient';
import { ChangedCodeDialog } from './ChangedCodeDialog';
import { changedInputs, type ChangedInputs, type RunOrigin, type RunTarget } from './runOrigins';

export interface ChangedCodeInput {
  /** The run whose waveform the button opens (`openingOrigin`). */
  readonly origin: RunOrigin | null;
  /** Changes when another project is opened. */
  readonly projectKey: string;
  /** The button would open the view: nothing runs, waveforms are recorded, there is one to show. */
  readonly enabled: boolean;
  readonly files: readonly VhdlFile[];
  /** The compiler options now, as `optionsKey` writes them. */
  readonly options: string;
  /** The testbench file and its unit are still there. */
  readonly canRun: (target: RunTarget) => boolean;
  readonly runAndShow: (target: RunTarget) => void;
  readonly showOld: () => void;
}

interface Question {
  readonly changed: ChangedInputs;
  readonly target: RunTarget | null;
}

interface Asked extends Question {
  readonly canRun: boolean;
  readonly projectKey: string;
}

/** What the run of `origin` would be given now, against what it was: null when nothing changed. */
export function changedSince(origin: RunOrigin | null, files: readonly VhdlFile[], options: string): Question | null {
  const inputs = origin?.inputs;
  if (inputs === undefined) return null;
  const top = inputs.target === null ? undefined : files.find((file) => file.id === inputs.target?.fileId);
  // With its top deleted the run has no folder to send now: its own files, where they still are.
  const sent = new Set(inputs.files.map((file) => file.id));
  const now = inputs.target !== null && top === undefined ? files.filter((file) => sent.has(file.id)) : filesForRun(files, top?.name);
  const changed = changedInputs(inputs, { files: now, options });
  return changed && { changed, target: inputs.target };
}

export function useChangedCodeQuestion(input: ChangedCodeInput): { ask: () => boolean; dialog: ReactNode } {
  const [asked, setQuestion] = useState<Asked | null>(null);
  const runnable = (target: RunTarget | null): target is RunTarget => target !== null && input.canRun(target);
  const ask = () => {
    const found = input.enabled ? changedSince(input.origin, input.files, input.options) : null;
    if (found) setQuestion({ ...found, canRun: runnable(found.target), projectKey: input.projectKey });
    return found !== null;
  };
  const question = asked?.projectKey === input.projectKey ? asked : null;
  const dialog = question && (
    <ChangedCodeDialog
      changed={question.changed}
      canRun={question.canRun}
      onRunAndShow={() => {
        setQuestion(null);
        if (runnable(question.target)) input.runAndShow(question.target);
      }}
      onShowOld={() => {
        setQuestion(null);
        input.showOld();
      }}
      onClose={() => setQuestion(null)}
    />
  );
  return { ask, dialog };
}
