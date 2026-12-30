// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { Dialog } from '../Dialog';
import { AlertIcon } from '../icons';

export interface ShrinkDialogProps {
  readonly fileName: string;
  readonly from: number;
  readonly to: number;
  readonly onAnswer: (resize: boolean) => void;
}

/** A smaller size would drop bytes that are not 00: ask first. */
export function ShrinkDialog({ fileName, from, to, onAnswer }: ShrinkDialogProps) {
  return (
    <Dialog
      open
      onClose={() => onAnswer(false)}
      title="Make the memory smaller?"
      subtitle={fileName}
      icon={<AlertIcon />}
      footer={
        <div className="wb-dialog__actions">
          <button type="button" className="wb-dialog__secondary" autoFocus onClick={() => onAnswer(false)}>
            Cancel
          </button>
          <button type="button" className="wb-dialog__close" onClick={() => onAnswer(true)}>
            Make smaller
          </button>
        </div>
      }
    >
      <p>
        The last {from - to} of {from} bytes are removed, and some of them are not 00. Undo brings them back.
      </p>
    </Dialog>
  );
}
