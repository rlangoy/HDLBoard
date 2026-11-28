// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The page side of the RS232 terminal (docs/impl_rs232_terminal.md § 4): the project's
 * settings, what the last Start asked for and the run's pins, joined with what was received
 * (`useUartReceived`) and the send going out (`useUartSends`). It lives in `Workbench.tsx`, not
 * in the card, so collapsing, hiding or dragging the card loses nothing.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { UartClientHandlers, UartPinsFrame, UartRunSettings } from '../hdlClient';
import type { SimStatus } from '../SimulationCard';
import type { UartDisplaySettings, UartLineEnding, UartSendMode, UartView } from '../../../project/types';
import { CollapsedPanelButton, UartPanelMenu } from '../GroupedIoPanel';
import { sendLabel } from './uartBytes';
import { DEFAULT_UART_PINS, hasPinProblem, samePins, uartPinProblems, type UartPinProblems, type UartPins } from './uartPinNames';
import { UartPinsDialog } from './UartPinsDialog';
import { connectionOf, emptyTextOf, sendBlockedOf, type TerminalRequest } from './uartRunView';
import { UartTerminal, type UartConnection } from './UartTerminal';
import { useUartReceived } from './useUartReceived';
import { useUartSends, type SendFrame } from './useUartSends';

export interface UartTerminalOptions {
  /** Settings › *Show the RS232 terminal*. */
  readonly enabled: boolean;
  /** The project's `displaySettings.uart`. */
  readonly settings: UartDisplaySettings | undefined;
  readonly onSettingsChange: (settings: UartDisplaySettings) => void;
  /** The active board's port names, lower case: a pin may not take one. */
  readonly boardPorts: ReadonlySet<string>;
  readonly status: SimStatus;
  readonly send: SendFrame;
}

export interface UartTerminal {
  /** The board's RS232 Serial card, collapsed or not; undefined while the setting is off. */
  readonly panel: ReactNode | undefined;
  /** What a Start sends (`UART`); it also records what the run asked for. */
  readonly captureRunSettings: () => UartRunSettings;
  /** The terminal's frames, for the client (made once, always calling the latest state). */
  readonly clientHandlers: UartClientHandlers;
  /** The run ended (`DONE`, a run-ending error, the socket gone): a send still going out is over. */
  readonly runEnded: () => void;
  /** The pins the next Start connects. */
  readonly pins: UartPins;
}

// Both: the table shows how each byte value and its character belong together.
const DEFAULT_VIEW: UartView = 'both';
const DEFAULT_SEND_MODE: UartSendMode = 'text';
const DEFAULT_LINE_ENDING: UartLineEnding = 'none';
const DEFAULT_SETTINGS: Required<UartDisplaySettings> = {
  ...DEFAULT_UART_PINS,
  view: DEFAULT_VIEW,
  sendMode: DEFAULT_SEND_MODE,
  lineEnding: DEFAULT_LINE_ENDING,
};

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
  const isChanged = ([key, value]: [string, unknown]) => DEFAULT_SETTINGS[key as keyof UartDisplaySettings] !== value;
  return Object.fromEntries(Object.entries(settings).filter(isChanged));
}

/** What a Start with these settings asks of the terminal. */
function requestOf(enabled: boolean, pins: UartPins, problems: UartPinProblems): TerminalRequest {
  if (!enabled) return { kind: 'off' };
  if (hasPinProblem(problems)) return { kind: 'invalid', problem: problems.rx ?? problems.tx ?? '' };
  return { kind: 'on', pins };
}

export function useUartTerminal(options: UartTerminalOptions): UartTerminal {
  const { enabled, settings, onSettingsChange, boardPorts, status, send } = options;
  const current: Required<UartDisplaySettings> = { ...DEFAULT_SETTINGS, ...settings };
  const pins: UartPins = { rx: current.rx, tx: current.tx };
  const problems = uartPinProblems(pins, boardPorts);

  const [run, setRun] = useState<RunState>(NO_RUN);
  const [collapsed, setCollapsed] = useState(false);
  const [mapping, setMapping] = useState(false);
  const draft = useRef('');
  const received = useUartReceived();
  const sends = useUartSends(send);

  const { receive, startRun } = received;
  const { progress, refused, runEnded: sendEnded } = sends;
  const clientHandlers = useMemo<UartClientHandlers>(() => ({
    onPins: (frame) => {
      startRun();
      sendEnded();
      setRun((state) => ({ ...state, pins: frame, idleSeen: false, full: false }));
    },
    onSent: progress,
    onRefused: refused,
    onReceived: (items) => {
      receive(items);
      const idle = items.some((item) => item.kind === 'idle');
      const full = items.some((item) => item.kind === 'full');
      if (idle || full) setRun((state) => ({ ...state, idleSeen: state.idleSeen || idle, full: state.full || full }));
    },
    onUnsupported: () => setRun({ ...NO_RUN, request: { kind: 'unsupported' } }),
  }), [receive, startRun, progress, refused, sendEnded]);

  // Read by `captureRunSettings`, which the Workbench calls from a Start handler made long before.
  const latest = useRef({ enabled, pins, problems });
  latest.current = { enabled, pins, problems };
  const captureRunSettings = useMemo(() => (): UartRunSettings => {
    const request = requestOf(latest.current.enabled, latest.current.pins, latest.current.problems);
    setRun({ ...NO_RUN, request });
    const valid = !hasPinProblem(latest.current.problems);
    return { enabled: request.kind === 'on', ...(valid ? { pins: latest.current.pins } : {}) };
  }, []);
  const runEnded = useMemo(() => () => {
    sendEnded();
    setRun((state) => ({ ...state, pins: undefined }));
  }, [sendEnded]);

  const change = (next: Partial<UartDisplaySettings>) => onSettingsChange(compact({ ...current, ...next }));
  // The mapping in effect: the running run's, else what the next Start uses.
  const runPins = status === 'running' && run.request.kind === 'on' ? run.request.pins : pins;
  const runView = { status, request: run.request, pins: run.pins, idleSeen: run.idleSeen, full: run.full, pinsChanged: !samePins(runPins, pins) };
  const notRunnable = run.request.kind === 'on' ? undefined : problems.rx ?? problems.tx;
  const connection: UartConnection = notRunnable !== undefined && status !== 'running'
    ? { tone: 'warning', text: 'Not connected', tooltip: notRunnable }
    : connectionOf(runView);

  const onSend = (text: string, bytes: readonly number[]): boolean => {
    const runNumber = run.pins?.run;
    if (runNumber === undefined) return false;
    return sends.start(runNumber, sendLabel(text, current.sendMode), bytes);
  };

  const menu = (
    <UartPanelMenu
      pins={runPins}
      onMapping={() => setMapping(true)}
      lineEnding={current.lineEnding}
      onLineEndingChange={(lineEnding) => change({ lineEnding })}
      onCollapse={() => setCollapsed(true)}
    />
  );
  const card = collapsed
    ? <CollapsedPanelButton kind="uart" label="RS232 Serial" onExpand={() => setCollapsed(false)} />
    : <UartTerminal
      connection={connection}
      view={current.view}
      onViewChange={(view) => change({ view })}
      transcript={received.transcript}
      emptyText={emptyTextOf(runView)}
      pins={runPins}
      selection={received.selection}
      onSelect={received.select}
      sendMode={current.sendMode}
      onSendModeChange={(sendMode) => change({ sendMode })}
      draft={draft}
      lineEnding={current.lineEnding}
      sendBlocked={sendBlockedOf(runView, sends.sending)}
      onSend={onSend}
      status={sends.statusLine}
      onClear={received.clear}
      headerAction={menu}
    />;
  const applyPins = (next: UartPins) => {
    change(next);
    setMapping(false);
  };
  const dialog = mapping && <UartPinsDialog pins={pins} boardPorts={boardPorts} onCancel={() => setMapping(false)} onApply={applyPins} />;

  return {
    panel: enabled ? <>{card}{dialog}</> : undefined,
    captureRunSettings,
    clientHandlers,
    runEnded,
    pins,
  };
}
