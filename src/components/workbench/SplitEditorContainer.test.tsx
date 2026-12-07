// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import editorCss from './CodeEditor.css?raw';
import { DEFAULT_SPLIT_PREFS } from './editorSplit';
import type { EditorView } from './editorView';
import { SplitEditor, type SplitPaneModel } from './SplitEditor';
import splitCss from './SplitEditor.css?raw';
import type { EditorSplit } from './useEditorSplit';

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Each rule that declares `container` or `container-type`, as its selector list. */
function containerRules(css: string): string[] {
  const rules = [...withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return rules.filter(([, , body]) => /(^|[;\s])container(-type)?\s*:/i.test(body)).map(([, selectors]) => selectors.trim());
}

// In Chromium 130, the Windows app's Electron, the editor inside a size container
// was left with no box after its pane grew: open a project with a testbench, delete
// the testbench, and its design's pane stayed blank. A node test has no layout: this
// checks that the only size container is the header, which holds no editor.
describe('the split editor', () => {
  it('measures the narrow-pane width on the header only', () => {
    expect(containerRules(splitCss)).toEqual(['.wb-split__head']);
  });

  it('has no size container in the editor itself', () => {
    expect(containerRules(editorCss)).toEqual([]);
  });

  it('styles only the header in its narrow-pane rules', () => {
    const narrow = /@container\s+wb-pane\s*\([^)]*\)\s*\{([\s\S]*?\})\s*\}/.exec(withoutComments(splitCss))?.[1] ?? '';
    const selectors = [...narrow.matchAll(/([^{}]+)\{/g)].flatMap(([, list]) => list.split(',').map((s) => s.trim()));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^\.wb-panehead\b/);
  });
});

const nothing = () => undefined;

const SPLIT: EditorSplit = {
  prefs: DEFAULT_SPLIT_PREFS,
  setPreference: nothing,
  columnWidth: 1200,
  canSplit: true,
  bounds: { min: 0.2, max: 0.8 },
  dragCollapsed: null,
  columnRef: nothing,
  onDividerPointerDown: nothing,
  onDividerKeyDown: nothing,
  resetFraction: nothing,
};

const pane = (id: string, name: string): SplitPaneModel => ({
  kind: 'file',
  file: { id, name, content: 'library ieee;\n' },
  header: <div className="wb-panehead">{name}</div>,
  reveal: null,
});

/** Each shown pane's markup, from its `<section>` to the next. */
function panesOf(view: EditorView): string[] {
  const html = renderToStaticMarkup(
    <SplitEditor
      view={view}
      focusedPane="rtl"
      onFocusPane={nothing}
      tb={pane('tb', 'halfadder_tb.vhd')}
      rtl={pane('rtl', 'halfadder.vhdl')}
      split={SPLIT}
      diagnostics={{}}
      onChange={nothing}
    />,
  );
  return html.split('<section').slice(1);
}

describe('each pane of the split editor', () => {
  for (const view of ['both', 'rtl'] as const) {
    it(`has its header alone in the container, the editor below it (view ${view})`, () => {
      const panes = panesOf(view);
      expect(panes).toHaveLength(view === 'both' ? 2 : 1);
      for (const markup of panes) {
        const head = /<div class="wb-split__head"><div class="wb-panehead">[^<]*<\/div><\/div>/.exec(markup);
        expect(head).not.toBeNull();
        expect(markup.indexOf('wb-editor__body')).toBeGreaterThan(head!.index + head![0].length);
      }
    });
  }
});
