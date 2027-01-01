// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A testbench for the SPI memory runs inside a unit HDLBoard writes around it
 * (docs/impl_spi_memory.md § 5). Its waveform shows the testbench as the top, as the student
 * wrote it. Pure.
 */

import type { Scope, WaveformData } from './model';

/** As server/src/engines/vhdlSpiText.ts and server/src/verilog/spiText.ts name it. */
const SPI_BENCH = 'hdl_spi_tb';

const unwrapped = (scope: Scope): readonly Scope[] =>
  scope.name.toLowerCase() === SPI_BENCH ? scope.scopes.map((testbench) => ({ ...testbench, kind: scope.kind })) : [scope];

export const withoutSpiBench = (data: WaveformData): WaveformData => ({ ...data, root: { ...data.root, scopes: data.root.scopes.flatMap(unwrapped) } });
