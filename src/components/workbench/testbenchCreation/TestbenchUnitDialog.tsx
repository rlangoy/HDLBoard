// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useId, useState } from 'react';
import { Dialog } from '../Dialog';
import { FlaskIcon } from '../icons';
import { RoleIcon } from '../RoleIcon';
import { TEXT, severalDesignsIn } from '../testbenchText';
import type { UnitQuestion } from './unitChoice';
import '../NewFileDialog.css';

export interface TestbenchUnitDialogProps {
  question: UnitQuestion;
  onCreate: (unitName: string) => void;
  onClose: () => void;
}

/**
 * Create testbench on a file that declares more than one design
 * (docs/impl_testbench_unit_choice.md): which one the testbench tests.
 */
export function TestbenchUnitDialog({ question, onCreate, onClose }: TestbenchUnitDialogProps) {
  const [chosen, setChosen] = useState(question.preselected);
  const formId = useId();
  const option = question.options[chosen];
  return (
    <Dialog
      open
      onClose={onClose}
      title={TEXT.createTestbench}
      subtitle={severalDesignsIn(question.fileName)}
      icon={<FlaskIcon />}
      footer={
        <div className="wb-dialog__actions">
          <button type="button" className="wb-dialog__secondary" onClick={onClose}>
            {TEXT.cancel}
          </button>
          <button type="button" className="wb-dialog__close" autoFocus disabled={!option} onClick={() => option && onCreate(option.name)}>
            {TEXT.createTestbench}
          </button>
        </div>
      }
    >
      <fieldset className="wb-newfile__languages wb-runtb">
        <legend className="wb-newfile__label">{TEXT.whichDesignToTest}</legend>
        {question.options.map((unit, i) => (
          <label key={unit.name} className="wb-newfile__radio">
            <input type="radio" name={`${formId}-unit`} checked={i === chosen} onChange={() => setChosen(i)} />
            <RoleIcon role={unit.role} />
            {unit.name}
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
