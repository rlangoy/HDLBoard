// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { VhdlFile } from '../workbench/files';
import { CHANGED_CODE_TEXT, ChangedCodeDialog, changedLine } from './ChangedCodeDialog';
import { optionsKey, type RunOrigin } from './runOrigins';
import { changedSince } from './useChangedCodeQuestion';

const nothing = () => undefined;
const EDITED = { files: ['counter.vhd'], deleted: [], options: false };

function textOf(canRun: boolean): string {
  const html = renderToStaticMarkup(
    <ChangedCodeDialog changed={EDITED} canRun={canRun} onRunAndShow={nothing} onShowOld={nothing} onClose={nothing} />,
  );
  return html.replace(/<[^>]+>/g, ' ');
}

describe('the changed-code question', () => {
  test('says the waveform is older than the code, and offers to run again', () => {
    const text = textOf(true);
    expect(text).toContain(CHANGED_CODE_TEXT.recordedBefore);
    expect(text).toContain('Changed: counter.vhd.');
    expect(text).toContain(CHANGED_CODE_TEXT.runAgain);
    expect(text).toContain(CHANGED_CODE_TEXT.runAndShow);
  });

  test('without a testbench to run, offers the old waveform and says how to record a new one', () => {
    const text = textOf(false);
    expect(text).not.toContain(CHANGED_CODE_TEXT.runAndShow);
    expect(text).toContain(CHANGED_CODE_TEXT.showOld);
    expect(text).toContain(CHANGED_CODE_TEXT.testbenchGone);
  });
});

describe('the changed line', () => {
  test('joins two names with "and"', () => {
    expect(changedLine({ files: ['a.vhd', 'b.vhd'], deleted: [], options: false })).toBe('Changed: a.vhd and b.vhd.');
  });

  test('marks a deleted file, and the compiler settings', () => {
    expect(changedLine({ files: ['a.vhd'], deleted: ['old.vhd'], options: true })).toBe('Changed: a.vhd, old.vhd (deleted) and the compiler settings.');
  });

  test('names the settings alone', () => {
    expect(changedLine({ files: [], deleted: [], options: true })).toBe('Changed: the compiler settings.');
  });

  test('counts the rest of a long list', () => {
    const files = ['a.v', 'b.v', 'c.v', 'd.v', 'e.v'];
    expect(changedLine({ files, deleted: [], options: false })).toBe('Changed: a.v, b.v, c.v and 2 more files.');
  });

  test('lists four names in full', () => {
    expect(changedLine({ files: ['a.v', 'b.v', 'c.v', 'd.v'], deleted: [], options: false })).toBe('Changed: a.v, b.v, c.v and d.v.');
  });
});

describe('changed since the run', () => {
  const file = (id: string, content: string, folder: VhdlFile['folder'] = 'vhdl'): VhdlFile => ({ id, name: id, folder, content });
  const files = [file('counter.vhd', 'design'), file('counter_tb.vhd', 'tb'), file('blink.v', 'other', 'verilog')];
  const origin: RunOrigin = {
    source: 'counter_tb.vhd|counter_tb',
    fileIds: ['counter.vhd', 'counter_tb.vhd'],
    inputs: {
      files: files.slice(0, 2).map(({ id, name, content }) => ({ id, name, content })),
      options: optionsKey({}),
      target: { fileId: 'counter_tb.vhd', runTarget: 'counter_tb', unitName: 'counter_tb' },
    },
  };

  test('is nothing for a file the run does not send', () => {
    expect(changedSince(origin, [...files.slice(0, 2), file('blink.v', 'edited', 'verilog')], optionsKey({}))).toBeNull();
  });

  test('names the edited design, and keeps the testbench to run again', () => {
    const found = changedSince(origin, [file('counter.vhd', 'design 2'), ...files.slice(1)], optionsKey({}));
    expect(found?.changed.files).toEqual(['counter.vhd']);
    expect(found?.target?.fileId).toBe('counter_tb.vhd');
  });

  test('with its testbench deleted, names only that file – not the files of its folder that are left', () => {
    const verilog = [file('adder.v', 'design', 'verilog'), file('adder_tb.v', 'tb', 'verilog'), file('top.vhd', 'other')];
    const run: RunOrigin = {
      source: 'adder_tb.v|adder_tb',
      fileIds: ['adder.v', 'adder_tb.v'],
      inputs: { files: verilog.slice(0, 2).map(({ id, name, content }) => ({ id, name, content })), options: optionsKey({}), target: { fileId: 'adder_tb.v', runTarget: 'adder_tb', unitName: 'adder_tb' } },
    };
    expect(changedSince(run, [verilog[0], verilog[2]], optionsKey({}))?.changed).toEqual({ files: [], deleted: ['adder_tb.v'], options: false });
  });

  test('is nothing for a run kept from before its inputs were known', () => {
    expect(changedSince({ source: origin.source, fileIds: origin.fileIds }, files, optionsKey({}))).toBeNull();
  });
});
