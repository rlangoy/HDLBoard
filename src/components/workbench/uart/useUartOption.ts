// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { AppDefaults } from '../appDefaults';
import type { Setting } from '../settings/settingsSections';
import { storedSwitch, useStoredSetting } from '../useStoredSetting';

/**
 * Settings › Board & I/O › RS232 terminal › *Show the RS232 terminal*
 * (docs/impl_rs232_terminal.md § 4.8). Off by default: the panel is hidden and runs have no
 * serial port. The student's choice is kept in this browser; until there is one, the start-up
 * default from `settings.json` (`rs232Terminal`) applies, and while that file loads it is off.
 */
export const RS232_TERMINAL = storedSwitch({
  key: 'hdlboard.uart.terminal',
  startupDefaultOf: (defaults) => defaults.rs232Terminal,
  inEffect: (choice, startupDefault) => choice ?? startupDefault ?? false,
});

export function useUartOption(appDefaults: AppDefaults | null): Setting<boolean> {
  return useStoredSetting(RS232_TERMINAL, appDefaults);
}
