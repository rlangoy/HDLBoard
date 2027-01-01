// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useState, type FocusEvent, type KeyboardEvent } from 'react';
import { formatAddress } from '../uart/uartTable';
import { rangeOf, selectOnly } from './byteEdits';
import { describeByte, parseAddress, parseSize } from './byteValue';
import { MAX_MEMORY_BYTES } from './hexText';
import type { HexEditing } from './useHexEditor';

/** Where the cursor is, what its byte means, and how large the memory is. */
export function HexStatusBar({ editing }: { editing: HexEditing }) {
  const { bytes, say } = editing;
  const setSize = (text: string) => {
    const size = parseSize(text);
    if (size === undefined) say(`A memory has 1 to ${MAX_MEMORY_BYTES} bytes.`);
    else editing.requestSize(size);
  };
  return (
    <div className="wb-hexstatus">
      <AddressField editing={editing} />
      <span className="wb-hexstatus__value">{valueText(editing)}</span>
      <NumberField label="Size" unit="bytes" title="How many bytes the memory has" value={String(bytes.length)} onCommit={setSize} />
    </div>
  );
}

/** The cursor's address, and the way to another: type it in hex. */
export function AddressField({ editing, digits }: { editing: HexEditing; digits?: number }) {
  const { bytes, selection, say, select } = editing;
  const goTo = (text: string) => {
    const address = parseAddress(text, bytes.length);
    if (address === undefined) say(`There is no address ${text}. The last one is ${formatAddress(Math.max(bytes.length - 1, 0), digits)}.`);
    else select(selectOnly(address));
  };
  return <NumberField label="Address" title="Type a hex address to go to it" value={formatAddress(selection.cursor, digits)} onCommit={goTo} />;
}

/** What the byte at the cursor means, or how much is selected. */
export function valueText({ bytes, selection }: HexEditing): string {
  if (bytes.length === 0) return 'The memory is empty: set its size.';
  const { from, to } = rangeOf(selection);
  return to - from > 1 ? `${to - from} bytes selected` : describeByte(bytes[selection.cursor]);
}

interface NumberFieldProps {
  readonly label: string;
  readonly unit?: string;
  readonly title: string;
  readonly value: string;
  readonly onCommit: (text: string) => void;
}

/** Shows `value` until typed in; Enter or leaving the field commits, Escape does not. */
function NumberField({ label, unit, title, value, onCommit }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    setDraft(null);
    if (draft !== null && draft.trim() !== '' && draft !== value) onCommit(draft.trim());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault(); // or the same press would answer the dialog a smaller size opens
      commit();
    }
    if (event.key === 'Escape') setDraft(null);
  };
  return (
    <label className="wb-hexstatus__field" title={title}>
      {label}
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event: FocusEvent<HTMLInputElement>) => event.target.select()}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
      {unit}
    </label>
  );
}
