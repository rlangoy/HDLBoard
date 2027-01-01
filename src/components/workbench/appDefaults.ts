// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The start-up defaults a teacher or host can set in `settings.json`, served next to
 * `index.html` like `boards/boards.json`. A setting the student has changed in Settings
 * wins over the file; the file wins over the built-in default. A missing file is normal;
 * a broken one is logged and the built-in defaults are used.
 *
 *   { "bouncyButtons": false, "designCheck": "simulation", "synthesisToolCheck": true }
 */

import { fetchBoardFile, type FetchedText } from '../../boards/boardCatalog';
import { errorText } from './errorText';
import { isDesignCheckMode } from './simOnly/designCheckMode';
import type { DesignCheckMode } from './simOnly/types';

export interface AppDefaults {
  /** The Pushbuttons panel offers "Bouncy" contacts (on unless the file says otherwise). */
  readonly bouncyButtons: boolean;
  /**
   * Settings › Simulation › Design check (docs/impl_sim_only_warnings.md § 6); only when the
   * file sets it — the built-in default is the setting's own (`DEFAULT_DESIGN_CHECK`).
   */
  readonly designCheck?: DesignCheckMode;
  /**
   * Settings › Simulation › Design check › *Quick check + GHDL check (VHDL)*
   * (docs/impl_sim_only_warnings.md § 7); only when the file sets it — built in, it is off.
   */
  readonly synthesisToolCheck?: boolean;
  /**
   * Settings › General › Top-File › *Suggest the Top-File* (useTopFileHint.ts); only when
   * the file sets it — built in, it is on.
   */
  readonly topFileHint?: boolean;
  /**
   * Settings › Board & I/O › *Show the RS232 terminal* (docs/impl_rs232_terminal.md § 4.8);
   * only when the file sets it — built in, it is off.
   */
  readonly rs232Terminal?: boolean;
  /**
   * Settings › Board & I/O › *Show the SPI memory* (docs/impl_spi_memory.md § 3);
   * only when the file sets it — built in, it is off.
   */
  readonly spiMemory?: boolean;
}

export const BUILT_IN_DEFAULTS: AppDefaults = { bouncyButtons: true };

/** Relative to the page, so every build (dev, GitHub Pages, Docker, Windows app) finds its own copy. */
export const APP_DEFAULTS_FILE = 'settings.json';

export interface ParsedDefaults {
  readonly defaults: AppDefaults;
  readonly warnings: readonly string[];
}

type SettingType = 'boolean' | 'designCheck';

/** Each setting the file may hold, and the type its value must have. A new setting is one more line. */
const SETTING_TYPES: { readonly [K in keyof AppDefaults]-?: SettingType } = {
  bouncyButtons: 'boolean',
  designCheck: 'designCheck',
  synthesisToolCheck: 'boolean',
  topFileHint: 'boolean',
  rs232Terminal: 'boolean',
  spiMemory: 'boolean',
};
const TYPE_TEXT: Readonly<Record<SettingType, string>> = { boolean: 'true or false', designCheck: '"synthesis" or "simulation"' };
const IS_TYPE: Readonly<Record<SettingType, (value: unknown) => boolean>> = {
  boolean: (value) => typeof value === 'boolean',
  designCheck: isDesignCheckMode,
};
const IGNORED_KEYS = new Set(['$schema', '$comment']);
const builtIn = (warning: string): ParsedDefaults => ({ defaults: BUILT_IN_DEFAULTS, warnings: [warning] });
const isSetting = (key: string): key is keyof AppDefaults => Object.prototype.hasOwnProperty.call(SETTING_TYPES, key);

/** The file's settings over the built-in ones; anything unknown or mistyped is a warning, never an error. */
export function parseAppDefaults(text: string): ParsedDefaults {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return builtIn(`${APP_DEFAULTS_FILE} is not valid JSON: ${errorText(error)}.`);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return builtIn(`${APP_DEFAULTS_FILE} must hold an object, such as { "bouncyButtons": true }.`);
  }
  return parseEntries(Object.entries(raw));
}

function parseEntries(entries: readonly [string, unknown][]): ParsedDefaults {
  const warnings: string[] = [];
  const defaults: Record<string, unknown> = { ...BUILT_IN_DEFAULTS };
  for (const [key, value] of entries) {
    if (IGNORED_KEYS.has(key)) continue;
    if (!isSetting(key)) warnings.push(`${APP_DEFAULTS_FILE}: unknown setting "${key}" was ignored.`);
    else if (IS_TYPE[SETTING_TYPES[key]](value)) defaults[key] = value;
    else warnings.push(`${APP_DEFAULTS_FILE}: ${key} must be ${TYPE_TEXT[SETTING_TYPES[key]]}.`);
  }
  return { defaults: defaults as unknown as AppDefaults, warnings };
}

/**
 * The defaults to start with; never throws. Not cached, so an edited file is read on the
 * next start; useAppDefaults.ts reads it once per page load.
 */
export async function loadAppDefaults(fetchText: (url: string) => Promise<FetchedText> = fetchBoardFile): Promise<ParsedDefaults> {
  let fetched: FetchedText;
  try {
    fetched = await fetchText(APP_DEFAULTS_FILE);
  } catch (error) {
    fetched = { kind: 'failed', reason: errorText(error) };
  }
  if (fetched.kind === 'missing') return { defaults: BUILT_IN_DEFAULTS, warnings: [] };
  if (fetched.kind === 'failed') return builtIn(`${APP_DEFAULTS_FILE} could not be loaded: ${fetched.reason}.`);
  if (fetched.text.trim() === '') return builtIn(`${APP_DEFAULTS_FILE} could not be loaded: the file is empty.`);
  // A single-page host (and the dev server) answers a file it does not have with index.html: that is a missing file.
  if (/^\s*<!doctype html|^\s*<html/i.test(fetched.text)) return { defaults: BUILT_IN_DEFAULTS, warnings: [] };
  return parseAppDefaults(fetched.text);
}
