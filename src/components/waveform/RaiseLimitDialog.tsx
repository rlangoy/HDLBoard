// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The desktop app's question after the size guard stopped a run
 * (docs/impl_wave_limit_question.md): raise the *Waveform size limit* to the slider's next
 * value? *Not now* is focused first: a testbench that never ends is not helped by it.
 */

import { Dialog } from '../workbench/Dialog';
import { limitText, MIB } from './waveLimit';
import { WaveformIcon } from './WaveformButton';

export const RAISE_LIMIT_TEXT = {
  title: 'Raise the waveform limit?',
  stopped: (limit: string) => `The simulation was stopped because its waveform passed the ${limit} limit.`,
  question: (offer: string) => `Raise the limit to ${offer}?`,
  neverEnds:
    'A testbench that never ends can cause this. End it with std.env.stop; (VHDL-2008) or $finish; (Verilog) when the test is done. A larger limit will not fix a testbench that should end but does not.',
  notNow: 'Not now',
  raise: (offer: string) => `Raise to ${offer}`,
  raised: (offer: string) => `Waveform size limit set to ${offer}. Press Start to run the testbench again.`,
} as const;

export interface RaiseLimitDialogProps {
  /** The stopped run's limit, in bytes. */
  readonly limitBytes: number;
  /** The slider value offered, in MiB. */
  readonly offerMib: number;
  readonly onRaise: () => void;
  /** *Not now*, Escape or the backdrop. */
  readonly onClose: () => void;
}

export function RaiseLimitDialog({ limitBytes, offerMib, onRaise, onClose }: RaiseLimitDialogProps) {
  const T = RAISE_LIMIT_TEXT;
  const offer = limitText(offerMib * MIB);
  return (
    <Dialog
      open
      onClose={onClose}
      title={T.title}
      icon={<WaveformIcon />}
      describedBy="wv-raise-limit-text"
      footer={
        <div className="wb-dialog__actions">
          <button type="button" className="wb-dialog__secondary" autoFocus onClick={onClose}>
            {T.notNow}
          </button>
          <button type="button" className="wb-dialog__close" onClick={onRaise}>
            {T.raise(offer)}
          </button>
        </div>
      }
    >
      <div id="wv-raise-limit-text">
        <p>{T.stopped(limitText(limitBytes))}</p>
        <p>
          <strong>{T.question(offer)}</strong>
        </p>
        <div className="wb-dialog__callout wb-dialog__callout--info">
          <p>{T.neverEnds}</p>
        </div>
      </div>
    </Dialog>
  );
}
