// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { afterEach, describe, expect, it, vi } from 'vitest';
import { backendPort, confirmDialog, parseWorkspace, serializeWorkspace, type Workspace } from './desktop';
import { newProject, withEntryEdited } from './projectFile';

const ws: Workspace = {
  files: [
    { id: 'a', name: 'a.vhdl', folder: 'vhdl', content: 'x' },
    { id: 'file-3', name: 'b.v', folder: 'verilog', content: 'y' },
  ],
  activeFileId: 'file-3',
  topFileId: 'a',
  topUnit: 'a_tb',
  testbench: { roles: { a: 'tb' }, pairs: { 'file-3': 'a' } },
};

describe('workspace storage format', () => {
  it('round-trips', () => {
    expect(parseWorkspace(serializeWorkspace(ws))).toEqual(ws);
  });

  it('rejects nothing stored, bad JSON and foreign shapes', () => {
    expect(parseWorkspace(null)).toBeUndefined();
    expect(parseWorkspace('{')).toBeUndefined();
    expect(parseWorkspace('[]')).toBeUndefined();
    expect(parseWorkspace(JSON.stringify({ ...ws, version: 99 }))).toBeUndefined();
  });

  it('keeps memory files, but never as the top file', () => {
    const memory = { id: 'm', name: 'program.hex', folder: 'memory' as const, content: '41\n' };
    const stored = parseWorkspace(serializeWorkspace({ ...ws, files: [...ws.files, memory], activeFileId: 'm', topFileId: 'm' }));
    expect(stored).toMatchObject({ files: [...ws.files, memory], activeFileId: 'm', topFileId: null, topUnit: null });
  });

  it('drops malformed files and dangling references', () => {
    const stored = JSON.stringify({
      version: 1,
      files: [ws.files[0], { id: 'bad', name: 1 }, { ...ws.files[0], content: 'dup' }],
      activeFileId: 'gone',
      topFileId: 'gone',
      topUnit: 'x',
      testbench: { roles: { a: 'maybe', gone: 'tb' }, pairs: { a: 'gone' } },
    });
    expect(parseWorkspace(stored)).toEqual({
      files: [ws.files[0]],
      activeFileId: 'a',
      topFileId: null,
      topUnit: null,
      testbench: { roles: {}, pairs: {} },
    });
  });

  it('reads a workspace stored before the testbench split as having no overrides', () => {
    const { topUnit: _unit, testbench: _overrides, ...old } = ws;
    expect(parseWorkspace(serializeWorkspace(old))).toEqual({ ...old, topUnit: null, testbench: { roles: {}, pairs: {} } });
  });

  it('stores the shown file as activeFileId, and no tabs', () => {
    const stored = JSON.parse(serializeWorkspace(ws));
    expect(stored.activeFileId).toBe('file-3');
    expect(stored).not.toHaveProperty('openTabs');
  });

  it('reads the shown file of a workspace from 1.3.0 or earlier from its active tab', () => {
    const { activeFileId: _shown, ...rest } = ws;
    const old = JSON.stringify({ version: 1, ...rest, openTabs: ['a', 'file-3'], activeTabId: 'a' });
    expect(parseWorkspace(old)?.activeFileId).toBe('a');
  });

  it('shows the first file in Files order when the stored one is gone', () => {
    const stored = JSON.stringify({ version: 1, ...ws, activeFileId: 'gone' });
    expect(parseWorkspace(stored)?.activeFileId).toBe('a');
  });

  it('shows nothing in a workspace with no files', () => {
    const stored = JSON.stringify({ version: 1, ...ws, files: [] });
    expect(parseWorkspace(stored)?.activeFileId).toBeNull();
  });

  it('keeps the open project', () => {
    const project = withEntryEdited(newProject('Counter', ['a.vhd'], 'default'), 'a.vhd', { description: 'the design' });
    expect(parseWorkspace(serializeWorkspace({ ...ws, project }))?.project).toEqual(project);
  });

  it('reads a project that does not look like one we wrote as none', () => {
    const stored = JSON.stringify({ version: 1, ...ws, project: { name: 'x' } });
    expect(parseWorkspace(stored)?.project).toBeUndefined();
  });
});

describe('confirmDialog', () => {
  afterEach(() => vi.unstubAllGlobals());

  // Electron's own confirm box leaves the page without focus; the Windows app answers instead.
  it("answers with the Windows app's box", () => {
    vi.stubGlobal('window', { hdlboard: { confirm: (message: string) => message === 'Open it?' }, confirm: () => false });
    expect(confirmDialog('Open it?')).toBe(true);
  });

  it("never shows Electron's own box in the Windows app", () => {
    const browserConfirm = vi.fn(() => false);
    vi.stubGlobal('window', { hdlboard: { confirm: () => true }, confirm: browserConfirm });
    confirmDialog('Open it?');
    expect(browserConfirm).not.toHaveBeenCalled();
  });

  it('falls back to window.confirm in a browser', () => {
    vi.stubGlobal('window', { confirm: (message: string) => message === 'Open it?' });
    expect(confirmDialog('Open it?')).toBe(true);
  });
});

describe('backendPort', () => {
  afterEach(() => vi.unstubAllGlobals());

  // A second copy of the Windows app gets the next free port (winInstaller/electron/backendPort.js).
  it("is the port the Windows app's backend got", () => {
    vi.stubGlobal('window', { hdlboard: { enabled: false, backendPort: 9011 } });
    expect(backendPort(9010)).toBe(9011);
  });

  it("is the page's built-in port in a browser", () => {
    vi.stubGlobal('window', {});
    expect(backendPort(9010)).toBe(9010);
  });

  it('is the built-in port when the Windows app sends no usable one', () => {
    vi.stubGlobal('window', { hdlboard: { enabled: false, backendPort: Number.NaN } });
    expect(backendPort(9010)).toBe(9010);
  });
});
