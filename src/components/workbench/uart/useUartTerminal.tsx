// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The page side of the RS232 terminal (docs/impl_rs232_terminal.md § 4): what the last Start
 * asked for, the run's pins, the transcript, the one send going out and its clock. It lives in
 * `Workbench.tsx`, not in the card, so collapsing, hiding or dragging the card loses nothing;
 * the Workbench only passes its pieces on.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { UartClientHandlers, UartPinsFrame, UartRefusal, UartRunSettings } from '../hdlClient';
import type { SimStatus } from '../SimulationCard';
import type { UartDisplaySettings, UartLineEnding, UartSendMode, UartView } from '../../../project/types';
import { CollapsedPanelButton, UartPanelMenu } from '../GroupedIoPanel';
import { encodeSend, LINE_ENDINGS, LINE_ENDING_LABELS, sendLabel } from './uartBytes';
import type { UartItem } from './uartItems';
import { DEFAULT_UART_PINS, hasPinProblem, samePins, uartPinProblems, type UartPins } from './uartPinNames';
import { UartPinsDialog } from './UartPinsDialog';
import { connectionOf, emptyTextOf, sendBlockedOf, type TerminalRequest } from './uartRunView';
import { isSending, needsClock, startSend, statusLine, withProgress, withRefusal, withRunEnded, type SendState } from './uartSends';
import type { ByteSelection } from './uartTable';
import { UartTerminal } from './UartTerminal';
import { EMPTY_TRANSCRIPT, withReceived, withRunStart, type Transcript } from './uartTranscript';

export interface UartTerminalOptions {
  /** Settings › *Show the RS232 terminal*. */
  readonly enabled: boolean;
  /** The project's `displaySettings.uart`. */
  readonly settings: UartDisplaySettings | undefined;
  readonly onSettingsChange: (settings: UartDisplaySettings) => void;
  /** The active board's port names, lower case: a pin may not take one. */
  readonly boardPorts: ReadonlySet<string>;
  readonly status: SimStatus;
  /** Sends `UART-SEND`; false when nothing could be sent. */
  readonly send: (run: number, id: number, bytes: readonly number[]) => boolean;
}

export interface UartTerminal {
  /** The board's RS232 Serial card, collapsed or not; undefined while the setting is off. */
  readonly panel: ReactNode | undefined;
  /** What a Start sends (`UART`); it also records what the run asked for. */
  readonly runSettings: () => UartRunSettings;
  /** The terminal's frames, for the client (made once, always calling the latest state). */
  readonly clientHandlers: UartClientHandlers;
  /** The run ended (`DONE`, a run-ending error, the socket gone): a send still going out is over. */
  readonly runEnded: () => void;
  /** The pins the next Start connects. */
  readonly pins: UartPins;
}

/** While a send goes out, or its done line shows, the clock ticks this often. */
const TICK_MS = 500;
/**
 * Received bytes are drawn at most this often: each drawing renders the Workbench, and a design
 * that sends without pause brings a frame every output poll (20 ms).
 */
const RECEIVE_PAINT_MS = 100;
// Both: the table shows how each byte value and its character belong together.
const DEFAULT_VIEW: UartView = 'both';
const DEFAULT_SEND_MODE: UartSendMode = 'text';
const DEFAULT_LINE_ENDING: UartLineEnding = 'none';

/** What the page knows of the run going, from its Start and its `UART-PINS`. */
interface RunState {
  readonly request: TerminalRequest;
  readonly pins?: UartPinsFrame;
  readonly idleSeen: boolean;
  readonly full: boolean;
}

const NO_RUN: RunState = { request: { kind: 'off' }, idleSeen: false, full: false };

/** The settings without the fields at their defaults, so a default project saves nothing. */
function compact(settings: UartDisplaySettings): UartDisplaySettings {
  const defaults: UartDisplaySettings = { ...DEFAULT_UART_PINS, view: DEFAULT_VIEW, sendMode: DEFAULT_SEND_MODE, lineEnding: DEFAULT_LINE_ENDING };
  return Object.fromEntries(Object.entries(settings).filter(([key, value]) => defaults[key as keyof UartDisplaySettings] !== value));
}

export function useUartTerminal(options: UartTerminalOptions): UartTerminal {
  const { enabled, settings, onSettingsChange, boardPorts, status, send } = options;
  const pins: UartPins = { rx: settings?.rx ?? DEFAULT_UART_PINS.rx, tx: settings?.tx ?? DEFAULT_UART_PINS.tx };
  const view = settings?.view ?? DEFAULT_VIEW;
  const sendMode = settings?.sendMode ?? DEFAULT_SEND_MODE;
  const lineEnding = settings?.lineEnding ?? DEFAULT_LINE_ENDING;
  const problems = uartPinProblems(pins, boardPorts);

  const [run, setRun] = useState<RunState>(NO_RUN);
  const [transcript, setTranscript] = useState<Transcript>(EMPTY_TRANSCRIPT);
  const [sendState, setSendState] = useState<SendState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [collapsed, setCollapsed] = useState(false);
  const [mapping, setMapping] = useState(false);
  const [selection, setSelection] = useState<ByteSelection | undefined>(undefined);
  const nextId = useRef(0);
  const draft = useRef('');
  // What arrived since the panes were last drawn, and the timer that draws it.
  const received = useRef<{ items: UartItem[]; timer?: number }>({ items: [] });
  useEffect(() => () => window.clearTimeout(received.current.timer), []);

  // The clock only runs while a send goes out or its done line still shows: each tick renders the
  // Workbench, which owns this hook.
  const ticking = needsClock(sendState, now);
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [ticking]);

  const clientHandlers = useMemo<UartClientHandlers>(() => {
    const paint = () => {
      const { items, timer } = received.current;
      window.clearTimeout(timer);
      received.current = { items: [] };
      if (items.length > 0) setTranscript((current) => withReceived(current, items));
    };
    return {
      onPins: (frame) => {
        // The last run's bytes go above the new run's separator.
        paint();
        setTranscript(withRunStart);
        setSendState(withRunEnded);
        setRun((current) => ({ ...current, pins: frame, idleSeen: false, full: false }));
      },
      onSent: (id, count) => setSendState((state) => withProgress(state, id, count, Date.now())),
      onRefused: (id: number, reason: UartRefusal) => setSendState((state) => withRefusal(state, id, reason)),
      onReceived: (items: readonly UartItem[]) => {
        const waiting = received.current;
        for (const item of items) waiting.items.push(item);
        waiting.timer ??= window.setTimeout(paint, RECEIVE_PAINT_MS);
        const idle = items.some((item) => item.kind === 'idle');
        const full = items.some((item) => item.kind === 'full');
        if (idle || full) setRun((current) => ({ ...current, idleSeen: current.idleSeen || idle, full: current.full || full }));
      },
      onUnsupported: () => setRun({ ...NO_RUN, request: { kind: 'unsupported' } }),
    };
  }, []);

  // Read by `runSettings`, which the Workbench calls from a Start handler made long before.
  const latest = useRef({ enabled, pins, problems });
  latest.current = { enabled, pins, problems };
  const runSettings = useMemo(() => (): UartRunSettings => {
    const { enabled: on, pins: current, problems: found } = latest.current;
    const valid = !hasPinProblem(found);
    const request: TerminalRequest = !on ? { kind: 'off' } : valid ? { kind: 'on', pins: current } : { kind: 'invalid', problem: found.rx ?? found.tx ?? '' };
    setRun({ ...NO_RUN, request });
    return { enabled: request.kind === 'on', ...(valid ? { pins: current } : {}) };
  }, []);
  const runEnded = useMemo(() => () => {
    setSendState(withRunEnded);
    setRun((current) => ({ ...current, pins: undefined }));
  }, []);

  const change = (next: Partial<UartDisplaySettings>) => onSettingsChange(compact({ ...pins, view, sendMode, lineEnding, ...next }));
  // The mapping in effect: the running run's, else what the next Start uses.
  const runPins = status === 'running' && run.request.kind === 'on' ? run.request.pins : pins;
  const runView = { status, request: run.request, pins: run.pins, idleSeen: run.idleSeen, full: run.full, pinsChanged: !samePins(runPins, pins) };
  const notRun = run.request.kind === 'on' ? undefined : problems.rx ?? problems.tx;

  const onSend = (text: string): boolean => {
    const encoded = encodeSend(text, sendMode, lineEnding);
    const runNumber = run.pins?.run;
    if (!encoded.ok || encoded.bytes.length === 0 || runNumber === undefined) return false;
    const id = ++nextId.current;
    const sentAt = Date.now();
    setNow(sentAt);
    const started = startSend({ id, run: runNumber, label: sendLabel(text, sendMode), length: encoded.bytes.length, progressAt: sentAt });
    // Not sent (the connection is gone): the field keeps the text, to send again.
    const sent = send(runNumber, id, encoded.bytes);
    setSendState(sent ? started : withRefusal(started, id, 'idle'));
    return sent;
  };

  const clearReceived = () => {
    received.current.items = [];
    setTranscript(EMPTY_TRANSCRIPT);
    setSelection(undefined);
  };

  const menu = (
    <UartPanelMenu
      pins={runPins}
      onMapping={() => setMapping(true)}
      lineEnding={{ value: lineEnding, options: LINE_ENDINGS.map((value) => ({ value, label: LINE_ENDING_LABELS[value] })), onChange: (value) => change({ lineEnding: value as UartLineEnding }) }}
      onCollapse={() => setCollapsed(true)}
    />
  );
  const card = collapsed
    ? <CollapsedPanelButton kind="uart" label="RS232 Serial" onExpand={() => setCollapsed(false)} />
    : <UartTerminal
      connection={notRun !== undefined && status !== 'running' ? { tone: 'warning', text: 'Not connected', tooltip: notRun } : connectionOf(runView)}
      view={view}
      onViewChange={(next) => change({ view: next })}
      transcript={transcript}
      emptyText={emptyTextOf(runView)}
      pins={runPins}
      selection={selection}
      onSelect={setSelection}
      sendMode={sendMode}
      onSendModeChange={(next) => change({ sendMode: next })}
      draft={draft}
      lineEnding={lineEnding}
      sendBlocked={sendBlockedOf(runView, isSending(sendState))}
      onSend={onSend}
      status={statusLine(sendState, now)}
      onClear={clearReceived}
      headerAction={menu}
    />;
  const dialog = mapping && <UartPinsDialog pins={pins} boardPorts={boardPorts} onCancel={() => setMapping(false)} onApply={(next) => { change(next); setMapping(false); }} />;

  return {
    panel: enabled ? <>{card}{dialog}</> : undefined,
    runSettings,
    clientHandlers,
    runEnded,
    pins,
  };
}
