// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import css from './CodeEditor.css?raw';

const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
const count = (text: string, part: string) => text.split(part).length - 1;

// Scroll anchoring moved the pre and the gutter without the textarea, so the code
// was drawn rows away from the caret after lines were removed and added. A node test
// has no computed styles: this checks the one rule that turns it off.
describe('the editor layers', () => {
  const [rule = '', selectors = '', body = ''] = /([^{}]+)\{([^{}]*overflow-anchor[^{}]*)\}/i.exec(code) ?? [];

  it('have no scroll anchoring', () => {
    expect(selectors.split(',').map((selector) => selector.trim())).toEqual([
      '.wb-editor__gutter',
      '.wb-editor__highlight',
      '.wb-editor__textarea',
    ]);
    expect(body.trim()).toBe('overflow-anchor: none;');
  });

  it('have it off always: the rule is not inside another block, such as @media print', () => {
    const before = code.slice(0, code.indexOf(rule));
    expect(count(before, '{')).toBe(count(before, '}'));
  });

  it('have no other rule that could turn it on again', () => {
    expect(code.match(/overflow-anchor/gi)).toHaveLength(1);
  });
});
