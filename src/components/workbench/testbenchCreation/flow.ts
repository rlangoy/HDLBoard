// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What each step of Create testbench leads to (docs/impl_testbench_unit_choice.md § 3),
 * decided from the project as it reads at that moment. useCreateTestbench carries the
 * step out. Pure.
 */

import type { VhdlFile } from '../files';
import type { NewFileLanguage } from '../newFile';
import type { FileAnalysis } from '../tbDetect/types';
import { freeTestbenchFileName, testbenchFor, testbenchLanguage } from '../testbenchTemplate';
import { designFileGone } from '../testbenchText';
import { unitQuestionFor, type TestbenchRequest, type UnitQuestion } from './unitChoice';

/** The project as Create testbench reads it: its files, and a file's up-to-date analysis. */
export interface ProjectReading {
  readonly files: readonly VhdlFile[];
  readonly fileAnalysis: (fileId: string) => FileAnalysis | undefined;
}

/** The new file's name and language. */
export interface NewTestbenchFile {
  readonly name: string;
  readonly language: NewFileLanguage;
}

export type TestbenchStep =
  /** Ask which unit: the file declares several. */
  | { readonly kind: 'ask'; readonly question: UnitQuestion }
  /** Let New File name it: the suggested name is taken or not legal. */
  | { readonly kind: 'name'; readonly request: TestbenchRequest }
  /** Add this file and pair `design` with it. */
  | { readonly kind: 'write'; readonly design: VhdlFile; readonly name: string; readonly content: string }
  /** The design file is gone: say so, make nothing. */
  | { readonly kind: 'gone'; readonly message: string }
  /** Nothing to do. */
  | { readonly kind: 'none' };

const NOTHING: TestbenchStep = { kind: 'none' };

/** Create testbench pressed for `designFileId`, whose pane shows `shownUnitName`. */
export function stepForRequest(project: ProjectReading, designFileId: string, shownUnitName: string | null): TestbenchStep {
  const design = findFile(project, designFileId);
  if (design === undefined) return NOTHING;
  const analysis = project.fileAnalysis(designFileId);
  const question = analysis && unitQuestionFor(analysis, shownUnitName);
  return question ? { kind: 'ask', question } : stepForDesign(project, design);
}

/** The unit question answered with `unitName`. */
export function stepForAnswer(project: ProjectReading, question: UnitQuestion, unitName: string): TestbenchStep {
  const design = findFile(project, question.designFileId);
  if (design === undefined) return goneStep(question.fileName);
  return stepForDesign(project, design, unitName);
}

/** New File's Create for a testbench it was naming: written from the design as it reads now. */
export function stepForName(project: ProjectReading, request: TestbenchRequest, file: NewTestbenchFile): TestbenchStep {
  const design = findFile(project, request.designFileId);
  if (design === undefined) return goneStep(request.designName);
  const analysis = project.fileAnalysis(design.id);
  const content = testbenchFor(file.name, file.language, { fileName: design.name, analysis, unitName: request.unitName });
  return { kind: 'write', design, name: file.name, content };
}

/** A testbench of `design` (of `unitName` in it, if chosen) under its suggested name when that is free, else New File asks. */
function stepForDesign(project: ProjectReading, design: VhdlFile, unitName?: string): TestbenchStep {
  const request: TestbenchRequest = { ...requestFor(design), unitName };
  const name = freeTestbenchFileName(design, project.files.map((file) => file.name), unitName);
  if (name === undefined) return { kind: 'name', request };
  return stepForName(project, request, { name, language: request.language });
}

const findFile = (project: ProjectReading, fileId: string): VhdlFile | undefined => project.files.find((file) => file.id === fileId);

const goneStep = (fileName: string): TestbenchStep => ({ kind: 'gone', message: designFileGone(fileName) });

function requestFor(design: VhdlFile): TestbenchRequest {
  return { designFileId: design.id, designName: design.name, language: testbenchLanguage(design) };
}
