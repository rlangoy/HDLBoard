// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The findings: the constructs in hardware code (docs/impl_sim_only_warnings.md
 * § 5.1), in the file and on the line where the code is — an architecture in another
 * file than its entity included (§ 4.1). Pure.
 */

import type { TestbenchOverrides } from '../tbDetect/types';
import type { CodePart, DesignView, NamedQuartusPackage, SimOnlyFinding, Tier } from './types';
import { definedUnitKey, unitRefKey } from './unitRef';

export function simOnlyFindings(view: DesignView): SimOnlyFinding[] {
  const findings = [...view.parts.values()].flat().flatMap((part) => {
    const unitRef = hardwarePartKey(view, part);
    if (unitRef === undefined) return [];
    return part.matches.map((m) => ({ ...m, fileId: part.fileId, unitName: part.unitName, unitRef }));
  });
  return packagesByLine(findings);
}

/**
 * The packages Quartus Prime Lite lacks as one finding per file and line, the first,
 * naming every package of the line in the order the code names them, though two units
 * share the line (§ 3.6).
 */
function packagesByLine(findings: readonly SimOnlyFinding[]): SimOnlyFinding[] {
  const lineKey = (f: SimOnlyFinding) => `${f.fileId}:${f.line}`;
  const named = new Map<string, NamedQuartusPackage[]>();
  for (const f of findings) named.set(lineKey(f), [...(named.get(lineKey(f)) ?? []), ...(f.quartusPackages ?? [])]);
  const shown = new Set<string>();
  return findings.flatMap((f) => {
    if (f.quartusPackages === undefined) return [f];
    if (shown.has(lineKey(f))) return [];
    shown.add(lineKey(f));
    const inOrder = [...(named.get(lineKey(f)) ?? [])].sort((a, b) => a.at - b.at);
    return [{ ...f, quartusPackages: inOrder.filter((each, i) => inOrder.findIndex(({ name }) => name === each.name) === i) }];
  });
}

/**
 * The unit key of a part that is checked: hardware, and not in a file the student marked
 * *Treat as testbench* (an architecture in such a file is left out even when its entity
 * is hardware).
 */
export function hardwarePartKey(view: DesignView, part: CodePart): string | undefined {
  const unitRef = partUnitKey(view, part);
  if (unitRef === undefined || !view.hardware.hardware.has(unitRef) || view.hardware.testbenchFiles.has(part.fileId)) return undefined;
  return unitRef;
}

/** The key of the unit a part belongs to: its own, or for an architecture of § 4.1 its entity's. */
export function partUnitKey(view: DesignView, part: CodePart): string | undefined {
  const language = view.raw.byFile.get(part.fileId)?.language;
  if (language === undefined) return undefined;
  return part.ownsUnit ? unitRefKey(part.fileId, language, part.unitName) : definedUnitKey(view.raw, language, part.unitName);
}

/** Tiers that mean the code does not run on the board as written; `quiet` is harmless console output. */
const OFF_THE_BOARD: ReadonlySet<Tier> = new Set(['never', 'ignored']);

/** Whether a finding makes its code SIM-only. */
export const makesSimOnly = (finding: SimOnlyFinding): boolean => OFF_THE_BOARD.has(finding.tier);

/**
 * Whether a finding may be shown as a warning on its line: not in a file the student
 * marked *Simulation model* (S9). Phase 2's synthesis messages go through the same rule.
 */
export const isWarnable = (finding: { readonly fileId: string }, overrides: TestbenchOverrides): boolean =>
  overrides.simModels?.[finding.fileId] !== true;
