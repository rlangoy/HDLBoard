// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory's signal names (docs/impl_spi_memory.md § 3), from the panel's `•••` menu: built and
 * styled as the RS232 terminal's (uart/UartPinsDialog.tsx). Nothing changes until *Apply*.
 */

import { useId, useState, type FormEvent, type MouseEvent } from 'react';
import {
  DEFAULT_SPI_PINS, firstPinProblem, ROLE_LABELS, SPI_ROLES, spiPinProblems, verilogSpiPortLines, vhdlSpiPortLines,
  type SpiPins, type SpiRole, type TakenPorts,
} from './spiPinNames';
import { useModal } from '../useModal';
import '../uart/UartTerminal.css';

export interface SpiPinsDialogProps {
  readonly pins: SpiPins;
  readonly taken: TakenPorts;
  readonly onCancel: () => void;
  readonly onApply: (pins: SpiPins) => void;
}

const DIRECTIONS: Readonly<Record<SpiRole, string>> = {
  cs: 'chip select, low during a command (output)',
  sck: 'clock, low when idle (output)',
  mosi: 'bits from your design to the memory (output)',
  miso: 'bits from the memory to your design (input)',
};

export function SpiPinsDialog({ pins, taken, onCancel, onApply }: SpiPinsDialogProps) {
  const dialog = useModal();
  const titleId = useId();
  const [draft, setDraft] = useState<SpiPins>(pins);
  const problems = spiPinProblems(draft, taken);
  const canApply = firstPinProblem(problems) === undefined;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canApply) onApply(draft);
  };
  // A click on the backdrop lands on the dialog element itself: it leaves the names as they were.
  const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => { if (event.target === event.currentTarget) onCancel(); };
  return (
    <dialog ref={dialog} className="pb-ui pb-accent-spi pb-io-dialog pb-uart-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onCancel(); }} onClick={onBackdrop}>
      <form onSubmit={onSubmit}>
        <div className="pb-io-dialog__hero">
          <div>
            <h2 id={titleId}>SPI signals</h2>
            <p>The ports of your design the SPI memory is connected to</p>
          </div>
        </div>
        <div className="pb-uart-dialog__fields">
          {SPI_ROLES.map((role) => (
            <PinField key={role} role={role} name={draft[role]} problem={problems[role]} onChange={(name) => setDraft({ ...draft, [role]: name })} />
          ))}
        </div>
        <PortLines pins={draft} />
        <div className="pb-io-dialog__actions">
          <button type="button" onClick={() => setDraft(DEFAULT_SPI_PINS)}>Use defaults</button>
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={!canApply}>Apply</button>
        </div>
      </form>
    </dialog>
  );
}

/** What to copy into the design, for the names typed. */
function PortLines({ pins }: { pins: SpiPins }) {
  return (
    <div className="pb-uart-dialog__code" aria-label="The port lines for your design">
      <span className="pb-uart-dialog__language">VHDL</span>
      <pre>{vhdlSpiPortLines(pins).join('\n')}</pre>
      <span className="pb-uart-dialog__language">Verilog</span>
      <pre>{verilogSpiPortLines(pins).join('\n')}</pre>
    </div>
  );
}

interface PinFieldProps {
  readonly role: SpiRole;
  readonly name: string;
  readonly problem: string | undefined;
  readonly onChange: (name: string) => void;
}

function PinField({ role, name, problem, onChange }: PinFieldProps) {
  return (
    <label className="pb-uart-dialog__field">
      <span><strong>{ROLE_LABELS[role]}</strong> — {DIRECTIONS[role]}</span>
      <input value={name} spellCheck={false} autoComplete="off" aria-invalid={problem !== undefined} onChange={(event) => onChange(event.target.value.trim())} />
      {problem !== undefined && <span className="pb-uart-dialog__problem" role="alert">{problem}</span>}
    </label>
  );
}
