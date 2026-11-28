// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's one send at a time, and the status line under the send row
 * (docs/impl_rs232_terminal.md § 4.5, D11). The no-progress warning is the client-side
 * warning for a slow simulation or a slow connection: it needs only the page's own clock.
 * Pure; `useUartTerminal` keeps the state and the clock.
 */

import type { UartRefusal } from '../hdlClient';

export interface Send {
  readonly id: number;
  /** The run it was sent to (`UART-PINS`'s number). */
  readonly run: number;
  /** How the status line names it: the text typed, shortened. */
  readonly label: string;
  readonly length: number;
  readonly count: number;
  /** When it was sent, or last made progress, in ms of the page's clock. */
  readonly progressAt: number;
}

/** The last send, and how it stands. */
export type SendState =
  | { readonly kind: 'sending'; readonly send: Send }
  | { readonly kind: 'done'; readonly send: Send; readonly at: number }
  | { readonly kind: 'refused'; readonly send: Send; readonly reason: UartRefusal }
  | { readonly kind: 'ended'; readonly send: Send };

/** After this long without progress, the line warns (§ 4.5). */
export const NO_PROGRESS_WARNING_MS = 3000;
/** A finished send's line goes this long after it finished, so an idle panel is quiet. */
export const DONE_LINE_MS = 5000;

const MS_PER_SECOND = 1000;

export const startSend = (send: Omit<Send, 'count'>): SendState => ({ kind: 'sending', send: { ...send, count: 0 } });

/** `UART-SENT`: the send's count moved; complete when it reaches its length. */
export function withProgress(state: SendState | null, id: number, count: number, now: number): SendState | null {
  if (state?.kind !== 'sending' || state.send.id !== id || count <= state.send.count) return state;
  const send = { ...state.send, count, progressAt: now };
  return count >= send.length ? { kind: 'done', send, at: now } : { kind: 'sending', send };
}

/** `UART-REFUSED`: the send was dropped whole. */
export function withRefusal(state: SendState | null, id: number, reason: UartRefusal): SendState | null {
  return state?.kind === 'sending' && state.send.id === id ? { kind: 'refused', send: state.send, reason } : state;
}

/** The run ended (`DONE`, an error, the socket gone, a new run): a send still going out is over. */
export const withRunEnded = (state: SendState | null): SendState | null => (state?.kind === 'sending' ? { kind: 'ended', send: state.send } : state);

export const isSending = (state: SendState | null): boolean => state?.kind === 'sending';

/**
 * Whether the status line can still change with time alone at `now`: while a send goes out (the
 * warning counts up), and until a done line has gone. Then the page's clock can stop.
 */
export const needsClock = (state: SendState | null, now: number): boolean =>
  state?.kind === 'sending' || (state?.kind === 'done' && now - state.at <= DONE_LINE_MS);

export type StatusTone = 'info' | 'ok' | 'warn' | 'error';

export interface StatusLine {
  readonly tone: StatusTone;
  readonly text: string;
}

const REFUSAL_TEXT: Readonly<Record<UartRefusal, string>> = {
  idle: 'the simulation was not connected',
  busy: 'the last send was still going out, or this run has sent all it may',
};

/**
 * The status line for `state` at `now`, or none (§ 4.5). Of what applies, a refusal or a run
 * that ended comes first, then the no-progress warning, then *sending*, then *done*.
 */
export function statusLine(state: SendState | null, now: number): StatusLine | undefined {
  if (state === null) return undefined;
  const { send } = state;
  const quoted = `"${send.label}"`;
  switch (state.kind) {
    case 'refused':
      return { tone: 'error', text: `✗ ${quoted} was not sent: ${REFUSAL_TEXT[state.reason]}.` };
    case 'ended':
      return { tone: 'error', text: `✗ ${quoted}: ${send.count} of ${send.length} bytes were sent before the simulation stopped.` };
    case 'done':
      return now - state.at > DONE_LINE_MS ? undefined : { tone: 'ok', text: `✓ Sent ${quoted} (${send.length} ${send.length === 1 ? 'byte' : 'bytes'})` };
    case 'sending': {
      const quiet = now - send.progressAt;
      if (quiet >= NO_PROGRESS_WARNING_MS) {
        const seconds = Math.floor(quiet / MS_PER_SECOND);
        return { tone: 'warn', text: `⚠ No progress for ${seconds} s — the simulation runs slower than real time, or the connection to the server is slow.` };
      }
      return { tone: 'info', text: `Sending ${quoted} … ${send.count} of ${send.length} bytes` };
    }
  }
}
