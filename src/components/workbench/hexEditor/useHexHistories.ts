// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useState } from 'react';
import type { VhdlFile } from '../files';
import { HexHistories } from './hexHistories';

/** The undo steps of the project's memory files, for as long as each file is there. */
export function useHexHistories(files: readonly VhdlFile[]): HexHistories {
  const [histories] = useState(() => new HexHistories());
  useEffect(() => histories.keepOnly(new Set(files.map((file) => file.id))), [histories, files]);
  return histories;
}
