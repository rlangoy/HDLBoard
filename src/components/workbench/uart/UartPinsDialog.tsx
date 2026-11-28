// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's Rx/Tx signal mapping (docs/impl_rs232_terminal.md § 4.6), from the panel's
 * `•••` menu: which of the design's ports the terminal sends to and reads from. Rx and Tx are the
 * design's, each labelled with its direction. The fields are a draft: *Use defaults* fills them,
 * and nothing changes until *Apply*.
 */

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { DEFAULT_UART_PINS, hasPinProblem, uartPinProblems, verilogPortLines, vhdlPortLines, type UartPins } from './uartPinNames';

export interface UartPinsDialogProps {
  readonly pins: UartPins;
  /** The active board's port names, lower case: a pin may not take one. */
  readonly boardPorts: ReadonlySet<string>;
  readonly onCancel: () => void;
  readonly onApply: (pins: UartPins) => void;
}

const FIELDS: ReadonlyArray<{ readonly role: keyof UartPins; readonly label: string; readonly direction: string }> = [
  { role: 'rx', label: 'Rx', direction: "your design's receive pin (input)" },
  { role: 'tx', label: 'Tx', direction: "your design's transmit pin (output)" },
];

export function UartPinsDialog({ pins, boardPorts, onCancel, onApply }: UartPinsDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<UartPins>(pins);
  // What had focus when it opened (the menu's ••• button): it gets the focus back on close.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)));
  useEffect(() => {
    dialog.current?.showModal();
    first.current?.select();
    return () => opener?.focus();
  }, [opener]);
  const problems = uartPinProblems(draft, boardPorts);
  // A click on the backdrop lands on the dialog element itself: it leaves the mapping as it was.
  const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) onCancel(); };
  return (
    <dialog ref={dialog} className="pb-ui pb-accent-uart pb-io-dialog pb-uart-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onCancel(); }} onClick={onBackdrop}>
      <form onSubmit={(event) => { event.preventDefault(); if (!hasPinProblem(problems)) onApply(draft); }}>
        <div className="pb-io-dialog__hero">
          <div>
            <h2 id={titleId}>Rx/Tx signals</h2>
            <p>The ports of your design the RS232 terminal sends to and reads from</p>
          </div>
        </div>
        <div className="pb-uart-dialog__fields">
          {FIELDS.map(({ role, label, direction }) => (
            <label key={role} className="pb-uart-dialog__field">
              <span><strong>{label}</strong> — {direction}</span>
              <input ref={role === 'rx' ? first : undefined} value={draft[role]} spellCheck={false} autoComplete="off"
                aria-invalid={problems[role] !== undefined} onChange={(event) => setDraft({ ...draft, [role]: event.target.value.trim() })} />
              {problems[role] !== undefined && <span className="pb-uart-dialog__problem" role="alert">{problems[role]}</span>}
            </label>
          ))}
        </div>
        <div className="pb-uart-dialog__code" aria-label="The port lines for your entity">
          <span className="pb-uart-dialog__language">VHDL</span>
          <pre>{vhdlPortLines(draft).join('\n')}</pre>
          <span className="pb-uart-dialog__language">Verilog</span>
          <pre>{verilogPortLines(draft).join('\n')}</pre>
        </div>
        <div className="pb-io-dialog__actions">
          <button type="button" onClick={() => setDraft(DEFAULT_UART_PINS)}>Use defaults</button>
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={hasPinProblem(problems)}>Apply</button>
        </div>
      </form>
    </dialog>
  );
}
