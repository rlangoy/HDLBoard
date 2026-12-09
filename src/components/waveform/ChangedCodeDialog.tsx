// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The Waveform button pressed after the code the waveform was recorded from has changed
 * (docs/impl_changed_code_waveform.md § 3.3): run the testbench again and show the new
 * waveform – the default – or look at the old one. When the testbench that recorded it
 * cannot be run again (its file or unit is gone), only the old one is offered, with the
 * way to record a new one.
 */

import { Dialog } from '../workbench/Dialog';
import type { ChangedInputs } from './runOrigins';
import { WaveformIcon } from './WaveformButton';

export const CHANGED_CODE_TEXT = {
  title: 'Your code has changed',
  subtitle: 'since this waveform was recorded',
  recordedBefore: 'This waveform was recorded before your latest changes, so it may not show what your code does now.',
  runAgain: 'Run the simulation again and show the new waveform?',
  testbenchGone: 'The testbench that recorded it is not there any more. Open your testbench and press ▶ in its header to record a new waveform.',
  cancel: 'Cancel',
  showOld: 'Show old waveform',
  runAndShow: 'Run and show',
} as const;

/** The most names listed before "and N more". */
const LISTED = 3;

/** "a.vhd, b.vhd and c.vhd": the last two joined by "and". */
function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "Changed: counter.vhd, old.vhd (deleted) and the compiler settings." */
export function changedLine(changed: ChangedInputs): string {
  const names = [...changed.files, ...changed.deleted.map((name) => `${name} (deleted)`)];
  const shown = names.length > LISTED + 1 ? [...names.slice(0, LISTED), `${names.length - LISTED} more files`] : names;
  return `Changed: ${listOf([...shown, ...(changed.options ? ['the compiler settings'] : [])])}.`;
}

export interface ChangedCodeDialogProps {
  readonly changed: ChangedInputs;
  /** The testbench that recorded the waveform can run again: *Run and show* is offered. */
  readonly canRun: boolean;
  readonly onRunAndShow: () => void;
  readonly onShowOld: () => void;
  /** Cancel, Escape or the backdrop: nothing happens. */
  readonly onClose: () => void;
}

/** Cancel, *Show old waveform*, and *Run and show* when it can: the last one offered is the default. */
function Actions({ canRun, onRunAndShow, onShowOld, onClose }: Omit<ChangedCodeDialogProps, 'changed'>) {
  const T = CHANGED_CODE_TEXT;
  return (
    <div className="wb-dialog__actions">
      <button type="button" className="wb-dialog__secondary" onClick={onClose}>
        {T.cancel}
      </button>
      <button type="button" className={canRun ? 'wb-dialog__secondary' : 'wb-dialog__close'} autoFocus={!canRun} onClick={onShowOld}>
        {T.showOld}
      </button>
      {canRun && (
        <button type="button" className="wb-dialog__close" autoFocus onClick={onRunAndShow}>
          {T.runAndShow}
        </button>
      )}
    </div>
  );
}

export function ChangedCodeDialog({ changed, canRun, onRunAndShow, onShowOld, onClose }: ChangedCodeDialogProps) {
  const T = CHANGED_CODE_TEXT;
  return (
    <Dialog
      open
      onClose={onClose}
      title={T.title}
      subtitle={T.subtitle}
      icon={<WaveformIcon />}
      describedBy="wv-changed-code-text"
      footer={<Actions canRun={canRun} onRunAndShow={onRunAndShow} onShowOld={onShowOld} onClose={onClose} />}
    >
      <div id="wv-changed-code-text">
        <p>{T.recordedBefore}</p>
        <p>{changedLine(changed)}</p>
        {canRun ? (
          <p>
            <strong>{T.runAgain}</strong>
          </p>
        ) : (
          <div className="wb-dialog__callout wb-dialog__callout--info">
            <p>{T.testbenchGone}</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}
