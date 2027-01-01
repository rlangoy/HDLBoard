// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useMemo, useState, type ReactNode } from 'react';
import { FileNameButton, type FileMenuProps } from '../FileMenu';
import type { VhdlFile } from '../files';
import { FILL_LABEL, STOP_TO_FILL, type ChipFill } from './chipFill';
import { HexGrid } from './HexGrid';
import { HexStatusBar } from './HexStatusBar';
import { readHex } from './hexText';
import { HexToolbar } from './HexToolbar';
import { packageFileName } from './memoryPackage';
import { PastePackageDialog } from './PastePackageDialog';
import { PasteVerilogDialog } from './PasteVerilogDialog';
import { ShrinkDialog } from './ShrinkDialog';
import { UnreadableHex } from './UnreadableHex';
import { useGenerateHdl, type GenerateHdl } from './useGenerateHdl';
import { useHexEditor } from './useHexEditor';
import type { GridColumn } from './keyCommands';
import type { HexHistories } from './hexHistories';
import { packageState, type MemoryPackages } from './useMemoryPackages';
import './HexEditor.css';

export interface HexEditorProps {
  readonly file: VhdlFile;
  readonly fileMenu: FileMenuProps;
  readonly histories: HexHistories;
  readonly packages: MemoryPackages;
  /** Copies the bytes into the SPI memory. */
  readonly chip: ChipFill;
  readonly onChange: (content: string) => void;
}

/**
 * The editor of a memory file (docs/impl_hex_editor.md), in place of the code panes. The file's
 * text stays the one truth: it is read into bytes here, and written only when a byte changes.
 */
export function HexEditor(props: HexEditorProps) {
  const { file, onChange } = props;
  const reading = useMemo(() => readHex(file.content), [file.content]);
  // Once shown as text it stays so until asked: the grid must not take over in the middle of a correction.
  const [asText, setAsText] = useState(reading.kind !== 'bytes');
  if (reading.kind === 'bytes' && !asText) return <BytesEditor {...props} bytes={reading.bytes} />;
  const changeText = (text: string) => {
    setAsText(true);
    onChange(text);
  };
  return (
    <div className="wb-hex">
      <HexHeader {...props} summary="Not RAW HEX" />
      <UnreadableHex fileName={file.name} text={file.content} reading={reading} onChange={changeText} onShowBytes={() => setAsText(false)} />
    </div>
  );
}

const HINTS: Readonly<Record<GridColumn, string>> = {
  hex: 'Click a byte and type two hex digits, or click in the ASCII column to type text.',
  ascii: 'Type text: each character is one byte.',
};

function BytesEditor(props: HexEditorProps & { readonly bytes: Uint8Array }) {
  const { file, bytes, histories, packages, chip, onChange } = props;
  const editing = useHexEditor({ fileId: file.id, text: file.content, bytes, histories, onChange });
  const generate = useGenerateHdl({ fileName: file.name, bytes, packages, say: editing.say });
  const fillChip = chip.canFill ? () => editing.say(chip.fill(file, bytes)) : undefined;
  const isOutdated = useMemo(
    () => bytes.length > 0 && packageState(packages.files, file.name, bytes) === 'outdated',
    [packages.files, file.name, bytes],
  );
  return (
    <div className="wb-hex">
      <HexHeader {...props} summary={`RAW HEX · ${bytes.length} ${bytes.length === 1 ? 'byte' : 'bytes'}`}>
        <HexToolbar fileName={file.name} editing={editing} generate={generate} onFillChip={fillChip} />
      </HexHeader>
      <HexGrid editing={editing} fileName={file.name} />
      {/* Below the grid: it comes while typing, and must not move the bytes. */}
      {isOutdated && <OutdatedPackage name={packageFileName(file.name)} onUpdate={() => editing.say(packages.save(file.name, bytes).notice)} />}
      {chip.isOutdated(file.id, bytes) && <UnfilledChip onFill={fillChip} />}
      <p className="wb-hex__notice" role="status">
        {editing.notice || HINTS[editing.column]}
      </p>
      <HexStatusBar editing={editing} />
      {editing.pendingSize !== null && <ShrinkDialog fileName={file.name} from={bytes.length} to={editing.pendingSize} onConfirm={editing.confirmSize} onCancel={editing.cancelSize} />}
      <PasteHelpDialog fileName={file.name} generate={generate} />
    </div>
  );
}

function PasteHelpDialog({ fileName, generate: { help, closeHelp } }: { fileName: string; generate: GenerateHdl }) {
  if (help === null) return null;
  if (help.kind === 'package') return <PastePackageDialog fileName={fileName} before={help.before} onClose={closeHelp} />;
  return <PasteVerilogDialog fileName={fileName} code={help.code} isCopied={help.isCopied} onClose={closeHelp} />;
}

function HexHeader({ file, fileMenu, summary, children }: HexEditorProps & { readonly summary: string; readonly children?: ReactNode }) {
  const row = fileMenu.rows.find((candidate) => candidate.id === file.id);
  return (
    <div className="wb-panehead is-plain wb-hexhead">
      {row ? <FileNameButton row={row} menu={fileMenu} /> : <span className="wb-filename__text">{file.name}</span>}
      <span className="wb-hexhead__summary">{summary}</span>
      <span className="wb-panehead__spacer" />
      {children}
    </div>
  );
}

function OutdatedPackage({ name, onUpdate }: { name: string; onUpdate: () => void }) {
  return (
    <p className="wb-split__note" role="note">
      {name} is out of date: it still has the old bytes.
      <button type="button" onClick={onUpdate}>
        Update
      </button>
    </p>
  );
}

/** The file filled the SPI memory and was changed after it: a Start would still use the old bytes. */
function UnfilledChip({ onFill }: { onFill: (() => void) | undefined }) {
  return (
    <p className="wb-split__note" role="note">
      Your changes are not in the SPI memory yet.
      <button type="button" disabled={!onFill} title={onFill ? undefined : STOP_TO_FILL} onClick={onFill}>
        {FILL_LABEL}
      </button>
    </p>
  );
}
