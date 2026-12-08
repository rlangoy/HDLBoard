// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Whether a run's top is certainly a testbench that runs on its own: a unit without
 * ports, which the backend runs in batch mode, with no board (server/src/engines
 * ghdlEngine.ts `prepareBatch`). Its console then does not name the board
 * (docs/impl_testbench_run_fixes.md § 4). Pure.
 *
 * The backend's choice of top is mirrored only where it is certain: the unit `RUN` names,
 * or else, for VHDL, the top file's first entity (portDetect.ts `findTopEntity`), and for
 * Verilog the file's only module. Anything else answers false, and the run keeps the
 * board's line.
 */

import { findUnit } from './tbDetect/analyzeProject';
import type { AnalyzedUnit, FileAnalysis } from './tbDetect/types';

export function isPortlessTop(file: FileAnalysis | undefined, runTarget: string | null): boolean {
  const unit = file && topUnit(file, runTarget);
  // `hasPorts` is false only when no port clause or port list was found at all.
  return unit !== undefined && !unit.hasPorts;
}

/** The unit a run starts in its top file, as the backend chooses it, when that is certain. */
export function topUnit(file: FileAnalysis, runTarget: string | null): AnalyzedUnit | undefined {
  if (runTarget !== null) return findUnit(file, runTarget);
  if (file.language === 'vhdl') return [...file.units].filter((u) => u.kind === 'entity').sort((a, b) => a.declLine - b.declLine)[0];
  return file.units.length === 1 ? file.units[0] : undefined;
}
