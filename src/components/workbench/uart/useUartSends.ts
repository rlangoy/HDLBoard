// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's one send at a time (docs/impl_rs232_terminal.md § 4.5, D11): what went
 * out, how far it got, and the page's clock for the no-progress warning.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { UartRefusal } from '../hdlClient';
import { isSending, needsClock, startSend, statusLine, withProgress, withRefusal, withRunEnded, type SendState, type StatusLine } from './uartSends';

/** While a send goes out, or its done line shows, the clock ticks this often. */
const TICK_MS = 500;

/** Sends `UART-SEND`; false when nothing could be sent. */
export type SendFrame = (run: number, id: number, bytes: readonly number[]) => boolean;

export interface UartSends {
  /** A send is still going out: Send waits. */
  readonly sending: boolean;
  readonly statusLine: StatusLine | undefined;
  /** Sends `bytes` to `run`, named `label` in the status line; false when they could not go out. */
  readonly start: (run: number, label: string, bytes: readonly number[]) => boolean;
  /** `UART-SENT`. */
  readonly progress: (id: number, count: number) => void;
  /** `UART-REFUSED`. */
  readonly refused: (id: number, reason: UartRefusal) => void;
  /** The run ended: a send still going out is over. */
  readonly runEnded: () => void;
}

export function useUartSends(send: SendFrame): UartSends {
  const [state, setState] = useState<SendState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const nextId = useRef(0);

  // The clock only runs while the status line can change with time alone: each tick renders the
  // Workbench, which owns the terminal.
  const ticking = needsClock(state, now);
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const updates = useMemo(() => ({
    progress: (id: number, count: number) => setState((current) => withProgress(current, id, count, Date.now())),
    refused: (id: number, reason: UartRefusal) => setState((current) => withRefusal(current, id, reason)),
    runEnded: () => setState(withRunEnded),
  }), []);

  const start = (run: number, label: string, bytes: readonly number[]): boolean => {
    const id = ++nextId.current;
    const sentAt = Date.now();
    setNow(sentAt);
    const started = startSend({ id, run, label, length: bytes.length, progressAt: sentAt });
    const sent = send(run, id, bytes);
    setState(sent ? started : withRefusal(started, id, 'idle'));
    return sent;
  };

  return { sending: isSending(state), statusLine: statusLine(state, now), start, ...updates };
}
