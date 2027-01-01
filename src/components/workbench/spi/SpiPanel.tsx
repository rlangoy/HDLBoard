// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useState } from 'react';
import { CollapsedPanelButton, SpiPanelMenu } from '../GroupedIoPanel';
import type { HexHistories } from '../hexEditor/hexHistories';
import type { SimStatus } from '../SimulationCard';
import { sameSpiPins, SPI_ROLES, type SpiPins, type TakenPorts } from './spiPinNames';
import { hintText, lastCommandText, spiConnectionOf } from './spiTexts';
import { SpiMemory } from './SpiMemory';
import { SpiPinsDialog } from './SpiPinsDialog';
import type { SpiSnapshot } from './useSpiReceived';
import type { SpiRun } from './useSpiRun';

export interface SpiPanelProps {
  /** The pins the next Start connects, and why they cannot be used. */
  readonly pins: SpiPins;
  readonly problem: string | undefined;
  readonly taken: TakenPorts;
  readonly status: SimStatus;
  readonly run: SpiRun;
  /** The last run's memory. */
  readonly shown: SpiSnapshot | undefined;
  /** The project's bytes. */
  readonly savedBytes: Uint8Array;
  readonly histories: HexHistories;
  /** Another one for each project, and each time the memory is filled: the card then begins at address 0000. */
  readonly cardKey: string;
  readonly onEdit: (bytes: Uint8Array) => void;
  readonly onNamePins: (pins: SpiPins) => void;
}

const NOTHING_MARKED: ReadonlySet<number> = new Set();

/** The SPI memory on the board: its card or the collapsed button, and the signals dialog. */
export function SpiPanel({ pins, taken, onNamePins, ...card }: SpiPanelProps) {
  const [isCollapsed, setCollapsed] = useState(false);
  const [isNaming, setNaming] = useState(false);
  const applyPins = (next: SpiPins) => {
    onNamePins(next);
    setNaming(false);
  };
  return (
    <>
      {isCollapsed
        ? <CollapsedPanelButton kind="spi" label="SPI Memory" onExpand={() => setCollapsed(false)} />
        : <MemoryCard {...card} pins={pins} onSignals={() => setNaming(true)} onCollapse={() => setCollapsed(true)} />}
      {isNaming && <SpiPinsDialog pins={pins} taken={taken} onCancel={() => setNaming(false)} onApply={applyPins} />}
    </>
  );
}

interface MemoryCardProps extends Omit<SpiPanelProps, 'taken' | 'onNamePins'> {
  readonly onSignals: () => void;
  readonly onCollapse: () => void;
}

/** While stopped the card shows the project's bytes, which can be edited; during a run, the run's. */
function MemoryCard(props: MemoryCardProps) {
  const { pins, problem, status, run, shown, savedBytes, histories, cardKey, onEdit } = props;
  const isStopped = status === 'stopped';
  const { state, marked, bytes } = shown ?? { bytes: savedBytes, marked: NOTHING_MARKED, state: undefined };
  const runPins = run.request.kind === 'on' ? run.request.pins : pins;
  const connectedPins = isStopped ? pins : runPins;
  return (
    <SpiMemory
      key={cardKey}
      connection={spiConnectionOf({ status, request: run.request, pins: run.pins, problem, pinsChanged: !sameSpiPins(connectedPins, pins) })}
      last={lastCommandText(state)}
      hint={hintText(state, runPins)}
      bytes={isStopped ? savedBytes : bytes}
      marked={marked}
      readOnly={!isStopped}
      histories={histories}
      onChange={onEdit}
      headerAction={<SpiPanelMenu pins={SPI_ROLES.map((role) => connectedPins[role])} onSignals={props.onSignals} onCollapse={props.onCollapse} />}
    />
  );
}
