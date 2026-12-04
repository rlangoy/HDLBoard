// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the console says about the values at a runtime error (docs/impl_values_at_error.md § 1). Pure. */

import type { ValuesFailure } from './valuesRun.js';

export const VALUES_READY_TEXT = 'Hover a signal or port in the editor to see its last value before the run stopped.';
export const VALUES_UART_TEXT = 'The values before the error are not shown: the run got RS232 input, which cannot be replayed.';
export const VALUES_BUSY_TEXT = 'The values before the error are not shown: the server is busy.';

const MS_PER_SECOND = 1000;

/** Why no values are shown after a replay. */
export function valuesFailureText(failure: ValuesFailure, timeoutMs: number): string {
  switch (failure) {
    case 'different':
      return 'The values before the error are not shown: running the design again did not stop the same way.';
    case 'too-long':
      return `The values before the error are not shown: running the design again took more than ${Math.round(timeoutMs / MS_PER_SECOND)} s.`;
    case 'failed':
      return 'The values before the error could not be read.';
  }
}
