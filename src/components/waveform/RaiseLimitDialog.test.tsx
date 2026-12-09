// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { RAISE_LIMIT_TEXT, RaiseLimitDialog } from './RaiseLimitDialog';
import { MODAL_SELECTOR, modalOpen, questionFor, stillAsked, type QuestionState } from './useRaiseLimitQuestion';
import { MIB } from './waveLimit';

const nothing = () => undefined;
const html = renderToStaticMarkup(<RaiseLimitDialog limitBytes={16 * MIB} offerMib={32} onRaise={nothing} onClose={nothing} />);
const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the raise-limit question (docs/impl_wave_limit_question.md)', () => {
  test('says why the run stopped and offers the next value', () => {
    expect(text).toContain(RAISE_LIMIT_TEXT.title);
    expect(text).toContain('The simulation was stopped because its waveform passed the 16 MiB limit.');
    expect(text).toContain('Raise the limit to 32 MiB?');
    expect(text).toContain('std.env.stop;');
    expect(text).toContain('$finish;');
  });

  test('has Not now, focused first, and Raise to 32 MiB', () => {
    expect(html).toMatch(/<button[^>]*autofocus[^>]*>Not now<\/button>/i);
    expect(html).toMatch(/<button[^>]*>Raise to 32 MiB<\/button>/);
    expect(html).not.toMatch(/<button[^>]*autofocus[^>]*>Raise/i);
  });

  test('is a modal described by its text', () => {
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-describedby="wv-raise-limit-text"');
    expect(html).toContain('id="wv-raise-limit-text"');
  });

  test('the console line after raising names the new limit', () => {
    expect(RAISE_LIMIT_TEXT.raised('32 MiB')).toBe('Waveform size limit set to 32 MiB. Press Start to run the testbench again.');
  });
});

describe('whether to ask', () => {
  const asks: QuestionState = { desktop: true, sliderMib: 16, declined: false, modalOpen: false };

  test('asks in the desktop app, with the next value', () => {
    expect(questionFor(16 * MIB, asks)).toBe(32);
  });

  test('each condition alone turns the question off', () => {
    expect(questionFor(16 * MIB, { ...asks, desktop: false })).toBeNull();
    expect(questionFor(16 * MIB, { ...asks, declined: true })).toBeNull();
    expect(questionFor(16 * MIB, { ...asks, modalOpen: true })).toBeNull();
    expect(questionFor(16 * MIB, { ...asks, sliderMib: 32 })).toBeNull();
    expect(questionFor(128 * MIB, { ...asks, sliderMib: 128 })).toBeNull();
  });

  test('an open question holds while its project is open and the slider is not past its limit', () => {
    const asked = { limitBytes: 16 * MIB, offerMib: 32, projectKey: '1' };
    expect(stillAsked(asked, '1', 16)).toBe(asked);
    expect(stillAsked(asked, '2', 16)).toBeNull();
    expect(stillAsked(asked, '1', 32)).toBeNull();
    expect(stillAsked(null, '1', 16)).toBeNull();
  });

  test('another modal is the shared Dialog or a native dialog opened with showModal()', () => {
    expect(MODAL_SELECTOR).toBe('[role="dialog"][aria-modal="true"], dialog:modal');
    const asked: string[] = [];
    const root = (found: boolean) => ({
      querySelector: (selector: string) => {
        asked.push(selector);
        return found ? ({} as Element) : null;
      },
    });
    expect(modalOpen(root(true))).toBe(true);
    expect(modalOpen(root(false))).toBe(false);
    expect(asked).toEqual([MODAL_SELECTOR, MODAL_SELECTOR]);
  });
});
