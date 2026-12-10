// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { TestbenchUnitDialog } from './TestbenchUnitDialog';
import type { UnitQuestion } from './unitChoice';

const QUESTION: UnitQuestion = {
  designFileId: 'vhdl/inv.vhd',
  fileName: 'inv.vhd',
  options: [
    { name: 'inv', role: 'rtl' },
    { name: 'invters', role: 'rtl' },
  ],
  preselected: 1,
};
const nothing = () => undefined;

const markup = (): string => renderToStaticMarkup(<TestbenchUnitDialog question={QUESTION} onCreate={nothing} onClose={nothing} />);
const textOf = (html: string): string => html.replace(/<[^>]+>/g, ' ');

describe('TestbenchUnitDialog', () => {
  test('says why it asks', () => {
    expect(textOf(markup())).toContain('inv.vhd declares more than one design.');
  });

  test('offers every unit', () => {
    expect(textOf(markup())).toMatch(/inv\s.*invters/);
  });

  test('checks the preselected unit', () => {
    expect(markup()).toMatch(/checked=""[^>]*\/>(?:(?!<input).)*invters/s);
  });
});
