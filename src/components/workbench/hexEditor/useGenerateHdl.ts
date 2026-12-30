// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useState } from 'react';
import { copyText } from '../clipboard';
import { verilogLoadCode } from './hdlSnippets';
import type { SavedPackage } from './PastePackageDialog';
import { packageState, type MemoryPackages } from './useMemoryPackages';

/** What *Generate HDL* just did, while the dialog with the steps that are left is open. */
export type PasteHelp =
  | { readonly kind: 'verilog'; readonly code: string; readonly isCopied: boolean }
  | { readonly kind: 'package'; readonly before: SavedPackage };

export interface GenerateHdlOptions {
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly packages: MemoryPackages;
  readonly say: (notice: string) => void;
}

export interface GenerateHdl {
  readonly help: PasteHelp | null;
  readonly closeHelp: () => void;
  readonly createPackage: () => void;
  readonly copyVerilog: () => Promise<void>;
}

/** The two choices of *Generate HDL*. */
export function useGenerateHdl({ fileName, bytes, packages, say }: GenerateHdlOptions): GenerateHdl {
  const [help, setHelp] = useState<PasteHelp | null>(null);
  return {
    help,
    closeHelp: () => setHelp(null),
    createPackage: () => {
      const before = packageState(packages.files, fileName, bytes);
      say(packages.save(fileName, bytes));
      if (before !== 'taken') setHelp({ kind: 'package', before });
    },
    copyVerilog: async () => {
      const code = verilogLoadCode(fileName, bytes.length);
      setHelp({ kind: 'verilog', code, isCopied: await copyText(code) });
    },
  };
}
