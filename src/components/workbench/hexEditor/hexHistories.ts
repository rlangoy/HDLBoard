// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { VhdlFile } from '../files';
import { NO_HISTORY, type EditHistory } from './byteEdits';

interface KeptHistory {
  /** The file's text as the history left it. */
  readonly text: string;
  readonly history: EditHistory;
}

/** Each memory file's undo steps, kept while the student looks at other files. */
export class HexHistories {
  private readonly byFile = new Map<string, KeptHistory>();

  /** None when the file has another text by now, say from a reload: undo must not bring the old file back. */
  of(fileId: string, text: string): EditHistory {
    const kept = this.byFile.get(fileId);
    return kept?.text === text ? kept.history : NO_HISTORY;
  }

  keep(fileId: string, kept: KeptHistory): void {
    this.byFile.set(fileId, kept);
  }

  forgetAll(): void {
    this.byFile.clear();
  }

  /** Forgets the files that are gone or were replaced: a history can hold megabytes, and must not come back with its old text. */
  keepOnly(files: readonly Pick<VhdlFile, 'id' | 'content'>[]): void {
    const textOf = new Map(files.map((file) => [file.id, file.content]));
    for (const [fileId, { text }] of this.byFile) if (textOf.get(fileId) !== text) this.byFile.delete(fileId);
  }
}
