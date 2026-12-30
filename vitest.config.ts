// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { defineConfig } from 'vitest/config';

/**
 * Unit tests for the frontend's pure modules (docs/Verilog_implementation_plan.md
 * § 7.2). Only `src/` is searched: the backend's tests live in `server/` and run
 * under Node's own runner, which vitest must not try to execute.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'node',
    // Vitest stubs CSS imports to '' — even ?raw — unless included here. The
    // board settings test reads its stylesheet that way rather than through
    // node:fs, which tsc -b cannot type without @types/node in the frontend. The
    // theme tests read the theme profiles the same way (docs/HDLBoard_Black_Theme_Spec.md T0.3).
    // So do the editor layers test, the split editor's container test and the HEX editor test.
    css: { include: [/HexEditor\.css/, /BoardSettingsPage\.css/, /CodeEditor\.css/, /SplitEditor\.css/, /theme\/themes\/.*\.css/] },
  },
});
