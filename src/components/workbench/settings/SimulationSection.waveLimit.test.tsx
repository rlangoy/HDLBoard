// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { SettingSlider } from './SettingSlider';
import { SimulationSection } from './SimulationSection';

/** Settings › Simulation › Waveforms: the desktop app's size limit (docs/impl_wave_limit_slider.md). */

// Calling the component outside a render (the wiring test) needs an id without React's dispatcher.
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useId: () => ':r0:' }));

const ignore = () => undefined;
const render = (waveLimitMib?: number) =>
  renderToStaticMarkup(
    <SimulationSection
      recordWaves={{ value: true, onChange: ignore }}
      {...(waveLimitMib !== undefined && { waveLimitMib: { value: waveLimitMib, onChange: ignore } })}
    />,
  );
const slider = (html: string) => html.match(/<input[^>]*type="range"[^>]*>/)?.[0] ?? '';

describe('the waveform size limit', () => {
  test('is not shown without the setting – in the browser', () => {
    expect(render()).not.toContain('type="range"');
    expect(render()).not.toContain('Waveform size limit');
  });

  test('is a slider from 16 to 128 MiB in steps of 16, below the recording switch', () => {
    const html = render(16);
    expect(slider(html)).toMatch(/min="16"/);
    expect(slider(html)).toMatch(/max="128"/);
    expect(slider(html)).toMatch(/step="16"/);
    expect(html.indexOf('Record waveforms')).toBeLessThan(html.indexOf('Waveform size limit'));
  });

  test('shows the value chosen, and says it in words to a screen reader', () => {
    const html = render(48);
    expect(slider(html)).toMatch(/value="48"/);
    expect(slider(html)).toMatch(/aria-valuetext="48 MiB"/);
    expect(html).toMatch(/<output[^>]*>48 MiB<\/output>/);
  });

  test('has its name as label, and its note as description', () => {
    const html = render(16);
    const id = slider(html).match(/ id="([^"]+)"/)?.[1];
    const describedBy = slider(html).match(/aria-describedby="([^"]+)"/)?.[1];
    expect(html).toContain(`<label for="${id}"><strong>Waveform size limit</strong></label>`);
    expect(html).toMatch(new RegExp(`<span id="${describedBy}"[^>]*>Applies the next time you press Start\\. Larger waveforms need more memory\\.</span>`));
  });

  test('shows both ends of its scale', () => {
    expect(render(16)).toMatch(/<span>16 MiB<\/span><span>128 MiB<\/span>/);
  });
});

describe('the slider’s wiring', () => {
  /** The range input's own props, from the element tree SettingSlider renders. */
  function rangeInput(onChange: (mib: number) => void) {
    const tree = SettingSlider({ label: 'L', description: 'D', min: 16, max: 128, step: 16, valueText: String, setting: { value: 16, onChange } });
    const find = (node: unknown): { onChange: (event: { target: { value: string } }) => void } | undefined => {
      if (!isValidElement(node)) return undefined;
      const props = node.props as { type?: string; children?: unknown; onChange?: (event: { target: { value: string } }) => void };
      if (node.type === 'input' && props.type === 'range' && props.onChange) return { onChange: props.onChange };
      return Children.toArray(props.children as ReactNode).map(find).find((found) => found !== undefined);
    };
    return find(tree) ?? expect.fail('no range input');
  }

  test('a value the slider moves to – by mouse or by keyboard – reaches the setting as a number', () => {
    const chosen: number[] = [];
    const input = rangeInput((mib) => chosen.push(mib));
    for (const value of ['32', '128', '16']) input.onChange({ target: { value } });
    expect(chosen).toEqual([32, 128, 16]);
  });
});
