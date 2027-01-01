// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import { parsePanelOrder } from '../../project/panelOrder';
import { ProjectError } from '../../project/parseProject';
import { fakeFetch, projectJson } from '../../project/testHelpers';
import {
  MISSING_LOCAL_FILE,
  hasUnsavedChanges,
  newProject,
  openProject,
  pickProjectUpload,
  projectEntries,
  projectFileBase,
  projectFileNameFromBase,
  projectFileNameError,
  projectFileNameFor,
  projectFileText,
  withEntriesLoaded,
  withEntryEdited,
  withEntryRemoved,
  withEntryRenamed,
  withFileLeft,
  withSaved,
  withFirstWaveView,
  withWaveView,
  parseStoredProject,
} from './projectFile';

const entry = (name: string, url = '', description = `about ${name}`) => ({ name, url, description });

describe('openProject', () => {
  it('reads entries without a URL from the files chosen with the project file, ignoring case', async () => {
    const { project, files } = await openProject({
      text: projectJson([entry('counter.vhd'), entry('counter_tb.vhd')]),
      location: 'counter.hdlboard.json',
      localFiles: [
        { name: 'COUNTER.vhd', content: 'design' },
        { name: 'counter_tb.vhd', content: 'tb' },
      ],
    });
    expect(files).toEqual([
      { name: 'counter.vhd', content: 'design' },
      { name: 'counter_tb.vhd', content: 'tb' },
    ]);
    expect(project.fileName).toBe('counter.hdlboard.json');
    expect(project.unloaded).toEqual({});
    expect(hasUnsavedChanges(project, files)).toBe(false);
  });

  it('downloads entries with a URL, and keeps going when one fails', async () => {
    const { fetchFn } = fakeFetch({ 'GET https://example.com/a.vhd': 'from url' });
    const { project, files } = await openProject({
      text: projectJson([entry('a.vhd', 'https://example.com/a.vhd'), entry('b.vhd', 'https://example.com/b.vhd'), entry('c.vhd')]),
      location: 'p.json',
      fetch: fetchFn,
    });
    expect(files).toEqual([{ name: 'a.vhd', content: 'from url' }]);
    expect(Object.keys(project.unloaded)).toEqual(['b.vhd', 'c.vhd']);
    expect(project.unloaded['c.vhd']).toBe(MISSING_LOCAL_FILE);
    // Not a .hdlboard.json: the project file is named after the project.
    expect(project.fileName).toBe('test.hdlboard.json');
  });

  it('uses a chosen copy when the download fails', async () => {
    const { fetchFn } = fakeFetch({});
    const { files } = await openProject({
      text: projectJson([entry('a.vhd', 'https://example.com/a.vhd')]),
      location: 'x.hdlboard.json',
      localFiles: [{ name: 'a.vhd', content: 'copy' }],
      fetch: fetchFn,
    });
    expect(files).toEqual([{ name: 'a.vhd', content: 'copy' }]);
  });

  it('does not put files Files cannot hold in Files, but keeps their entries', async () => {
    const { project, files } = await openProject({
      text: projectJson([entry('notes.txt'), entry('tb_x.vhd')]),
      location: 'x.hdlboard.json',
      localFiles: [{ name: 'notes.txt', content: 'hi' }, { name: 'tb_x.vhd', content: '' }],
    });
    expect(files).toEqual([]);
    expect(projectEntries(project, []).map((row) => row.status)).toEqual(['unloaded', 'unloaded']);
  });

  it('refuses an invalid project file', async () => {
    await expect(openProject({ text: '{"version":1}', location: 'x.json' })).rejects.toThrow(ProjectError);
  });
});

/** A file in Files, its text standing in for its content. */
const file = (name: string, content = `text of ${name}`) => ({ name, content });

describe('the project follows Files', () => {
  const base = withSaved(
    {
      ...newProject('Counter', ['a.vhd', 'b.vhd'], 'default'),
      entries: [entry('a.vhd'), entry('b.vhd'), entry('gone.vhd')],
      unloaded: { 'gone.vhd': 'missing' },
    },
    [file('a.vhd'), file('b.vhd')],
  );

  it('lists files added to Files after the project entries', () => {
    expect(projectEntries(base, ['a.vhd', 'b.vhd', 'new.v']).map((r) => [r.name, r.status, r.description])).toEqual([
      ['a.vhd', 'loaded', 'about a.vhd'],
      ['b.vhd', 'loaded', 'about b.vhd'],
      ['gone.vhd', 'unloaded', 'about gone.vhd'],
      ['new.v', 'loaded', ''],
    ]);
    expect(hasUnsavedChanges(base, [file('a.vhd'), file('b.vhd'), file('new.v')])).toBe(true);
  });

  it('drops a file deleted from Files', () => {
    expect(projectEntries(base, ['b.vhd']).map((r) => r.name)).toEqual(['b.vhd', 'gone.vhd']);
  });

  it('keeps the description of a renamed file', () => {
    const renamed = withEntryRenamed(base, 'a.vhd', 'alu.vhd');
    expect(projectEntries(renamed, ['alu.vhd', 'b.vhd'])[0]).toMatchObject({ name: 'alu.vhd', description: 'about a.vhd' });
  });

  it('edits a description, also of a file the project did not list yet', () => {
    const edited = withEntryEdited(withEntryEdited(base, 'b.vhd', { description: 'B' }), 'new.v', { description: 'N' });
    const rows = projectEntries(edited, ['a.vhd', 'b.vhd', 'new.v']);
    expect(rows.find((r) => r.name === 'b.vhd')?.description).toBe('B');
    expect(rows.find((r) => r.name === 'new.v')?.description).toBe('N');
  });

  it('removes an unloaded entry, and marks entries loaded', () => {
    expect(projectEntries(withEntryRemoved(base, 'gone.vhd'), ['a.vhd']).map((r) => r.name)).toEqual(['a.vhd']);
    expect(withEntriesLoaded(base, [file('GONE.vhd')]).unloaded).toEqual({});
  });

  it('saves in the § 4 format', () => {
    expect(JSON.parse(projectFileText(base, ['a.vhd']))).toEqual({
      version: 2,
      name: 'Counter',
      board: 'default',
      description: '',
      projectDirectory: 'counter',
      sourceDirectory: 'src',
      files: [entry('a.vhd'), entry('gone.vhd')],
    });
  });
});

it('records the saved snapshot even if settings changed while writing', () => {
  const snapshot = newProject('Save race', [], 'default');
  const current = { ...snapshot, displaySettings: { sevenSegment: { visible: [0, 2], visibilityCount: 6 } } };
  const completed = withSaved(current, [], snapshot);
  expect(completed.displaySettings).toEqual(current.displaySettings);
  expect(completed.savedText).toBe(projectFileText(snapshot, []));
  expect(hasUnsavedChanges(completed, [])).toBe(true);
});

describe('names', () => {
  it('makes a project file name from the project name', () => {
    expect(projectFileNameFor('4-bit Counter')).toBe('4-bit-counter.hdlboard.json');
    expect(projectFileNameFor('!!!')).toBe('project.hdlboard.json');
  });

  it('checks the project file name', () => {
    expect(projectFileNameError('a.hdlboard.json')).toBeUndefined();
    expect(projectFileNameError('a.json')).toMatch(/end in/);
    expect(projectFileNameError('a/b.hdlboard.json')).toMatch(/forbidden/);
  });

  it('edits only the part before the fixed .hdlboard.json', () => {
    expect(projectFileBase('Lab-1.HDLBoard.json')).toBe('Lab-1');
    expect(projectFileNameFromBase(' lab2 ')).toBe('lab2.hdlboard.json');
    // A typed or pasted extension is not added twice.
    expect(projectFileNameFromBase('lab2.hdlboard.json')).toBe('lab2.hdlboard.json');
    expect(projectFileNameFromBase('lab2.json')).toBe('lab2.hdlboard.json');
    expect(projectFileNameError(projectFileNameFromBase('  '))).toMatch(/Enter a name/);
  });

  it('prefers a .hdlboard.json among uploads', () => {
    expect(pickProjectUpload([{ name: 'x.json' }, { name: 'p.hdlboard.json' }])?.name).toBe('p.hdlboard.json');
    expect(pickProjectUpload([{ name: 'a.vhd' }, { name: 'x.json' }])?.name).toBe('x.json');
    expect(pickProjectUpload([{ name: 'a.vhd' }])).toBeUndefined();
  });
});

describe('a project opened by its path (Windows app)', () => {
  it('reads files without a URL next to the project file', async () => {
    const { files, project } = await openProject({
      text: projectJson([entry('a.vhd'), entry('b.vhd')]),
      location: 'C:\Labs\p.hdlboard.json',
      readLocal: async (name) => {
        if (name === 'a.vhd') return 'A';
        throw new Error('ENOENT');
      },
    });
    expect(files).toEqual([{ name: 'a.vhd', content: 'A' }]);
    expect(project.unloaded['b.vhd']).toMatch(/ENOENT/);
  });
});

describe('unsaved changes', () => {
  const files = [file('a.vhd'), file('b.v')];
  const saved = withSaved(newProject('Counter', ['a.vhd', 'b.v'], 'default'), files);

  it('has none right after a save', () => {
    expect(hasUnsavedChanges(saved, files)).toBe(false);
  });

  it('counts an edit to a VHDL or Verilog file of the project', () => {
    expect(hasUnsavedChanges(saved, [file('a.vhd', 'edited'), file('b.v')])).toBe(true);
  });

  it('has none again once the file reads as it was saved', () => {
    expect(hasUnsavedChanges(saved, [file('a.vhd'), file('b.v')])).toBe(false);
  });

  it('ignores a difference in line endings only', () => {
    const crlf = withSaved(newProject('Counter', ['a.vhd'], 'default'), [file('a.vhd', 'x\r\ny')]);
    expect(hasUnsavedChanges(crlf, [file('a.vhd', 'x\ny')])).toBe(false);
  });

  it('ignores an edit to a file that is not in the project', () => {
    const left = withSaved(withFileLeft(newProject('Counter', ['a.vhd', 'notes.vhd'], 'default'), 'notes.vhd'), [file('a.vhd'), file('notes.vhd')]);
    expect(hasUnsavedChanges(left, [file('a.vhd'), file('notes.vhd', 'edited')])).toBe(false);
  });

  it('counts a file loaded later (from the project folder) as saved', () => {
    const opened = withSaved({ ...newProject('Counter', ['a.vhd', 'b.v'], 'default'), unloaded: { 'b.v': 'missing' } }, [file('a.vhd')]);
    const loaded = withEntriesLoaded(opened, [file('b.v')]);
    expect(hasUnsavedChanges(loaded, files)).toBe(false);
    expect(hasUnsavedChanges(loaded, [file('a.vhd'), file('b.v', 'edited')])).toBe(true);
  });

  it('compares only the project file for a workspace stored before file checksums existed', () => {
    const { savedFiles: _unknown, ...older } = saved;
    expect(hasUnsavedChanges(older, [file('a.vhd', 'edited'), file('b.v')])).toBe(false);
  });

  it('keeps the checksum in the desktop workspace', () => {
    expect(parseStoredProject(JSON.parse(JSON.stringify(saved)))?.savedFiles).toEqual(saved.savedFiles);
  });
});

describe('the waveform views of a project', () => {
  const view = { signals: [{ path: 'clk' }, { path: 'dut/count', showAs: 'decimal' }] };

  it('are saved in the project file, and a change to one is an unsaved change', () => {
    const project = withSaved(newProject('Counter', [], 'default'), []);
    const changed = withWaveView(project, 'counter_tb', view);
    expect(projectFileText(changed, [])).toMatch(/"waveViews": \{\s+"counter_tb"/);
    expect(hasUnsavedChanges(project, [])).toBe(false);
    expect(hasUnsavedChanges(changed, [])).toBe(true);
    expect(withWaveView(changed, 'counter_tb', view)).toBe(changed);
  });

  it('come back when the project is opened, and with the stored workspace', async () => {
    const { project } = await openProject({ text: projectJson([], { waveViews: { counter_tb: view } }), location: 'counter.hdlboard.json' });
    expect(project.waveViews).toEqual({ counter_tb: view });
    expect(hasUnsavedChanges(project, [])).toBe(false);
    expect(parseStoredProject(JSON.parse(JSON.stringify(project)))?.waveViews).toEqual({ counter_tb: view });
  });

  it('a view showing nothing leaves the project file', () => {
    const project = withWaveView(newProject('Counter', [], 'default'), 'counter_tb', view);
    expect(withWaveView(project, 'counter_tb', { signals: [] }).waveViews).toBeUndefined();
  });
});

describe('the compiler options of a project (edited in the project file only)', () => {
  const compilerOptions = { ghdl: { synopsys: true }, iverilog: { generation: '2012' as const } };
  const opened = () => openProject({ text: projectJson([], { compilerOptions }), location: 'counter.hdlboard.json' });

  it('come with the opened project', async () => {
    expect((await opened()).project.compilerOptions).toEqual(compilerOptions);
  });

  it('are no unsaved change of their own', async () => {
    expect(hasUnsavedChanges((await opened()).project, [])).toBe(false);
  });

  it('are written to the project file when it is saved', async () => {
    expect(JSON.parse(projectFileText((await opened()).project, [])).compilerOptions).toEqual(compilerOptions);
  });

  it('come back with the stored workspace', async () => {
    const { project } = await opened();
    expect(parseStoredProject(JSON.parse(JSON.stringify(project)))?.compilerOptions).toEqual(compilerOptions);
  });
});

describe('a workspace stored before the board had its newest panel', () => {
  it('has no unsaved changes after the upgrade', () => {
    const files = [file('a.vhd')];
    const order = parsePanelOrder(['switches'], []);
    const saved = withSaved({ ...newProject('Counter', ['a.vhd'], 'default'), displaySettings: { panelOrder: order } }, files);
    const withoutNewest = JSON.parse(JSON.stringify(saved).replace(/,[^,]*?"spi\\?"/g, '')) as unknown;
    const project = parseStoredProject(withoutNewest);
    expect(project && hasUnsavedChanges(project, files)).toBe(false);
  });
});

describe('a workspace stored by HDLBoard 1.5 (project version 1)', () => {
  const files = [file('a.vhd')];
  const asVersion1 = (text: string) => text.replace('"version": 2', '"version": 1').replace('"board": "default"', '"board": "DE1-SoC"');
  const stored = () => {
    const saved = withSaved(newProject('Counter', ['a.vhd'], 'default'), files);
    return { ...JSON.parse(JSON.stringify(saved)), version: 1, board: 'DE1-SoC', savedText: asVersion1(saved.savedText) };
  };

  it('opens on the Default board as a version-2 project', () => {
    expect(parseStoredProject(stored())).toMatchObject({ version: 2, board: 'default' });
  });

  it('has no unsaved changes after the upgrade', () => {
    const project = parseStoredProject(stored());
    expect(project && hasUnsavedChanges(project, files)).toBe(false);
  });
});

describe("an example's waveform view", () => {
  const withView = withFirstWaveView(newProject('Spi', [], 'default'), { testbench: 'spi_tb', signals: [{ path: 'data', showAs: 'ascii' }] });

  it("is the project's first", () => expect(withView.waveViews).toEqual({ spi_tb: { signals: [{ path: 'data', showAs: 'ascii' }] } }));
  it('does not replace one that is there', () => expect(withFirstWaveView(withView, { testbench: 'spi_tb', signals: [{ path: 'clk' }] })).toBe(withView));
});
