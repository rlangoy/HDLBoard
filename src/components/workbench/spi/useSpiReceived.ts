// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpiByte, SpiState } from './spiFrames';

/** Each drawing renders the Workbench, and a design that writes without pause brings a frame every 20 ms. */
const PAINT_MS = 100;

/** The memory of a run, as it was at one moment. */
export interface SpiSnapshot {
  readonly bytes: Uint8Array;
  /** The addresses the design has changed since Start. */
  readonly marked: ReadonlySet<number>;
  readonly state?: SpiState;
}

/** The run's memory itself, changed in place. */
interface LiveMemory {
  readonly bytes: Uint8Array;
  readonly marked: Set<number>;
  state?: SpiState;
}

const snapshotOf = ({ bytes, marked, state }: LiveMemory): SpiSnapshot => ({ bytes: bytes.slice(), marked: new Set(marked), state });

const writeTo = ({ bytes, marked }: LiveMemory, items: readonly SpiByte[]): void => {
  for (const { address, value } of items) {
    bytes[address] = value;
    marked.add(address);
  }
};

/** What a run has done to the memory: kept here, and drawn at most every 100 ms (docs/impl_spi_memory.md § 3). */
export function useSpiReceived() {
  const [shown, setShown] = useState<SpiSnapshot | undefined>(undefined);
  const live = useRef<LiveMemory | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const actions = useMemo(() => {
    const paint = () => {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (live.current !== undefined) setShown(snapshotOf(live.current));
    };
    /** Ignored without a run: a frame of one that is over. */
    const change = (apply: (memory: LiveMemory) => void) => {
      if (live.current === undefined) return;
      apply(live.current);
      timer.current ??= window.setTimeout(paint, PAINT_MS);
    };
    return {
      /** A run begins with `bytes`. */
      begin: (bytes: Uint8Array) => {
        live.current = { bytes: bytes.slice(), marked: new Set() };
        paint();
      },
      receiveBytes: (items: readonly SpiByte[]) => change((memory) => writeTo(memory, items)),
      receiveState: (state: SpiState) => change((memory) => { memory.state = state; }),
      /** The run's memory as it is now; undefined without one. */
      bytesNow: (): Uint8Array | undefined => live.current?.bytes.slice(),
      /** The run is over: its last memory, drawn at once; undefined when it had none. */
      finish: (): Uint8Array | undefined => {
        paint();
        const bytes = live.current?.bytes;
        live.current = undefined;
        return bytes;
      },
      /** The student edits: what the last run changed is no longer news. */
      unmark: () => setShown((snapshot) => snapshot && { ...snapshot, marked: new Set() }),
      /** Forgets the last run. */
      clear: () => {
        live.current = undefined;
        setShown(undefined);
      },
    };
  }, []);
  return { shown, ...actions };
}
