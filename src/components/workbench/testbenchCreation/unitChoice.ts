// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which unit Create testbench makes a testbench for (docs/impl_testbench_unit_choice.md):
 * a file that declares several designs asks, one that declares one does not. Pure.
 */

import type { NewFileLanguage } from '../newFile';
import type { FileAnalysis, UnitRole } from '../tbDetect/types';
import { defaultDesignUnit, designUnitsOf, findDesignUnit, suggestedTestbenchName } from '../testbenchTemplate';
import { testbenchForFile, testbenchForUnit } from '../testbenchText';

/** Fewer units to test than this, and Create testbench does not ask. */
const UNITS_WORTH_ASKING = 2;

/** A unit the dialog offers: its name as written and the role the detector gives it. */
export interface UnitOption {
  readonly name: string;
  readonly role: UnitRole;
}

/** The question Create testbench asks about a file of several designs. */
export interface UnitQuestion {
  readonly designFileId: string;
  readonly fileName: string;
  readonly options: readonly UnitOption[];
  /** The option chosen at first: the unit the design pane shows, else the file's first design. */
  readonly preselected: number;
}

/** The question for this file, or `undefined` when it declares fewer than two units to test. */
export function unitQuestionFor(file: FileAnalysis, shownUnitName: string | null): UnitQuestion | undefined {
  const candidates = designUnitsOf(file);
  if (candidates.length < UNITS_WORTH_ASKING) return undefined;
  const preferred = findDesignUnit(file, shownUnitName) ?? defaultDesignUnit(file);
  return {
    designFileId: file.fileId,
    fileName: file.name,
    options: candidates.map((unit) => ({ name: unit.name, role: unit.role })),
    preselected: preferred === undefined ? 0 : Math.max(0, candidates.indexOf(preferred)),
  };
}

/**
 * A testbench on its way: the design file it is for (its name as it was when asked, for
 * the New File dialog) and the unit chosen in it, when the file declares several.
 */
export interface TestbenchRequest {
  readonly designFileId: string;
  readonly designName: string;
  readonly language: NewFileLanguage;
  readonly unitName?: string;
}

/** The name New File suggests for the testbench: `<unit>_tb` for a chosen unit, else `<stem>_tb`. */
export const requestedTestbenchName = (request: TestbenchRequest): string =>
  suggestedTestbenchName({ name: request.designName }, request.unitName);

/** New File's subtitle: the design file, and the unit when one was chosen. */
export const requestSubtitle = (request: TestbenchRequest): string =>
  request.unitName === undefined ? testbenchForFile(request.designName) : testbenchForUnit(request.designName, request.unitName);
