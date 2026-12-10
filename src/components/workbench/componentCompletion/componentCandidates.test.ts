// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { describe, expect, test } from 'vitest';
import type { VhdlFile } from '../files';
import { candidatesAt, projectEntities, type ComponentCandidate } from './componentCandidates';
import type { CompletionContext } from './completionContext';

const entity = (name: string, port = 'a : in bit') => `entity ${name} is port (${port}); end entity;\n`;
const file = (name: string, content: string, folder: VhdlFile['folder'] = 'vhdl'): VhdlFile => ({ id: name, name, folder, content });

const FILES: readonly VhdlFile[] = [
  file('full_adder.vhd', entity('full_adder')),
  file('half_adder.vhd', entity('half_adder')),
  file('gates.vhd', entity('and_gate') + entity('Or_Gate')),
  file('full_adder_tb.vhd', 'entity full_adder_tb is end entity;', 'work'),
  file('verilog_top.v', 'module m(input a); endmodule', 'verilog'),
];

const CONTEXT: CompletionContext = { start: 0, end: 0, filter: '', indent: '', ownEntity: 'full_adder', declared: [] };

const names = (candidates: readonly ComponentCandidate[]) => candidates.map((candidate) => candidate.entity.name);

describe('projectEntities', () => {
  test('reads every entity of the VHDL files compiled with the edited one', () => {
    expect(names(projectEntities(FILES, 'full_adder.vhd', FILES[0].content))).toEqual(['full_adder', 'half_adder', 'and_gate', 'Or_Gate']);
  });

  test('reads the edited file as typed', () => {
    expect(names(projectEntities(FILES, 'half_adder.vhd', entity('renamed')))).toContain('renamed');
  });

  test('names the file each entity is in', () => {
    expect(projectEntities(FILES, 'full_adder.vhd', FILES[0].content)[2].fileName).toBe('gates.vhd');
  });

  test('reads the designs from a testbench in work/', () => {
    expect(names(projectEntities(FILES, 'full_adder_tb.vhd', FILES[3].content))).toContain('half_adder');
  });
});

describe('candidatesAt', () => {
  const entities = projectEntities(FILES, 'full_adder.vhd', FILES[0].content);

  test('offers every other entity with ports, by name in any case', () => {
    expect(names(candidatesAt(entities, CONTEXT))).toEqual(['and_gate', 'half_adder', 'Or_Gate']);
  });

  test('does not offer the architecture`s own entity in another case', () => {
    expect(names(candidatesAt(entities, { ...CONTEXT, ownEntity: 'FULL_ADDER' }))).not.toContain('full_adder');
  });

  test('does not offer a component declared already', () => {
    expect(names(candidatesAt(entities, { ...CONTEXT, declared: ['HALF_ADDER'] }))).toEqual(['and_gate', 'Or_Gate']);
  });

  test('does not offer an entity without ports', () => {
    const withTestbench = projectEntities(FILES, 'full_adder_tb.vhd', FILES[3].content);
    expect(names(candidatesAt(withTestbench, { ...CONTEXT, ownEntity: undefined }))).not.toContain('full_adder_tb');
  });

  test('keeps those that start with the typed name, in any case', () => {
    expect(names(candidatesAt(entities, { ...CONTEXT, filter: 'o' }))).toEqual(['Or_Gate']);
  });

  test('offers a name declared in two files once for each', () => {
    const twice = projectEntities([...FILES, file('copy.vhd', entity('half_adder'))], 'full_adder.vhd', FILES[0].content);
    expect(candidatesAt(twice, { ...CONTEXT, filter: 'half' }).map((candidate) => candidate.fileName)).toEqual(['copy.vhd', 'half_adder.vhd']);
  });
});
