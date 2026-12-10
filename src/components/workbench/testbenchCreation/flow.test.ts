// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { VhdlFile } from '../files';
import { analysisOf, INV_VHD } from './fixtures.testSupport';
import { stepForAnswer, stepForName, stepForRequest, type ProjectReading } from './flow';
import { unitQuestionFor, type TestbenchRequest, type UnitQuestion } from './unitChoice';

const INV: VhdlFile = { id: 'vhdl/inv.vhd', name: 'inv.vhd', folder: 'vhdl', content: INV_VHD };
const ONE_ENTITY: VhdlFile = { ...INV, id: 'vhdl/one.vhd', name: 'one.vhd', content: INV_VHD.slice(0, INV_VHD.indexOf('entity invters')) };

/** The project with these files, each read as it is now. */
function project(...files: VhdlFile[]): ProjectReading {
  return { files, fileAnalysis: (id) => files.filter((f) => f.id === id).map((f) => analysisOf(f.name, f.content, f.id))[0] };
}

const tbFile = (name: string): VhdlFile => ({ id: `vhdl/${name}`, name, folder: 'vhdl', content: '' });
const QUESTION = unitQuestionFor(analysisOf(INV.name, INV.content, INV.id), null) as UnitQuestion;
const INVTERS_REQUEST: TestbenchRequest = { designFileId: INV.id, designName: 'inv.vhd', language: 'vhdl', unitName: 'invters' };

describe('stepForRequest', () => {
  test('asks which unit in a file of two entities', () => {
    expect(stepForRequest(project(INV), INV.id, null).kind).toBe('ask');
  });

  test('makes <stem>_tb at once for a file of one entity', () => {
    expect(stepForRequest(project(ONE_ENTITY), ONE_ENTITY.id, null)).toMatchObject({ kind: 'write', name: 'one_tb.vhd' });
  });

  test('does nothing for a file that is gone', () => {
    expect(stepForRequest(project(), INV.id, null).kind).toBe('none');
  });
});

describe('stepForAnswer', () => {
  test('makes <unit>_tb for the chosen unit', () => {
    expect(stepForAnswer(project(INV), QUESTION, 'invters')).toMatchObject({ kind: 'write', name: 'invters_tb.vhd' });
  });

  test('wires the chosen unit', () => {
    const step = stepForAnswer(project(INV), QUESTION, 'invters');
    expect(step.kind === 'write' && step.content).toContain('entity work.invters');
  });

  test('lets New File name it, keeping the unit, when <unit>_tb is taken', () => {
    expect(stepForAnswer(project(INV, tbFile('invters_tb.vhd')), QUESTION, 'invters')).toEqual({ kind: 'name', request: INVTERS_REQUEST });
  });

  test('says so when the design file was deleted while the question was open', () => {
    expect(stepForAnswer(project(), QUESTION, 'invters').kind).toBe('gone');
  });
});

describe('stepForName', () => {
  test('writes the named file for the unit chosen before New File opened', () => {
    const step = stepForName(project(INV), INVTERS_REQUEST, { name: 'invters_tb2.vhd', language: 'vhdl' });
    expect(step.kind === 'write' && step.content).toContain('entity work.invters');
  });

  test('reads the design as it is at Create: a unit renamed meanwhile is not swapped for another', () => {
    const renamed = { ...INV, content: INV_VHD.split('invters').join('inverters') };
    const step = stepForName(project(renamed), INVTERS_REQUEST, { name: 'invters_tb2.vhd', language: 'vhdl' });
    expect(step.kind === 'write' && step.content).not.toMatch(/entity work\.inv\b/);
  });

  test('makes nothing when the design file was deleted while New File was open', () => {
    expect(stepForName(project(), INVTERS_REQUEST, { name: 'invters_tb2.vhd', language: 'vhdl' }).kind).toBe('gone');
  });
});
