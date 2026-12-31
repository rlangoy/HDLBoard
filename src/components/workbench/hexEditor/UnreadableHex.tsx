// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { formatHex, type HexReading } from './hexText';
import { readIntelHex } from './intelHex';

export interface UnreadableHexProps {
  readonly fileName: string;
  readonly text: string;
  /** What `text` was read as. */
  readonly reading: HexReading;
  readonly onChange: (text: string) => void;
  /** The text is bytes now and the student wants the grid. */
  readonly onShowBytes: () => void;
}

/** A memory file that is not plain bytes: what it is, what can be done, and its text to correct. */
export function UnreadableHex({ fileName, text, reading, onChange, onShowBytes }: UnreadableHexProps) {
  const convert = (bytes: Uint8Array) => {
    onChange(formatHex(bytes));
    onShowBytes();
  };
  return (
    <div className="wb-hextext">
      <div className="wb-hextext__message" role="status">
        <Problem reading={reading} text={text} onConvert={convert} onShowBytes={onShowBytes} />
      </div>
      <textarea className="wb-hextext__text" aria-label={`Text of ${fileName}`} spellCheck={false} value={text} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

interface ProblemProps {
  readonly reading: HexReading;
  readonly text: string;
  readonly onConvert: (bytes: Uint8Array) => void;
  readonly onShowBytes: () => void;
}

function Problem({ reading, text, onConvert, onShowBytes }: ProblemProps) {
  if (reading.kind === 'bytes') return <Offer message="The text is plain bytes now." action="Show the bytes" onAccept={onShowBytes} />;
  if (reading.kind === 'unreadable') return <p>Line {reading.line}: {reading.reason} Correct the text here to edit it as bytes.</p>;
  const intel = readIntelHex(text);
  if (!intel.ok) return <p>This is an Intel HEX file, but line {intel.line} is wrong: {intel.reason}</p>;
  return <Offer message="This is an Intel HEX file. Your HDL code cannot read it; RAW HEX has the same bytes." action="Convert to RAW HEX" onAccept={() => onConvert(intel.bytes)} />;
}

function Offer({ message, action, onAccept }: { message: string; action: string; onAccept: () => void }) {
  return (
    <p>
      {message}{' '}
      <button type="button" className="wb-hexhead__button is-primary" onClick={onAccept}>
        {action}
      </button>
    </p>
  );
}
