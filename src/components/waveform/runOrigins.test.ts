// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, it } from 'vitest';
import type { VhdlFile } from '../workbench/files';
import { changedInputs, filesOf, newestOrigin, optionsKey, originOf, withOrigin, type RunInputs, type RunOrigin, type RunOrigins } from './runOrigins';

const VHDL: RunOrigin = { source: 'tb-vhd|counter_tb', fileIds: ['counter.vhd', 'counter_tb.vhd'] };
const VERILOG: RunOrigin = { source: 'tb-v|counter_tb', fileIds: ['counter.v', 'counter_tb.v'] };

const file = (id: string, name = id): VhdlFile => ({ id, name, folder: id.endsWith('.v') ? 'verilog' : 'vhdl', content: '' });

const both = withOrigin(withOrigin([], [1, VHDL]), [2, VERILOG]);

describe('run origins', () => {
  it('offer the newest run', () => {
    expect(newestOrigin(both)).toBe(VERILOG);
  });

  it("keep the shown waveform's run while the newest one is still loading", () => {
    expect(originOf(both, 1)).toBe(VHDL);
  });

  it('know no origin for a run that offered nothing', () => {
    expect(originOf(both, 7)).toBeNull();
  });

  it('know no origin while nothing is shown', () => {
    expect(originOf(both, null)).toBeNull();
  });

  it('keep only the last few runs', () => {
    const many = [1, 2, 3, 4, 5, 6].reduce<RunOrigins>((origins, run) => withOrigin(origins, [run, VHDL]), []);
    expect(many.map(([run]) => run)).toEqual([3, 4, 5, 6]);
  });

  it("keep the shown waveform's run, however many runs ago it was", () => {
    const many = [2, 3, 4, 5, 6].reduce<RunOrigins>((origins, run) => withOrigin(origins, [run, VERILOG], 1), withOrigin([], [1, VHDL]));
    expect(many.map(([run]) => run)).toEqual([1, 3, 4, 5, 6]);
    expect(originOf(many, 1)).toBe(VHDL);
  });

  it('keep one origin per run', () => {
    expect(withOrigin(both, [2, VHDL]).length).toBe(2);
  });
});

describe("a run's files", () => {
  const files = [file('counter.vhd'), file('counter_tb.vhd'), file('counter.v'), file('counter_tb.v')];

  it('are the files it compiled', () => {
    expect(filesOf(VERILOG, files).map((f) => f.name)).toEqual(['counter.v', 'counter_tb.v']);
  });

  it('follow a rename', () => {
    const renamed = [file('counter.v'), file('counter_tb.v', 'top_tb.v')];
    expect(filesOf(VERILOG, renamed).map((f) => f.name)).toEqual(['counter.v', 'top_tb.v']);
  });

  it('are every file while the run is not known', () => {
    expect(filesOf(null, files)).toBe(files);
  });
});

describe('what changed since a run', () => {
  const sent = (id: string, content: string, name = id) => ({ id, name, content });
  const inputs: RunInputs = {
    files: [sent('counter.vhd', 'design'), sent('counter_tb.vhd', 'tb')],
    options: optionsKey({}),
    target: { fileId: 'counter_tb.vhd', runTarget: 'counter_tb', unitName: 'counter_tb' },
  };
  const now = (files: RunInputs['files'], options = optionsKey({})) => changedInputs(inputs, { files, options });

  it('is nothing when the files read as they did – an edit undone too', () => {
    expect(now([sent('counter.vhd', 'design'), sent('counter_tb.vhd', 'tb')])).toBeNull();
  });

  it('names an edited file', () => {
    expect(now([sent('counter.vhd', 'design 2'), sent('counter_tb.vhd', 'tb')])).toEqual({ files: ['counter.vhd'], deleted: [], options: false });
  });

  it('names a renamed file by its new name', () => {
    expect(now([sent('counter.vhd', 'design', 'count.vhd'), sent('counter_tb.vhd', 'tb')])?.files).toEqual(['count.vhd']);
  });

  it('names a file the run would send now that it did not', () => {
    expect(now([sent('counter.vhd', 'design'), sent('counter_tb.vhd', 'tb'), sent('pkg.vhd', 'package')])?.files).toEqual(['pkg.vhd']);
  });

  it('names a deleted file by its old name', () => {
    expect(now([sent('counter_tb.vhd', 'tb')])).toEqual({ files: [], deleted: ['counter.vhd'], options: false });
  });

  it('sees changed compiler options', () => {
    const options = optionsKey({ ghdl: { synopsys: 'on' } });
    expect(now([sent('counter.vhd', 'design'), sent('counter_tb.vhd', 'tb')], options)).toEqual({ files: [], deleted: [], options: true });
  });
});

describe('the compiler options key', () => {
  it('does not depend on the order of the options', () => {
    expect(optionsKey({ ghdl: { relaxed: true, synopsys: 'on' } })).toBe(optionsKey({ ghdl: { synopsys: 'on', relaxed: true } }));
  });

  it('reads an option left out as an empty group', () => {
    expect(optionsKey(undefined)).toBe(optionsKey({ ghdl: {}, iverilog: { defines: {} } }));
  });

  it('tells different options apart', () => {
    expect(optionsKey({ iverilog: { generation: '2005' } })).not.toBe(optionsKey({ iverilog: { generation: '2012' } }));
  });
});
