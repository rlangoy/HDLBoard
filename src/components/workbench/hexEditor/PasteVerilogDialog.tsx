// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { CopyCodeButton } from '../CopyCodeButton';
import { Dialog } from '../Dialog';
import { CodeIcon } from '../icons';
import { memoryNames } from './memoryNames';

export interface PasteVerilogDialogProps {
  readonly fileName: string;
  readonly code: string;
  /** Whether the browser let the code onto the clipboard. */
  readonly isCopied: boolean;
  readonly onClose: () => void;
}

/** After *Copy Verilog $readmemh code*: what was copied, and the steps left to the student. */
export function PasteVerilogDialog({ fileName, code, isCopied, onClose }: PasteVerilogDialogProps) {
  const { signal } = memoryNames(fileName);
  return (
    <Dialog
      open
      onClose={onClose}
      title={isCopied ? 'Now paste the code into your Verilog file' : 'Copy the code into your Verilog file'}
      subtitle={isCopied ? 'The code is copied. Your files are not changed yet.' : 'The browser did not allow the copy. Your files are not changed.'}
      icon={<CodeIcon />}
    >
      <div className="wb-hexpaste">
        <ol>
          {!isCopied && <li>Select the code below and press <kbd>Ctrl</kbd>+<kbd>C</kbd>.</li>}
          <li>Open your Verilog file (<code>.v</code>) in Files.</li>
          <li>Click on an empty line inside the module, just after the ports: after <code>);</code></li>
          <li>Press <kbd>Ctrl</kbd>+<kbd>V</kbd> to paste.</li>
        </ol>
        <div className="wb-hexpaste__head">
          <span>The code</span>
          <CopyCodeButton label="Copy the code again" code={code} visibleLabel="Copy again" />
        </div>
        <pre>{code}</pre>
        <p>
          When you press Start, <code>{signal}</code> is filled with the bytes of <code>{fileName}</code>. Read one with <code>{signal}[address]</code>.
        </p>
        <p>If you change bytes later, just press Start again. Copy the code again only if you change the size.</p>
      </div>
    </Dialog>
  );
}
