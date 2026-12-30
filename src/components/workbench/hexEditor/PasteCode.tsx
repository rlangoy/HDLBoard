// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { CopyCodeButton } from '../CopyCodeButton';

export interface PasteCodeProps {
  readonly code: string;
  /** Above the code, and on its button: `The code` and `Copy again`. */
  readonly title: string;
  readonly copyLabel: string;
}

/** Code for the student to paste, with a button that copies it. */
export function PasteCode({ code, title, copyLabel }: PasteCodeProps) {
  return (
    <>
      <div className="wb-hexpaste__head">
        <span>{title}</span>
        <CopyCodeButton label={`${copyLabel}: ${title}`} code={code} visibleLabel={copyLabel} />
      </div>
      <pre>{code}</pre>
    </>
  );
}
