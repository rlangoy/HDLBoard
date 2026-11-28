// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What the RS232 terminal has received (docs/impl_rs232_terminal.md § 4.3), and the byte marked
 * in the Both view's table. Received items are drawn at most every 100 ms.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { UartItem } from './uartItems';
import type { ByteSelection } from './uartTable';
import { EMPTY_TRANSCRIPT, withReceived, withRunStart, type Transcript } from './uartTranscript';

/**
 * Received items are drawn at most this often: each drawing renders the Workbench, and a design
 * that sends without pause brings a frame every output poll (20 ms).
 */
const PAINT_MS = 100;

export interface UartReceived {
  readonly transcript: Transcript;
  readonly selection: ByteSelection | undefined;
  readonly select: (selection: ByteSelection) => void;
  /** Items from `UART-RECV`: drawn with the next paint. */
  readonly receive: (items: readonly UartItem[]) => void;
  /** A new run: what came before goes above its separator. */
  readonly startRun: () => void;
  /** *Clear receive*: the items, the counters and the marked byte. */
  readonly clear: () => void;
}

export function useUartReceived(): UartReceived {
  const [transcript, setTranscript] = useState<Transcript>(EMPTY_TRANSCRIPT);
  const [selection, setSelection] = useState<ByteSelection | undefined>(undefined);
  const waiting = useRef<{ items: UartItem[]; timer?: number }>({ items: [] });
  useEffect(() => () => window.clearTimeout(waiting.current.timer), []);

  const actions = useMemo(() => {
    const paint = () => {
      const { items, timer } = waiting.current;
      window.clearTimeout(timer);
      waiting.current = { items: [] };
      if (items.length > 0) setTranscript((current) => withReceived(current, items));
    };
    return {
      receive: (items: readonly UartItem[]) => {
        waiting.current.items.push(...items);
        waiting.current.timer ??= window.setTimeout(paint, PAINT_MS);
      },
      startRun: () => {
        paint();
        setTranscript(withRunStart);
      },
      clear: () => {
        waiting.current.items = [];
        setTranscript(EMPTY_TRANSCRIPT);
        setSelection(undefined);
      },
    };
  }, []);

  return { transcript, selection, select: setSelection, ...actions };
}
