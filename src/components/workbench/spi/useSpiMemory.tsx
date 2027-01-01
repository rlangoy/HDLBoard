// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The page side of the SPI memory (docs/impl_spi_memory.md § 3): the project's bytes and pin names,
 * what the last Start asked for, and what the run has done to the bytes. It lives in
 * `Workbench.tsx`, not in the card, so collapsing, hiding or dragging the card loses nothing.
 */

import { useMemo, useState, type ReactNode } from 'react';
import { bytesOfRows, rowsOfBytes } from '../../../project/spiMemorySettings';
import type { SpiDisplaySettings } from '../../../project/types';
import { HexHistories } from '../hexEditor/hexHistories';
import type { SimStatus } from '../SimulationCard';
import type { SpiClientHandlers, SpiRunSettings } from './spiFrames';
import { DEFAULT_SPI_PINS, firstPinProblem, SPI_ROLES, spiPinProblems, type SpiPins, type TakenPorts } from './spiPinNames';
import { SpiPanel } from './SpiPanel';
import { recordFill } from './memoryHistory';
import { useSpiRun } from './useSpiRun';

export interface SpiMemoryOptions {
  /** Settings › *Show the SPI memory*. */
  readonly enabled: boolean;
  /** The project's `displaySettings.spiMemory`. */
  readonly settings: SpiDisplaySettings | undefined;
  /** Changes the open project's settings, as they are when the change is made. */
  readonly changeSettings: (change: (current: SpiDisplaySettings) => SpiDisplaySettings) => void;
  readonly taken: TakenPorts;
  readonly status: SimStatus;
  /** Another one for each project opened. */
  readonly projectKey: number;
  /** Whether the open project is still the one the last run was started from. */
  readonly isRunProject: () => boolean;
}

export interface SpiMemoryPanel {
  /** The board's card, collapsed or not; undefined while the setting is off. */
  readonly panel: ReactNode | undefined;
  /** What a Start sends (`SPI`); it also records what the run asked for. */
  readonly captureRunSettings: () => SpiRunSettings;
  /** The memory's frames, for the client (made once). */
  readonly clientHandlers: SpiClientHandlers;
  /** The run ended: the bytes its design left become the project's. */
  readonly runEnded: () => void;
  /** The project is about to be saved or left: what its run has written so far becomes the project's, rendered on return. */
  readonly saveRunSoFar: () => void;
  /** The pins the next Start connects. */
  readonly pins: SpiPins;
  /** The project's bytes: those the next Start begins with. */
  readonly bytes: Uint8Array;
  /** Replaces all the bytes, as one undo step of the card. Only while stopped: a run brings its own bytes at its end. */
  readonly fill: (bytes: Uint8Array) => void;
}

const pinsOf = ({ cs, sck, mosi, miso }: SpiDisplaySettings): SpiPins => ({
  cs: cs ?? DEFAULT_SPI_PINS.cs,
  sck: sck ?? DEFAULT_SPI_PINS.sck,
  mosi: mosi ?? DEFAULT_SPI_PINS.mosi,
  miso: miso ?? DEFAULT_SPI_PINS.miso,
});

/** Nothing for an empty memory, so an unused one saves nothing. */
const savedBytesOf = (rows: SpiDisplaySettings['bytes'] = {}): Pick<SpiDisplaySettings, 'bytes'> => (Object.keys(rows).length > 0 ? { bytes: rows } : {});

/** The names that are not the default ones. */
const savedPinsOf = (pins: SpiPins): SpiDisplaySettings =>
  Object.fromEntries(SPI_ROLES.filter((role) => pins[role] !== DEFAULT_SPI_PINS[role]).map((role) => [role, pins[role]]));

/** The pin names stay as the project file has them, so undoing an edit leaves nothing to save. */
const withBytes = (bytes: Uint8Array) => ({ bytes: _previous, ...names }: SpiDisplaySettings): SpiDisplaySettings => ({ ...names, ...savedBytesOf(rowsOfBytes(bytes)) });

export function useSpiMemory(options: SpiMemoryOptions): SpiMemoryPanel {
  const { enabled, settings, changeSettings, taken, status, projectKey, isRunProject } = options;
  const pins = pinsOf(settings ?? {});
  const problem = firstPinProblem(spiPinProblems(pins, taken));
  const savedBytes = useMemo(() => bytesOfRows(settings?.bytes), [settings?.bytes]);
  // Undo belongs to one project's memory.
  const histories = useMemo(() => new HexHistories(), [projectKey]);
  const saveBytes = (bytes: Uint8Array) => changeSettings(withBytes(bytes));
  const saveRunBytes = (bytes: Uint8Array) => {
    histories.forgetAll();
    saveBytes(bytes);
  };
  const { run, shown, unmark, forgetBytes, ...actions } = useSpiRun({ enabled, pins, problem, bytes: savedBytes, projectKey, isRunProject, saveBytes: saveRunBytes });

  const [fills, setFills] = useState(0);

  const edit = (bytes: Uint8Array) => {
    unmark();
    saveBytes(bytes);
  };
  const fill = (bytes: Uint8Array) => {
    forgetBytes();
    recordFill(histories, savedBytes, bytes);
    saveBytes(bytes);
    setFills((count) => count + 1);
  };
  const namePins = (next: SpiPins) => changeSettings((current) => ({ ...savedPinsOf(next), ...savedBytesOf(current.bytes) }));
  const panel = enabled
    ? <SpiPanel {...{ pins, taken, problem, status, run, shown, savedBytes, histories }} cardKey={`${projectKey}-${fills}`} onEdit={edit} onNamePins={namePins} />
    : undefined;
  return { panel, pins, bytes: savedBytes, fill, ...actions };
}
