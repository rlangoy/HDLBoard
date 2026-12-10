// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useId, type ReactNode } from 'react';
import type { Setting } from './settingsSections';

export interface SettingSliderProps {
  label: string;
  description: ReactNode;
  min: number;
  max: number;
  step: number;
  /** The value as it is shown beside the label and read out by a screen reader, e.g. `32 MiB`. */
  valueText: (value: number) => string;
  setting: Setting<number>;
}

/**
 * A setting chosen from a range: a native slider, so the arrow keys, Home and End, and the
 * screen reader's own reading of it work as everywhere else; its name, the value chosen, and
 * what it does.
 */
export function SettingSlider({ label, description, min, max, step, valueText, setting }: SettingSliderProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const shown = valueText(setting.value);
  return (
    <div className="wb-settings-slider">
      <div className="wb-settings-slider__head">
        <label htmlFor={id}>
          <strong>{label}</strong>
        </label>
        <output htmlFor={id} className="wb-settings-slider__value">
          {shown}
        </output>
      </div>
      <input
        id={id}
        type="range"
        className="wb-settings-slider__input"
        min={min}
        max={max}
        step={step}
        value={setting.value}
        aria-valuetext={shown}
        aria-describedby={noteId}
        onChange={(event) => setting.onChange(Number(event.target.value))}
      />
      <div className="wb-settings-slider__scale" aria-hidden="true">
        <span>{valueText(min)}</span>
        <span>{valueText(max)}</span>
      </div>
      <span id={noteId} className="wb-settings__note">
        {description}
      </span>
    </div>
  );
}
