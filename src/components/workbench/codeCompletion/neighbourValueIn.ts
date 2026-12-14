// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { Language } from '../fileKinds';
import { neighbourConnection } from '../instanceCompletion/instanceValues';
import { neighbourValue } from '../portMapCompletion/mapValues';
import type { Range } from '../testbenchTemplate/sourceText';
import type { Direction } from './valueForm';

const NEIGHBOUR_OF: Readonly<Record<Language, (source: string, selection: Range, direction: Direction) => Range | undefined>> = {
  vhdl: neighbourValue,
  verilog: neighbourConnection,
};

/** How Tab moves between the values of an instance in this language. Pure. */
export function neighbourValueIn(language: Language): (source: string, selection: Range, direction: Direction) => Range | undefined {
  return NEIGHBOUR_OF[language];
}
