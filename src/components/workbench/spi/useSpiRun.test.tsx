// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_SPI_PINS } from './spiPinNames';
import { useSpiRun } from './useSpiRun';

const ALL_ON = { run: 1, cs: 'on', sck: 'on', mosi: 'on', miso: 'on' } as const;
const WRITTEN = 0x4a;

/** A run that began with an empty memory, and has written one byte. */
function runWithAWrite(isRunProject = true) {
  const saveBytes = vi.fn<(bytes: Uint8Array) => void>();
  let run: ReturnType<typeof useSpiRun> | undefined;
  function Probe() {
    run = useSpiRun({ enabled: true, pins: DEFAULT_SPI_PINS, problem: undefined, bytes: new Uint8Array(2), projectKey: 1, isRunProject: () => isRunProject, saveBytes });
    return null;
  }
  renderToStaticMarkup(<Probe />);
  if (run === undefined) throw new Error('The probe did not render');
  run.captureRunSettings();
  run.clientHandlers.onPins(ALL_ON);
  run.clientHandlers.onBytes([{ address: 1, value: WRITTEN }]);
  return { run, saveBytes };
}

beforeEach(() => vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout: () => undefined }));
afterEach(() => vi.unstubAllGlobals());

describe('useSpiRun', () => {
  test('a run that ends leaves its bytes to the project', () => {
    const { run, saveBytes } = runWithAWrite();
    run.runEnded();
    expect(saveBytes.mock.calls).toEqual([[Uint8Array.of(0, WRITTEN)]]);
  });

  test('a project saved or left during the run gets what was written so far', () => {
    const { run, saveBytes } = runWithAWrite();
    run.saveRunSoFar();
    expect(saveBytes.mock.calls).toEqual([[Uint8Array.of(0, WRITTEN)]]);
  });

  test('what is saved already is not saved again', () => {
    const { run, saveBytes } = runWithAWrite();
    run.saveRunSoFar();
    run.saveRunSoFar();
    expect(saveBytes).toHaveBeenCalledTimes(1);
  });

  test('a byte written back after that is saved at the end', () => {
    const { run, saveBytes } = runWithAWrite();
    run.saveRunSoFar();
    run.clientHandlers.onBytes([{ address: 1, value: 0 }]);
    run.runEnded();
    expect(saveBytes).toHaveBeenLastCalledWith(new Uint8Array(2));
  });

  test('another project gets nothing', () => {
    const { run, saveBytes } = runWithAWrite(false);
    run.runEnded();
    expect(saveBytes).not.toHaveBeenCalled();
  });
});
