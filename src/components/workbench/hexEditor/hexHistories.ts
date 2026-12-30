// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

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

  /** Forgets the files that are gone: a history can hold megabytes. */
  keepOnly(fileIds: ReadonlySet<string>): void {
    for (const fileId of [...this.byFile.keys()]) if (!fileIds.has(fileId)) this.byFile.delete(fileId);
  }
}
