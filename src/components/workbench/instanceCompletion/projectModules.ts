// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The modules an instance can name: those of the Verilog files compiled together. Pure. */

import type { CodePlace } from '../codeCompletion/completionOffer';
import { projectSources } from '../codeCompletion/projectSources';
import { sourceText } from '../testbenchTemplate/sourceText';
import type { DesignInterface } from '../testbenchTemplate/types';
import { readVerilogModule } from '../testbenchTemplate/verilogInterface';
import { cachedByText } from '../textCache';

export interface ProjectModule {
  readonly design: DesignInterface;
  /** The file that declares it. */
  readonly fileName: string;
}

const MODULE_NAME = /\b(?:macro)?module\s+([A-Za-z_]\w*)/g;

/** Every module called `name`; more than one when two files declare it, which Icarus refuses. */
export function modulesNamed(name: string, { files, fileId, text }: CodePlace): ProjectModule[] {
  return projectSources(files, fileId, text).flatMap((file) =>
    modulesIn(file.content)
      .filter((design) => design.name === name)
      .map((design) => ({ design, fileName: file.name })),
  );
}

/** The one module the name stands for; `undefined` when there is none, or more than one. */
export function theModuleNamed(name: string, place: CodePlace): DesignInterface | undefined {
  const found = modulesNamed(name, place);
  return found.length === 1 ? found[0].design : undefined;
}

const modulesIn = cachedByText((text) => {
  const read = sourceText('verilog', text);
  return [...read.code.matchAll(MODULE_NAME)].flatMap(([, name]) => readVerilogModule(read, name) ?? []);
});
