// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { Dialog } from '../Dialog';
import { CodeIcon } from '../icons';
import { packageSignalCode, packageUseCode } from './hdlSnippets';
import { memoryNames } from './memoryNames';
import { packageFileName } from './memoryPackage';
import { PasteCode } from './PasteCode';
import type { PackageState } from './useMemoryPackages';

/** What the package was before the choice; one that is `taken` is not written, so it has no dialog. */
export type SavedPackage = Exclude<PackageState, 'taken'>;

export interface PastePackageDialogProps {
  readonly fileName: string;
  readonly before: SavedPackage;
  readonly onClose: () => void;
}

const DONE: Readonly<Record<SavedPackage, string>> = {
  none: 'is added to Files.',
  outdated: 'has the new bytes.',
  current: 'is already up to date.',
};

/** After *Create VHDL memory package*: what was made, and the two lines left to the student. */
export function PastePackageDialog({ fileName, before, onClose }: PastePackageDialogProps) {
  const { signal } = memoryNames(fileName);
  const packageFile = packageFileName(fileName);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Now use the package in your VHDL file"
      subtitle={`${packageFile} ${DONE[before]} Your own code needs these two lines.`}
      icon={<CodeIcon />}
    >
      <div className="wb-hexpaste">
        <p>Open your VHDL file in Files, and paste each line where it belongs:</p>
        <PasteCode title="1. Just above your entity" code={packageUseCode(fileName)} copyLabel="Copy" />
        <PasteCode title="2. Between “architecture … is” and “begin”" code={packageSignalCode(fileName)} copyLabel="Copy" />
        <p>
          <code>{signal}</code> then holds the bytes of <code>{fileName}</code>. Read one with <code>{signal}(to_integer(unsigned(address)))</code>, which
          needs <code>use ieee.numeric_std.all;</code> at the top of the file.
        </p>
        <p>
          The package is a copy. If you change bytes later, press <strong>Update</strong> below the bytes, and then Start.
        </p>
      </div>
    </Dialog>
  );
}
