// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { AppDefaults } from '../appDefaults';
import type { Setting } from '../settings/settingsSections';
import { storedSwitch, useStoredSetting } from '../useStoredSetting';

/**
 * Settings › Board & I/O › SPI memory › *Show the SPI memory* (docs/impl_spi_memory.md § 3). Off by
 * default: no panel, and runs have no memory. Kept in this browser; until the student has
 * chosen, the start-up default from `settings.json` (`spiMemory`) applies.
 */
export const SPI_MEMORY = storedSwitch({
  key: 'hdlboard.spi.memory',
  startupDefaultOf: (defaults) => defaults.spiMemory,
  inEffect: (choice, startupDefault) => choice ?? startupDefault ?? false,
});

export function useSpiOption(appDefaults: AppDefaults | null): Setting<boolean> {
  return useStoredSetting(SPI_MEMORY, appDefaults);
}
