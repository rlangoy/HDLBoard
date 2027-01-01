// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI Memory card (docs/spi_memory.md): the connection, the last command, the bytes in the HEX
 * editor's grid, and one line for a hint. It draws what `useSpiMemory` hands it; what must outlive
 * the card lives in the hook. Its height never depends on what it shows.
 */

import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { isEmptyMemory } from '../../../project/spiMemorySettings';
import { Panel, cx } from '../../board';
import { HexGrid } from '../hexEditor/HexGrid';
import type { HexHistories } from '../hexEditor/hexHistories';
import { AddressField, valueText } from '../hexEditor/HexStatusBar';
import { lookingOnly } from '../hexEditor/lookingOnly';
import { formatHex } from '../hexEditor/hexText';
import { useHexEditor } from '../hexEditor/useHexEditor';
import type { UartConnection } from '../uart/UartTerminal';
import { MEMORY_HISTORY } from './memoryHistory';
import { SPI_ADDRESS_DIGITS } from './spiTexts';
import '../hexEditor/HexEditor.css';
import '../uart/UartTerminal.css';
import './SpiMemory.css';

export interface SpiMemoryProps {
  readonly connection: UartConnection;
  /** The newest command; undefined when there is none to tell of. */
  readonly last: string | undefined;
  readonly hint: string | undefined;
  readonly bytes: Uint8Array;
  /** The addresses the design has changed since Start. */
  readonly marked: ReadonlySet<number>;
  /** A simulation is on: the bytes can be looked at, not changed. */
  readonly readOnly: boolean;
  readonly histories: HexHistories;
  readonly onChange: (bytes: Uint8Array) => void;
  readonly headerAction: ReactNode;
}

const CHIP_LINE = '23LC512 · 64 KB · SPI mode 0';
const PRESS_STOP = 'Press Stop to edit';
const CLEARED = 'The memory is cleared. Press Ctrl+Z to get the bytes back.';

export function SpiMemory(props: SpiMemoryProps) {
  const { connection, last, hint, marked, readOnly, headerAction } = props;
  const editing = useMemoryEditing(props);
  const grid = useRef<HTMLDivElement>(null);
  const clear = () => {
    editing.run('clearAll');
    editing.say(CLEARED);
    // The grid takes the keys, so that Ctrl+Z works at once.
    grid.current?.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
  };
  const message = editing.notice || hint;
  return (
    <Panel heading="SPI Memory" accent="spi" className="pb-spi pb-io-panel" headerAction={<div className="pb-io-panel__actions">{headerAction}</div>}>
      <div className="pb-uart__status">
        <span className={`pb-uart__ring pb-uart__ring--${connection.tone}`} aria-hidden="true" />
        <span className="pb-uart__connection" title={connection.tooltip}>{connection.text}</span>
        <span className="pb-uart__line">{CHIP_LINE}</span>
      </div>
      <div className="pb-spi__last">Last: <output>{last ?? '—'}</output></div>
      <div className="pb-spi__bytes" ref={grid}>
        <HexGrid editing={editing} fileName="the SPI memory" marked={marked} addressDigits={SPI_ADDRESS_DIGITS} />
      </div>
      <div className="wb-hexstatus pb-spi__address">
        <AddressField editing={editing} digits={SPI_ADDRESS_DIGITS} />
        <span className="wb-hexstatus__value">{valueText(editing)}</span>
        <button type="button" className="pb-spi__clear" disabled={readOnly || isEmptyMemory(props.bytes)} title={readOnly ? PRESS_STOP : 'Sets every byte to 00'} onClick={clear}>Clear memory</button>
      </div>
      <p className={cx('pb-spi__hint', editing.notice === '' && hint !== undefined && 'is-warning')} role="status" title={message}>{message}</p>
    </Panel>
  );
}

/** The HEX editor's state for the memory. After a run that changed the bytes there are no undo steps. */
function useMemoryEditing({ bytes, hint, readOnly, histories, onChange }: SpiMemoryProps) {
  const text = useMemo(() => (readOnly ? '' : formatHex(bytes)), [bytes, readOnly]);
  const editing = useHexEditor({ fileId: MEMORY_HISTORY, text, bytes, histories, onChange: (_text, next) => onChange(next) });
  // A half-typed byte and a message from before a Start or a Stop do not hold after it, and a new hint is not kept behind a message.
  useEffect(() => editing.select(editing.selection), [readOnly, hint]);
  return readOnly ? lookingOnly(editing, PRESS_STOP) : editing;
}
