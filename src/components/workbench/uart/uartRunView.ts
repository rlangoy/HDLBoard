// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * How the RS232 Serial card reads the run (docs/impl_rs232_terminal.md § 4.2's table): the
 * status row, what the empty panes say, and why Send is disabled — always with the pin names
 * the running run's Start sent, not names changed since. Pure.
 */

import type { UartPinsFrame } from '../hdlClient';
import type { SimStatus } from '../SimulationCard';
import type { UartConnection } from './UartTerminal';
import type { UartPins } from './uartPinNames';

/** What the last Start asked of the terminal. */
export type TerminalRequest =
  | { readonly kind: 'off' }
  | { readonly kind: 'on'; readonly pins: UartPins }
  /** The mapping broke a rule (a board port's name…): the run went ahead with the terminal off. */
  | { readonly kind: 'invalid'; readonly problem: string }
  /** The backend predates protocol 9. */
  | { readonly kind: 'unsupported' };

export interface UartRunView {
  readonly status: SimStatus;
  readonly request: TerminalRequest;
  /** The run's `UART-PINS`, once it came. */
  readonly pins?: UartPinsFrame;
  /** The Tx line has been high this run (`IDLE`). */
  readonly idleSeen: boolean;
  /** The receive limit was reached this run (`FULL`). */
  readonly full: boolean;
  /** The mapping in effect differs from the one the run started with. */
  readonly pinsChanged: boolean;
}

const RESTART = 'Stop and Start the simulation to connect the terminal.';
const OLDER_SERVER = "This server's simulator has no RS232 terminal yet.";

const fixFor = (name: string, direction: 'in' | 'out'): string =>
  `Add ${name} : ${direction === 'in' ? 'in ' : 'out'} std_logic to the entity, or change the mapping under ••• › Rx/Tx signals…`;

/** The status row before the run's pins are known, or when it has no terminal. */
function withoutPins(view: UartRunView): UartConnection {
  const { request } = view;
  if (view.status !== 'running') return { tone: 'idle', text: view.status === 'compiling' ? 'Starting…' : 'Not running' };
  if (request.kind === 'unsupported') return { tone: 'idle', text: 'Older server', tooltip: OLDER_SERVER };
  if (request.kind === 'invalid') return { tone: 'warning', text: 'Not connected', tooltip: request.problem };
  if (request.kind === 'off') return { tone: 'idle', text: 'Restart to connect', tooltip: RESTART };
  return { tone: 'idle', text: 'Connecting…' };
}

/** The status row for the run's `UART-PINS`. */
function withPins({ rx, tx }: UartPinsFrame, names: UartPins): UartConnection {
  if (rx === 'unused') return { tone: 'idle', text: 'Not connected: a testbench is running' };
  if (rx === 'on' && tx === 'on') return { tone: 'connected', text: 'Connected' };
  if (rx === 'on') return { tone: 'warning', text: `Connected — ${names.tx} is not in your design`, tooltip: fixFor(names.tx, 'out') };
  if (tx === 'on') return { tone: 'warning', text: `Connected — ${names.rx} is not in your design`, tooltip: fixFor(names.rx, 'in') };
  return { tone: 'warning', text: `Not connected — neither ${names.rx} nor ${names.tx} is in your design`, tooltip: `${fixFor(names.rx, 'in')} ${fixFor(names.tx, 'out')}` };
}

/** The status row (§ 4.2), with what else is true of the run after it. */
export function connectionOf(view: UartRunView): UartConnection {
  const base = view.status === 'running' && view.pins !== undefined && view.request.kind === 'on' ? withPins(view.pins, view.request.pins) : withoutPins(view);
  const extras = [view.full && view.status === 'running' ? 'receive limit reached' : undefined, view.pinsChanged ? 'Pins change at the next Start' : undefined].filter(Boolean);
  return extras.length === 0 ? base : { ...base, text: [base.text, ...extras].join(' · ') };
}

/** What the received panes say while they are empty. */
export function emptyTextOf(view: UartRunView): string {
  const { request, pins } = view;
  if (view.status !== 'running') return 'Start the simulation to connect the terminal.';
  if (request.kind === 'unsupported') return OLDER_SERVER;
  if (request.kind !== 'on') return RESTART;
  if (pins === undefined) return 'Connecting…';
  if (pins.tx === 'unused') return 'Not connected: a testbench is running.';
  if (pins.tx === 'absent') return `${request.pins.tx} is not in your design, so nothing can be received.`;
  return view.idleSeen ? 'Nothing received yet.' : `Waiting for ${request.pins.tx} to go high — a UART line idles at '1'.`;
}

/** Why Send is disabled now, or undefined when it is not. */
export function sendBlockedOf(view: UartRunView, sending: boolean): string | undefined {
  const { request, pins } = view;
  if (view.status !== 'running') return 'Start the simulation to send.';
  if (request.kind === 'unsupported') return OLDER_SERVER;
  if (request.kind !== 'on') return RESTART;
  if (pins === undefined) return 'Connecting…';
  if (pins.rx === 'unused') return 'A testbench is running: the terminal is not connected.';
  if (pins.rx === 'absent') return `${request.pins.rx} is not in your design: nothing can be sent.`;
  return sending ? 'Wait for the last send to go out.' : undefined;
}
