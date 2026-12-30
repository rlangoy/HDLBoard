// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { ReactNode } from 'react';
import { copyText } from '../clipboard';
import { downloadBlob } from '../download';
import { CodeIcon, DownloadIcon, RedoIcon, UndoIcon } from '../icons';
import { vhdlLoadCode, verilogLoadCode } from './hdlSnippets';
import { formatHex } from './hexText';
import { HexMenu, type HexMenuItem } from './HexMenu';
import { formatIntelHex } from './intelHex';
import type { HexEditing } from './useHexEditor';
import type { MemoryPackages } from './useMemoryPackages';

const SIMULATION_ONLY = 'Works in simulation only';
const SIMULATION_AND_FPGA = 'Works in simulation and on the FPGA';

export interface HexToolbarProps {
  readonly fileName: string;
  readonly editing: HexEditing;
  readonly packages: MemoryPackages;
}

const downloadText = (text: string, name: string) => downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), name);

function exportItems({ fileName, editing }: HexToolbarProps): HexMenuItem[] {
  const intelName = `${fileName.replace(/\.hex$/i, '')}_intel.hex`;
  return [
    { label: 'RAW HEX', detail: 'One byte per line, as HDLBoard reads it', onChoose: () => downloadText(formatHex(editing.bytes), fileName) },
    { label: 'Intel HEX', detail: 'For Quartus memory blocks and programmers', onChoose: () => downloadText(formatIntelHex(editing.bytes), intelName) },
  ];
}

function hdlItems({ fileName, editing, packages }: HexToolbarProps): HexMenuItem[] {
  const { bytes, say } = editing;
  const copy = (code: string, where: string) => async () => {
    say((await copyText(code)) ? `Copied. Paste it ${where}.` : 'The code could not be copied: the browser did not allow it.');
  };
  return [
    {
      label: 'Copy VHDL load_hex function',
      detail: SIMULATION_ONLY,
      onChoose: copy(vhdlLoadCode(fileName, bytes.length), 'between “architecture … is” and “begin”'),
    },
    {
      label: 'Copy Verilog $readmemh code',
      detail: SIMULATION_AND_FPGA,
      onChoose: copy(verilogLoadCode(fileName, bytes.length), 'inside your module, after its ports'),
    },
    { label: 'Create VHDL memory package', detail: SIMULATION_AND_FPGA, onChoose: () => say(packages.save(fileName, bytes)) },
  ];
}

/** Undo, redo, Export and Generate HDL, at the right end of the HEX editor's header. */
export function HexToolbar(props: HexToolbarProps) {
  const { editing } = props;
  const isEmpty = editing.bytes.length === 0;
  return (
    <>
      <HistoryButton label="Undo" keys="Ctrl+Z" disabled={!editing.canUndo} onClick={() => editing.run('undo')}>
        <UndoIcon aria-hidden="true" />
      </HistoryButton>
      <HistoryButton label="Redo" keys="Ctrl+Y" disabled={!editing.canRedo} onClick={() => editing.run('redo')}>
        <RedoIcon aria-hidden="true" />
      </HistoryButton>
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
