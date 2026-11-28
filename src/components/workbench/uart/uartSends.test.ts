// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** One send at a time, and the status line with its no-progress warning (docs/impl_rs232_terminal.md § 4.5). */

import { describe, expect, it } from 'vitest';
import { DONE_LINE_MS, isSending, needsClock, NO_PROGRESS_WARNING_MS, startSend, statusLine, withProgress, withRefusal, withRunEnded, type SendState } from './uartSends';

const T0 = 1_000_000;
const hello = () => startSend({ id: 4, run: 2, label: 'Hello', length: 5, progressAt: T0 });

describe('a send', () => {
  it('goes from sending to done as its count reaches its length', () => {
    let state: SendState | null = hello();
    expect(statusLine(state, T0)).toEqual({ tone: 'info', text: 'Sending "Hello" … 0 of 5 bytes' });
    state = withProgress(state, 4, 3, T0 + 10);
    expect(statusLine(state, T0 + 10)).toEqual({ tone: 'info', text: 'Sending "Hello" … 3 of 5 bytes' });
    state = withProgress(state, 4, 5, T0 + 20);
    expect(isSending(state)).toBe(false);
    expect(statusLine(state, T0 + 20)).toEqual({ tone: 'ok', text: '✓ Sent "Hello" (5 bytes)' });
    expect(statusLine(state, T0 + 20 + DONE_LINE_MS + 1)).toBeUndefined();
  });

  it('ignores news of another send, or a count that does not move', () => {
    const state = withProgress(hello(), 4, 2, T0);
    expect(withProgress(state, 3, 4, T0)).toBe(state);
    expect(withProgress(state, 4, 2, T0)).toBe(state);
  });

  it('says when the server refused it, or the run ended first', () => {
    expect(statusLine(withRefusal(hello(), 4, 'idle'), T0)).toEqual({ tone: 'error', text: '✗ "Hello" was not sent: the simulation was not connected.' });
    expect(statusLine(withRefusal(hello(), 4, 'busy'), T0)?.text).toMatch(/last send was still going out/);
    expect(statusLine(withRunEnded(withProgress(hello(), 4, 3, T0)), T0)).toEqual({ tone: 'error', text: '✗ "Hello": 3 of 5 bytes were sent before the simulation stopped.' });
  });

  it('leaves a finished send alone when the run ends', () => {
    const done = withProgress(hello(), 4, 5, T0);
    expect(withRunEnded(done)).toBe(done);
  });
});

describe('the page clock', () => {
  it('runs while a send goes out and until its done line has gone, then stops', () => {
    const sending = startSend({ id: 1, run: 1, label: 'Hi', length: 2, progressAt: 0 });
    expect(needsClock(null, 0)).toBe(false);
    expect(needsClock(sending, 60_000)).toBe(true);
    const done = withProgress(sending, 1, 2, 1000);
    expect(needsClock(done, 1000 + DONE_LINE_MS)).toBe(true);
    expect(needsClock(done, 1001 + DONE_LINE_MS)).toBe(false);
    expect(needsClock(withRefusal(sending, 1, 'idle'), 0)).toBe(false);
  });
});

describe('the no-progress warning', () => {
  it('comes after 3 s without progress, counting the seconds, and goes with the next progress', () => {
    const state = hello();
    expect(statusLine(state, T0 + NO_PROGRESS_WARNING_MS - 1)?.tone).toBe('info');
    expect(statusLine(state, T0 + NO_PROGRESS_WARNING_MS)).toEqual({
      tone: 'warn',
      text: '⚠ No progress for 3 s — the simulation runs slower than real time, or the connection to the server is slow.',
    });
    expect(statusLine(state, T0 + 15_400)?.text).toMatch(/^⚠ No progress for 15 s/);
    const moved = withProgress(state, 4, 1, T0 + 15_500);
    expect(statusLine(moved, T0 + 15_600)?.tone).toBe('info');
  });
});
