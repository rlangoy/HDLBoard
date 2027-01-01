// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { sameBytes } from '../hexEditor/byteEdits';
import type { SpiClientHandlers, SpiPinsFrame, SpiRunSettings } from './spiFrames';
import { SPI_ROLES, type SpiPins } from './spiPinNames';
import type { SpiRequest } from './spiTexts';
import { useSpiReceived } from './useSpiReceived';

/** What the next Start uses, and where the run's bytes go. */
export interface SpiRunOptions {
  readonly enabled: boolean;
  readonly pins: SpiPins;
  /** Why the pins cannot be used as named. */
  readonly problem: string | undefined;
  readonly bytes: Uint8Array;
  readonly projectKey: number;
  /** Whether the open project is still the one the last run was started from. */
  readonly isRunProject: () => boolean;
  readonly saveBytes: (bytes: Uint8Array) => void;
}

/** What the page knows of the last run. */
export interface SpiRun {
  readonly projectKey?: number;
  readonly request: SpiRequest;
  readonly pins?: SpiPinsFrame;
}

const NO_RUN: SpiRun = { request: { kind: 'off' } };

function requestOf({ enabled, pins, problem }: SpiRunOptions): SpiRequest {
  if (!enabled) return { kind: 'off' };
  return problem === undefined ? { kind: 'on', pins } : { kind: 'invalid', problem };
}

function runSettingsOf(options: SpiRunOptions): SpiRunSettings {
  const { bytes, pins, problem } = options;
  return { enabled: requestOf(options).kind === 'on', bytes, ...(problem === undefined ? { pins } : {}) };
}

/** The last run: what it asked for, what came of it, and its bytes going back to the project (docs/impl_spi_memory.md § 3). */
export function useSpiRun(options: SpiRunOptions) {
  const [run, setRun] = useState<SpiRun>(NO_RUN);
  const { shown, unmark, begin, receiveBytes, receiveState, bytesNow, finish, clear } = useSpiReceived();
  // Read by functions the Workbench made long before.
  const latest = useRef(options);
  latest.current = options;
  /** The project's bytes as the run has them: those it began with, or last saved. */
  const projectBytes = useRef(options.bytes);

  const actions = useMemo(() => {
    const clientHandlers: SpiClientHandlers = {
      onPins: (pins) => {
        if (SPI_ROLES.every((role) => pins[role] === 'on')) begin(projectBytes.current);
        setRun((state) => ({ ...state, pins }));
      },
      onBytes: receiveBytes,
      onState: receiveState,
      onUnsupported: () => setRun((state) => ({ ...state, request: { kind: 'unsupported' } })),
    };
    const captureRunSettings = (): SpiRunSettings => {
      const { bytes, projectKey } = latest.current;
      clear();
      projectBytes.current = bytes;
      setRun({ projectKey, request: requestOf(latest.current) });
      return runSettingsOf(latest.current);
    };
    const saveChanged = (bytes: Uint8Array | undefined) => {
      const isChanged = bytes !== undefined && !sameBytes(bytes, projectBytes.current);
      if (!isChanged || !latest.current.isRunProject()) return;
      projectBytes.current = bytes;
      latest.current.saveBytes(bytes);
    };
    const runEnded = () => saveChanged(finish());
    /** Rendered when it returns, so what follows works with the project that has the bytes. */
    const saveRunSoFar = () => flushSync(() => saveChanged(bytesNow()));
    return { clientHandlers, captureRunSettings, runEnded, saveRunSoFar };
  }, [begin, receiveBytes, receiveState, bytesNow, finish, clear]);

  // Nothing of a run shows in another project.
  const isOwnRun = run.projectKey === options.projectKey;
  return { ...actions, unmark, forgetBytes: clear, run: isOwnRun ? run : NO_RUN, shown: isOwnRun ? shown : undefined };
}
