// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { createContext, useContext } from 'react';
import type { StoppedValues } from './stoppedValues';

/**
 * The last run's values before its runtime error (docs/impl_values_at_error.md § 5),
 * from the Workbench to every editor pane; null when the last run did not stop on an
 * error, or a new run, Stop or another project has come since.
 */
export const StoppedValuesContext = createContext<StoppedValues | null>(null);

export const useStoppedValues = (): StoppedValues | null => useContext(StoppedValuesContext);
