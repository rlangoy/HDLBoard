// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import { analysisOf, INV_VHD, MIXED_VHD, TWO_MODULES_V } from './fixtures.testSupport';
import { requestedTestbenchName, requestSubtitle, unitQuestionFor } from './unitChoice';

const INV = analysisOf('inv.vhd', INV_VHD);
const ONE_ENTITY = analysisOf('inv1.vhd', INV_VHD.slice(0, INV_VHD.indexOf('entity invters')));

describe('unitQuestionFor', () => {
  test('a file of two entities asks about both, in file order', () => {
    expect(unitQuestionFor(INV, null)?.options.map((option) => option.name)).toEqual(['inv', 'invters']);
  });

  test('a file of one entity does not ask', () => {
    expect(unitQuestionFor(ONE_ENTITY, null)).toBeUndefined();
  });

  test('a design with its testbench in the same file does not ask', () => {
    expect(unitQuestionFor(analysisOf('buf.vhd', MIXED_VHD), null)).toBeUndefined();
  });

  test('preselects the unit the design pane shows', () => {
    expect(unitQuestionFor(INV, 'invters')?.preselected).toBe(1);
  });

  test('preselects the shown unit in any case, as VHDL reads names', () => {
    expect(unitQuestionFor(INV, 'INVTERS')?.preselected).toBe(1);
  });

  test('preselects the first design when the shown unit is gone', () => {
    expect(unitQuestionFor(INV, 'renamed')?.preselected).toBe(0);
  });

  test('Verilog modules whose names differ only in case are two units', () => {
    expect(unitQuestionFor(analysisOf('half.v', TWO_MODULES_V), null)?.options).toHaveLength(2);
  });

  test('preselects a Verilog module by its exact case', () => {
    expect(unitQuestionFor(analysisOf('half.v', TWO_MODULES_V), 'Half')?.preselected).toBe(1);
  });
});

describe('the New File dialog for a testbench', () => {
  test('suggests <unit>_tb for a chosen unit', () => {
    expect(requestedTestbenchName({ designFileId: 'x', designName: 'inv.vhd', language: 'vhdl', unitName: 'invters' })).toBe('invters_tb');
  });

  test('suggests <stem>_tb when no unit was chosen', () => {
    expect(requestedTestbenchName({ designFileId: 'x', designName: 'inv.vhd', language: 'vhdl' })).toBe('inv_tb');
  });

  test('names the chosen unit in the subtitle', () => {
    expect(requestSubtitle({ designFileId: 'x', designName: 'inv.vhd', language: 'vhdl', unitName: 'invters' })).toBe('A testbench for inv.vhd › invters');
  });
});
