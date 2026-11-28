// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 Serial card (docs/impl_rs232_terminal.md § 4.2, the owner's proposal): the
 * connection, the ASCII/HEX/Both switch, the received panes, the framing errors, the send row
 * and *Clear receive*. It draws what `useUartTerminal` hands it and keeps only the text being
 * typed; everything that must outlive the card lives in the hook.
 */

import { memo, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Panel, cx } from '../../board';
import type { UartLineEnding, UartSendMode, UartView } from '../../../project/types';
import { encodeSend, LINE_ENDING_LABELS } from './uartBytes';
import type { StatusLine } from './uartSends';
import { asciiPieces, hexPieces, type AsciiPiece, type HexPiece, type Transcript } from './uartTranscript';
import './UartTerminal.css';

/** The status row: the ring's colour and the words (§ 4.2's table). */
export interface UartConnection {
  readonly tone: 'connected' | 'warning' | 'idle';
  readonly text: string;
  /** How to fix a warning, as the ring's tooltip. */
  readonly tooltip?: string;
}

export interface UartTerminalProps {
  readonly connection: UartConnection;
  readonly view: UartView;
  readonly onViewChange: (view: UartView) => void;
  readonly transcript: Transcript;
  /** What the panes say while they are empty. */
  readonly emptyText: string;
  /** The design's pins of the running run, or of the next one. */
  readonly pins: { readonly rx: string; readonly tx: string };
  readonly sendMode: UartSendMode;
  readonly onSendModeChange: (mode: UartSendMode) => void;
  /** The text being typed, kept by the hook so collapsing or moving the card keeps it. */
  readonly draft: { current: string };
  readonly lineEnding: UartLineEnding;
  /** Why Send is disabled; undefined when it is enabled. */
  readonly sendBlocked?: string;
  /** Sends the field's bytes; the field empties when this returns true. */
  readonly onSend: (text: string) => boolean;
  readonly status?: StatusLine;
  readonly onClear: () => void;
  readonly headerAction: ReactNode;
}

const VIEWS: ReadonlyArray<{ readonly view: UartView; readonly label: string }> = [
  { view: 'ascii', label: 'ASCII' },
  { view: 'hex', label: 'HEX' },
  { view: 'both', label: 'Both' },
];
const MODES: ReadonlyArray<{ readonly mode: UartSendMode; readonly label: string }> = [
  { mode: 'text', label: 'ASCII' },
  { mode: 'hex', label: 'HEX' },
];

const BAUD_LINE = '115200 baud · 8N1';
const FRAMING_HINT = 'A frame whose stop bit was 0. Is your design sending at 115200 baud — 434 clock cycles per bit at 50 MHz?';
const UNKNOWN_HINT = 'A bit of this frame was not 0 or 1. Is the Tx pin driven, and out of reset?';
const FULL_LINE = 'Receive limit reached for this run (1 000 000 bytes). Stop and Start the simulation to receive again.';

export function UartTerminal(props: UartTerminalProps) {
  const { connection, view, onViewChange, transcript, emptyText, pins, headerAction } = props;
  return (
    <Panel heading="RS232 Serial" accent="uart" className="pb-uart pb-io-panel" headerAction={<div className="pb-io-panel__actions">{headerAction}</div>}>
      <div className="pb-uart__status">
        <span className={`pb-uart__ring pb-uart__ring--${connection.tone}`} title={connection.tooltip} aria-hidden="true" />
        <span className="pb-uart__connection" title={connection.tooltip}>{connection.text}</span>
        <span className="pb-uart__line">{BAUD_LINE}</span>
      </div>
      <Segmented label="Show received data as" options={VIEWS.map(({ view: value, label }) => ({ value, label }))} value={view} onChange={onViewChange} className="pb-uart__views" />
      <div className="pb-uart__received">
        {view !== 'hex' && <AsciiPane transcript={transcript} emptyText={emptyText} tx={pins.tx} both={view === 'both'} />}
        {view !== 'ascii' && <HexPane transcript={transcript} emptyText={emptyText} tx={pins.tx} both={view === 'both'} />}
      </div>
      <ErrorRow transcript={transcript} />
      <SendRow {...props} />
    </Panel>
  );
}

/** How far an arrow key moves the choice in a radio group: one on, one back, or none. */
function arrowStep(key: string): number {
  if (key === 'ArrowRight' || key === 'ArrowDown') return 1;
  return key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
}

/** A radio group drawn as joined buttons: one Tab stop, the arrow keys choose (as native radios). */
function Segmented<T extends string>({ label, options, value, onChange, className }: {
  label: string;
  options: ReadonlyArray<{ readonly value: T; readonly label: string }>;
  value: T;
  onChange: (value: T) => void;
  className: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = arrowStep(event.key);
    if (step === 0) return;
    event.preventDefault();
    const next = (options.findIndex((option) => option.value === value) + step + options.length) % options.length;
    onChange(options[next].value);
    (event.currentTarget.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className={cx('pb-uart__segmented', className)} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={value === option.value} tabIndex={value === option.value ? 0 : -1} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

/**
 * Follows new data to the bottom, unless the student has scrolled up to read. It follows each
 * change of the items, not their count (trimming can keep the count while the text grows), and
 * each change of the pane's height (`both`: Both halves it).
 */
function useFollowBottom(items: readonly unknown[], both: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element && atBottom.current) element.scrollTop = element.scrollHeight;
  }, [items, both]);
  const onScroll = () => {
    const element = ref.current;
    if (element) atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 4;
  };
  return { ref, onScroll };
}

function Pane({ title, icon, tx, items, both, emptyText, children }: { title: string; icon: string; tx: string; items: readonly unknown[]; both: boolean; emptyText: string; children: ReactNode }) {
  const { ref, onScroll } = useFollowBottom(items, both);
  return (
    <section className="pb-uart__pane" aria-label={`${title}, received from ${tx}`}>
      <header className="pb-uart__pane-head">
        <span className="pb-uart__pane-icon" aria-hidden="true">{icon}</span>
        <span className="pb-uart__pane-title">{title}</span>
        <span className="pb-uart__pane-pin">from {tx}</span>
      </header>
      <div className="pb-uart__pane-body" ref={ref} onScroll={onScroll} role="log" aria-live="polite">
        {items.length === 0 ? <span className="pb-uart__empty">{emptyText}</span> : children}
      </div>
    </section>
  );
}

interface PaneProps {
  readonly transcript: Transcript;
  readonly emptyText: string;
  readonly tx: string;
  /** Both panes show, each at half height. */
  readonly both: boolean;
}

// Memoised: the Workbench, which owns the terminal's state, renders for many other reasons.
const AsciiPane = memo(function AsciiPane({ transcript, emptyText, tx, both }: PaneProps) {
  return (
    <Pane title="ASCII" icon="T" tx={tx} items={transcript.items} both={both} emptyText={emptyText}>
      <span className="pb-uart__text">{asciiPieces(transcript.items).map(asciiNode)}</span>
    </Pane>
  );
});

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
      return markNode(piece, index);
  }
}

const HexPane = memo(function HexPane({ transcript, emptyText, tx, both }: PaneProps) {
  return (
    <Pane title="HEX" icon="⁘" tx={tx} items={transcript.items} both={both} emptyText={emptyText}>
      <span className="pb-uart__hex">{hexPieces(transcript.items).map(hexNode)}</span>
    </Pane>
  );
});

function hexNode(piece: HexPiece, index: number): ReactNode {
  if (piece.kind === 'bytes') {
    return piece.framing
      ? <span key={index} className="pb-uart__bytes pb-uart__bytes--error" title={`Framing error. ${FRAMING_HINT}`}>{piece.hex} </span>
      : <span key={index} className="pb-uart__bytes">{piece.hex} </span>;
  }
  if (piece.kind === 'unknown') return <span key={index} className="pb-uart__bytes pb-uart__bytes--error" title={UNKNOWN_HINT}>?? </span>;
  return markNode(piece, index);
}

/** What both panes show the same way: a lost count, the receive limit, a run's start, the oldest bytes gone. */
function markNode(piece: Extract<AsciiPiece | HexPiece, { kind: 'lost' | 'full' | 'separator' | 'trimmed' }>, index: number): ReactNode {
  if (piece.kind === 'lost') return <span key={index} className="pb-uart__mark pb-uart__mark--error">{piece.count} {piece.count === 1 ? 'byte' : 'bytes'} could not be read from the simulator</span>;
  if (piece.kind === 'full') return <span key={index} className="pb-uart__mark pb-uart__mark--error">{FULL_LINE}</span>;
  if (piece.kind === 'separator') return <span key={index} className="pb-uart__mark">── new run ──</span>;
  return <span key={index} className="pb-uart__mark">Earlier bytes are not shown</span>;
}

function ErrorRow({ transcript }: { transcript: Transcript }) {
  const { framingErrors, unknownFrames } = transcript;
  const bad = framingErrors > 0 || unknownFrames > 0;
  return (
    <>
      <div className={cx('pb-uart__errors', bad && 'is-bad')} title={bad ? FRAMING_HINT : undefined}>
        <span className={`pb-uart__ring pb-uart__ring--${bad ? 'error' : 'idle'}`} aria-hidden="true" />
        <span>Framing errors: <output>{framingErrors}</output></span>
        {unknownFrames > 0 && <span title={UNKNOWN_HINT}> · unknown bits: <output>{unknownFrames}</output></span>}
      </div>
      {bad && <div className="pb-uart__errors-hint">Check that your design sends at 115200 baud.</div>}
    </>
  );
}

function SendRow({ pins, sendMode, onSendModeChange, draft, lineEnding, sendBlocked, onSend, status, onClear }: UartTerminalProps) {
  const [text, setShown] = useState(() => draft.current);
  const setText = (next: string) => {
    draft.current = next;
    setShown(next);
  };
  const fieldId = useId();
  const encoded = encodeSend(text, sendMode, lineEnding);
  const empty = encoded.ok && encoded.bytes.length === 0;
  const reason = sendBlocked ?? (encoded.ok ? undefined : encoded.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (reason !== undefined || empty) return;
    if (onSend(text)) setText('');
  };
  const ending = sendMode === 'text' && lineEnding !== 'none' ? ` (+ ${LINE_ENDING_LABELS[lineEnding]})` : '';
  return (
    <form className="pb-uart__send" onSubmit={submit}>
      <label className="pb-uart__send-label" htmlFor={fieldId}>Send <span className="pb-uart__send-pin">to {pins.rx}</span></label>
      <input id={fieldId} className="pb-uart__field" value={text} onChange={(event) => setText(event.target.value)} placeholder={`Enter data to send…${ending}`} spellCheck={false} autoComplete="off" />
      {!encoded.ok && text !== '' && <div className="pb-uart__field-error" role="alert">{encoded.error}</div>}
      {encoded.ok && encoded.note !== undefined && <div className="pb-uart__field-note">{encoded.note}</div>}
      <div className="pb-uart__send-actions">
        <Segmented label="Send as" options={MODES.map(({ mode, label }) => ({ value: mode, label }))} value={sendMode} onChange={onSendModeChange} className="pb-uart__modes" />
        <button type="submit" className="pb-uart__send-button" disabled={reason !== undefined || empty} title={reason}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M21 3 3 10.5l7.5 3L13.5 21Z" /><path d="m10.5 13.5 5-5" /></svg>
          Send
        </button>
      </div>
      {(status !== undefined || sendBlocked !== undefined) && (
        <div className={`pb-uart__status-line pb-uart__status-line--${status?.tone ?? 'info'}`} role="status">{status?.text ?? sendBlocked}</div>
      )}
      <button type="button" className="pb-uart__clear" onClick={onClear}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
        Clear receive
      </button>
    </form>
  );
}
