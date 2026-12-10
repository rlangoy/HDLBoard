// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useState, type ReactNode } from 'react';
import type { VhdlFile } from '../files';
import type { NewFileLanguage } from '../newFile';
import { stepForAnswer, stepForName, stepForRequest, type ProjectReading, type TestbenchStep } from './flow';
import { TestbenchUnitDialog } from './TestbenchUnitDialog';
import type { TestbenchRequest, UnitQuestion } from './unitChoice';

export interface CreateTestbenchOptions extends ProjectReading {
  /** Adds the testbench file and pairs `design` with it. */
  readonly addTestbench: (design: VhdlFile, name: string, content: string) => void;
  /** Opens New File, for a testbench whose suggested name is taken or not legal. */
  readonly askForName: () => void;
  readonly reportError: (message: string) => void;
}

export interface CreateTestbench {
  /** Create testbench for this design file; `shownUnitName` (the unit its pane shows) is preselected when it asks. */
  readonly request: (designFileId: string, shownUnitName: string | null) => void;
  /** The testbench New File is naming, or `undefined` while New File makes a design. */
  readonly naming: TestbenchRequest | undefined;
  /** New File's Create for the testbench being named. */
  readonly createNamed: (name: string, language: NewFileLanguage) => void;
  /** New File closed without a name. */
  readonly cancelNaming: () => void;
  /** The question for a file of several designs, while it is asked. */
  readonly unitDialog: ReactNode;
}

/**
 * Create testbench (docs/impl_split_screen.md § 4.6, docs/impl_testbench_unit_choice.md):
 * asks which unit when the file declares several, makes `<stem>_tb` (or `<unit>_tb`) at
 * once, and lets New File name it only when that name is taken or not legal. flow.ts
 * decides each step; this keeps the dialogs' state and carries the steps out.
 */
export function useCreateTestbench(options: CreateTestbenchOptions): CreateTestbench {
  const [question, setQuestion] = useState<UnitQuestion | null>(null);
  const [naming, setNaming] = useState<TestbenchRequest | null>(null);

  const carryOut = (step: TestbenchStep) => {
    if (step.kind === 'ask') setQuestion(step.question);
    if (step.kind === 'name') {
      setNaming(step.request);
      options.askForName();
    }
    if (step.kind === 'write') options.addTestbench(step.design, step.name, step.content);
    if (step.kind === 'gone') options.reportError(step.message);
  };

  const answer = (unitName: string) => {
    setQuestion(null);
    if (question) carryOut(stepForAnswer(options, question, unitName));
  };

  const createNamed = (name: string, language: NewFileLanguage) => {
    setNaming(null);
    if (naming) carryOut(stepForName(options, naming, { name, language }));
  };

  return {
    request: (designFileId, shownUnitName) => carryOut(stepForRequest(options, designFileId, shownUnitName)),
    naming: naming ?? undefined,
    createNamed,
    cancelNaming: () => setNaming(null),
    unitDialog: question && <TestbenchUnitDialog question={question} onCreate={answer} onClose={() => setQuestion(null)} />,
  };
}
