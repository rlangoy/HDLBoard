// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { ReactNode } from 'react';
import { downloadBlob } from '../download';
import { CodeIcon, DownloadIcon, MemoryChipIcon, RedoIcon, UndoIcon } from '../icons';
import { FILL_LABEL, STOP_TO_FILL } from './chipFill';
import { formatHex } from './hexText';
import { HexMenu, type HexMenuItem } from './HexMenu';
import { formatIntelHex } from './intelHex';
import type { HexEditing } from './useHexEditor';
import type { GenerateHdl } from './useGenerateHdl';

const SIMULATION_AND_FPGA = 'Works in simulation and on the FPGA';
const FILL_DETAIL = 'Copies these bytes into the SPI memory on the board, from address 0000. The rest becomes 00.';

export interface HexToolbarProps {
  readonly fileName: string;
  readonly editing: HexEditing;
  readonly generate: GenerateHdl;
  /** Undefined while a simulation is on. */
  readonly onFillChip: (() => void) | undefined;
}

const downloadText = (text: string, name: string) => downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), name);

function exportItems({ fileName, editing }: HexToolbarProps): HexMenuItem[] {
  const intelName = `${fileName.replace(/\.hex$/i, '')}_intel.hex`;
  return [
    { label: 'RAW HEX', detail: 'One byte per line, as HDLBoard reads it', onChoose: () => downloadText(formatHex(editing.bytes), fileName) },
    { label: 'Intel HEX', detail: 'For Quartus memory blocks and programmers', onChoose: () => downloadText(formatIntelHex(editing.bytes), intelName) },
  ];
}

function hdlItems({ generate }: HexToolbarProps): HexMenuItem[] {
  return [
    { label: 'Create VHDL memory package', detail: SIMULATION_AND_FPGA, onChoose: generate.createPackage },
    { label: 'Copy Verilog $readmemh code', detail: SIMULATION_AND_FPGA, onChoose: () => void generate.copyVerilog() },
  ];
}

/** Undo, redo, Fill SPI memory, Export and Generate HDL, at the right end of the HEX editor's header. */
export function HexToolbar(props: HexToolbarProps) {
  const { editing, onFillChip } = props;
  const isEmpty = editing.bytes.length === 0;
  return (
    <>
      <HistoryButton label="Undo" keys="Ctrl+Z" disabled={!editing.canUndo} onClick={() => editing.run('undo')}>
        <UndoIcon aria-hidden="true" />
      </HistoryButton>
      <HistoryButton label="Redo" keys="Ctrl+Y" disabled={!editing.canRedo} onClick={() => editing.run('redo')}>
        <RedoIcon aria-hidden="true" />
      </HistoryButton>
      <button type="button" className="wb-hexhead__button" aria-label={FILL_LABEL} title={onFillChip ? FILL_DETAIL : STOP_TO_FILL} disabled={isEmpty || !onFillChip} onClick={onFillChip}>
        <MemoryChipIcon aria-hidden="true" />
        <span className="wb-hexhead__label">{FILL_LABEL}</span>
      </button>
      <HexMenu label="Export" icon={<DownloadIcon aria-hidden="true" />} items={exportItems(props)} disabled={isEmpty} />
      <HexMenu label="Generate HDL" icon={<CodeIcon aria-hidden="true" />} items={hdlItems(props)} disabled={isEmpty} primary />
    </>
  );
}

interface HistoryButtonProps {
  readonly label: string;
  readonly keys: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

function HistoryButton({ label, keys, disabled, onClick, children }: HistoryButtonProps) {
  return (
    <button type="button" className="wb-hexhead__button is-icon" aria-label={label} title={`${label} (${keys})`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
