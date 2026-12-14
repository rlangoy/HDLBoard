// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { languageOfName } from '../fileKinds';
import type { VhdlFile } from '../files';
import { filesForRun } from '../hdlClient';

/** The files of its language compiled with `fileId`, that file as `text`, its unsaved edits included. Pure. */
export function projectSources(files: readonly VhdlFile[], fileId: string, text: string): VhdlFile[] {
  const edited = files.find((file) => file.id === fileId);
  if (edited === undefined) return [];
  const language = languageOfName(edited.name);
  const project = files.map((file) => (file === edited ? { ...file, content: text } : file));
  return filesForRun(project, edited.name).filter(({ name }) => languageOfName(name) === language);
}
