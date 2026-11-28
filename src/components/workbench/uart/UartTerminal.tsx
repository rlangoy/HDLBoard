// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 Serial card (docs/impl_rs232_terminal.md § 4.2, the owner's proposal): the
 * connection, the ASCII/HEX/Both switch, the received data, the framing errors, the send row
 * and *Clear receive*. It draws what `useUartTerminal` hands it; everything that must outlive
 * the card lives in the hook. Its height never depends on the data received.
 */

import { useId, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Panel, cx } from '../../board';
import type { UartLineEnding, UartSendMode, UartView } from '../../../project/types';
import { encodeSend, LINE_ENDING_LABELS } from './uartBytes';
import { UartReceivedData } from './UartReceivedData';
import type { StatusLine } from './uartSends';
import type { ByteSelection } from './uartTable';
import type { Transcript } from './uartTranscript';
import { FRAMING_HINT, UNKNOWN_HINT } from './uartTexts';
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
  /** What the received data says while it is empty. */
  readonly emptyText: string;
  /** The design's pins of the running run, or of the next one. */
  readonly pins: { readonly rx: string; readonly tx: string };
  /** The byte marked in the Both view's table. */
  readonly selection: ByteSelection | undefined;
  readonly onSelect: (selection: ByteSelection) => void;
  readonly sendMode: UartSendMode;
  readonly onSendModeChange: (mode: UartSendMode) => void;
  /** The text being typed, kept by the hook so collapsing or moving the card keeps it. */
  readonly draft: { current: string };
  readonly lineEnding: UartLineEnding;
  /** Why Send is disabled; undefined when it is enabled. */
  readonly sendBlocked?: string;
  /** Sends the field's bytes, `text` naming them; the field empties when this returns true. */
  readonly onSend: (text: string, bytes: readonly number[]) => boolean;
  readonly status?: StatusLine;
  readonly onClear: () => void;
  readonly headerAction: ReactNode;
}

const VIEWS: ReadonlyArray<{ readonly value: UartView; readonly label: string }> = [
  { value: 'ascii', label: 'ASCII' },
  { value: 'hex', label: 'HEX' },
  { value: 'both', label: 'Both' },
];
const MODES: ReadonlyArray<{ readonly value: UartSendMode; readonly label: string }> = [
  { value: 'text', label: 'ASCII' },
  { value: 'hex', label: 'HEX' },
];

const BAUD_LINE = '115200 baud · 8N1';
const BAUD_CHECK = 'Check that your design sends at 115200 baud.';

export function UartTerminal(props: UartTerminalProps) {
  const { connection, view, onViewChange, transcript, emptyText, pins, selection, onSelect, headerAction } = props;
  return (
    <Panel heading="RS232 Serial" accent="uart" className="pb-uart pb-io-panel" headerAction={<div className="pb-io-panel__actions">{headerAction}</div>}>
      <div className="pb-uart__status">
        <span className={`pb-uart__ring pb-uart__ring--${connection.tone}`} title={connection.tooltip} aria-hidden="true" />
        <span className="pb-uart__connection" title={connection.tooltip}>{connection.text}</span>
        <span className="pb-uart__line">{BAUD_LINE}</span>
      </div>
      <Segmented label="Show received data as" options={VIEWS} value={view} onChange={onViewChange} className="pb-uart__views" />
      <div className="pb-uart__received">
        <UartReceivedData view={view} transcript={transcript} emptyText={emptyText} tx={pins.tx} selection={selection} onSelect={onSelect} />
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

/** One line, whatever it counts: the hint shares it, cut short when the card is narrow. */
function ErrorRow({ transcript }: { transcript: Transcript }) {
  const { framingErrors, unknownFrames } = transcript;
  const bad = framingErrors > 0 || unknownFrames > 0;
  return (
    <div className={cx('pb-uart__errors', bad && 'is-bad')} title={bad ? FRAMING_HINT : undefined}>
      <span className={`pb-uart__ring pb-uart__ring--${bad ? 'error' : 'idle'}`} aria-hidden="true" />
      <span>Framing errors: <output>{framingErrors}</output></span>
      {unknownFrames > 0 && <span title={UNKNOWN_HINT}> · unknown bits: <output>{unknownFrames}</output></span>}
      {bad && <span className="pb-uart__errors-hint">{BAUD_CHECK}</span>}
    </div>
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
    if (sendBlocked !== undefined || !encoded.ok || empty) return;
    if (onSend(text, encoded.bytes)) setText('');
  };
  const ending = sendMode === 'text' && lineEnding !== 'none' ? ` (+ ${LINE_ENDING_LABELS[lineEnding]})` : '';
  return (
    <form className="pb-uart__send" onSubmit={submit}>
      <label className="pb-uart__send-label" htmlFor={fieldId}>Send <span className="pb-uart__send-pin">to {pins.rx}</span></label>
      <input id={fieldId} className="pb-uart__field" value={text} onChange={(event) => setText(event.target.value)} placeholder={`Enter data to send…${ending}`} spellCheck={false} autoComplete="off" />
      {!encoded.ok && text !== '' && <div className="pb-uart__field-error" role="alert">{encoded.error}</div>}
      {encoded.ok && encoded.note !== undefined && <div className="pb-uart__field-note">{encoded.note}</div>}
      <div className="pb-uart__send-actions">
        <Segmented label="Send as" options={MODES} value={sendMode} onChange={onSendModeChange} className="pb-uart__modes" />
        <button type="submit" className="pb-uart__send-button" disabled={reason !== undefined || empty} title={reason}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M21 3 3 10.5l7.5 3L13.5 21Z" /><path d="m10.5 13.5 5-5" /></svg>
          Send
        </button>
      </div>
      {/* Always there, empty or not, so a send coming and going never moves the rows below it. */}
      <div className={`pb-uart__status-line pb-uart__status-line--${status?.tone ?? 'info'}`} role="status" title={status?.text ?? sendBlocked}>{status?.text ?? sendBlocked}</div>
      <button type="button" className="pb-uart__clear" onClick={onClear}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
        Clear receive
      </button>
    </form>
  );
}
