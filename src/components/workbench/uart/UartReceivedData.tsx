// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The received data, in the view the switch chose (docs/impl_rs232_terminal.md § 4.3): ASCII
 * as text, HEX as byte values, Both as a hex editor's table. Each view is one pane of a fixed
 * height that scrolls: it follows new data while the student is at the bottom, and offers
 * *New data* when they have scrolled up to read.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cx } from '../../board';
import type { UartView } from '../../../project/types';
import { UartByteTable } from './UartByteTable';
import { MarkLine } from './UartMarkLine';
import { tableRows, type ByteSelection } from './uartTable';
import { asciiPieces, hexPieces, type AsciiPiece, type HexPiece, type Transcript } from './uartTranscript';
import { FRAMING_HINT, UNKNOWN_HINT } from './uartTexts';

/** Scrolled this close to the end counts as at the bottom. */
const NEAR_BOTTOM_PX = 4;
// As GroupedIoPanel: a layout effect in the browser, a plain one when rendered to markup (the tests).
const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export interface UartReceivedDataProps {
  readonly view: UartView;
  readonly transcript: Transcript;
  /** What the pane says while it is empty. */
  readonly emptyText: string;
  readonly tx: string;
  readonly selection: ByteSelection | undefined;
  readonly onSelect: (selection: ByteSelection) => void;
}

type ViewProps = Omit<UartReceivedDataProps, 'view'>;

// Memoised: the Workbench, which owns the terminal's state, renders for many other reasons.
export const UartReceivedData = memo(function UartReceivedData({ view, ...props }: UartReceivedDataProps) {
  if (view === 'ascii') return <AsciiView {...props} />;
  if (view === 'hex') return <HexView {...props} />;
  return <TableView {...props} />;
});

function AsciiView({ transcript, emptyText, tx }: ViewProps) {
  return (
    <Pane title="ASCII" icon="T" tx={tx} items={transcript.items} emptyText={emptyText}>
      <span className="pb-uart__text">{asciiPieces(transcript.items).map(asciiNode)}</span>
    </Pane>
  );
}

function HexView({ transcript, emptyText, tx }: ViewProps) {
  return (
    <Pane title="HEX" icon="⁘" tx={tx} items={transcript.items} emptyText={emptyText}>
      <span className="pb-uart__hex">{hexPieces(transcript.items).map(hexNode)}</span>
    </Pane>
  );
}

function TableView({ transcript, emptyText, tx, selection, onSelect }: ViewProps) {
  const rows = useMemo(() => tableRows(transcript), [transcript]);
  return (
    <Pane title="Receive" icon="T" tx={tx} items={transcript.items} emptyText={emptyText} bodyClassName="pb-uart__pane-body--table">
      <UartByteTable rows={rows} selection={selection} onSelect={onSelect} />
    </Pane>
  );
}

interface PaneProps {
  readonly title: string;
  readonly icon: string;
  readonly tx: string;
  readonly items: readonly unknown[];
  readonly emptyText: string;
  readonly bodyClassName?: string;
  readonly children: ReactNode;
}

function Pane({ title, icon, tx, items, emptyText, bodyClassName, children }: PaneProps) {
  const { ref, onScroll, behind, toBottom } = useFollowBottom(items);
  return (
    <section className="pb-uart__pane" aria-label={`${title}, received from ${tx}`}>
      <header className="pb-uart__pane-head">
        <span className="pb-uart__pane-icon" aria-hidden="true">{icon}</span>
        <span className="pb-uart__pane-title">{title}</span>
        <span className="pb-uart__pane-pin">from {tx}</span>
      </header>
      <div className={cx('pb-uart__pane-body', bodyClassName)} ref={ref} onScroll={onScroll} role="log" aria-live="polite">
        {items.length === 0 ? <span className="pb-uart__empty">{emptyText}</span> : children}
      </div>
      {behind && <button type="button" className="pb-uart__new-data" onClick={toBottom}>New data ↓</button>}
    </section>
  );
}

/**
 * Keeps the newest data in sight while the student is at the bottom. Scrolled up, they keep
 * their place, and `behind` says new data came in below it. It follows each change of the
 * items, not their count: trimming can keep the count while the data moves on.
 */
function useFollowBottom(items: readonly unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [behind, setBehind] = useState(false);
  useClientLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    if (items.length === 0) atBottom.current = true;
    if (atBottom.current) element.scrollTop = element.scrollHeight;
    setBehind(!atBottom.current);
  }, [items]);
  const onScroll = () => {
    const element = ref.current;
    if (element === null) return;
    atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM_PX;
    if (atBottom.current) setBehind(false);
  };
  const toBottom = () => {
    const element = ref.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  };
  return { ref, onScroll, behind, toBottom };
}

function asciiNode(piece: AsciiPiece, index: number): ReactNode {
  switch (piece.kind) {
    case 'text':
      return <span key={index}>{piece.text}</span>;
    case 'newline':
      return <br key={index} />;
    case 'chip':
      return <span key={index} className="pb-uart__chip" title={`Byte ${piece.hex}: not a printable character`}>{piece.hex}</span>;
    case 'framing':
      return <span key={index} className="pb-uart__chip pb-uart__chip--error" title={`Framing error, data ${piece.hex}. ${FRAMING_HINT}`}>!{piece.hex}</span>;
    case 'unknown':
      return <span key={index} className="pb-uart__chip pb-uart__chip--error" title={UNKNOWN_HINT}>?</span>;
    default:
      return <MarkLine key={index} mark={piece} />;
  }
}

function hexNode(piece: HexPiece, index: number): ReactNode {
  switch (piece.kind) {
    case 'bytes':
      return piece.framing
        ? <span key={index} className="pb-uart__bytes pb-uart__bytes--error" title={`Framing error. ${FRAMING_HINT}`}>{piece.hex} </span>
        : <span key={index} className="pb-uart__bytes">{piece.hex} </span>;
    case 'unknown':
      return <span key={index} className="pb-uart__bytes pb-uart__bytes--error" title={UNKNOWN_HINT}>?? </span>;
    default:
      return <MarkLine key={index} mark={piece} />;
  }
}
