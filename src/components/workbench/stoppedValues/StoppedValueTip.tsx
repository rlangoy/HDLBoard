// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { HdlSymbol } from '../symbols/types';
import { useStoppedValues } from './StoppedValuesContext';
import { stoppedValueTip, type ValueTip } from './valueTip';
import './StoppedValueTip.css';

/** Where the pointer rests, in client coordinates. */
export interface RestPoint {
  readonly x: number;
  readonly y: number;
}

/** How far below and right of the pointer the tooltip starts, clear of the cursor. */
const OFFSET_PX = 16;

function TipBody({ tip }: { tip: ValueTip }) {
  return (
    <>
      <div className="wb-valuetip__name">{tip.name}</div>
      {tip.rows.map((row, index) => (
        <div className="wb-valuetip__row" key={index}>
          {row.instance !== undefined && <span className="wb-valuetip__instance">{row.instance}: </span>}
          <span className="wb-valuetip__value">{row.value}</span>
        </div>
      ))}
      {tip.note !== '' && <div className="wb-valuetip__note">{tip.note}</div>}
    </>
  );
}

/**
 * The hovered name's last value before the run stopped on an error: shown beside the
 * resting pointer, in addition to the highlight of its occurrences, while the last run's
 * values are known. It never takes the pointer, so the hover under it works as before.
 */
export function StoppedValueTip({ symbol, lines, at }: { symbol: HdlSymbol | undefined; lines: readonly string[]; at: RestPoint | undefined }) {
  const values = useStoppedValues();
  const tip = useMemo(() => (values && symbol ? stoppedValueTip(symbol, lines, values) : undefined), [values, symbol, lines]);
  if (tip === undefined || at === undefined) return null;
  const style = { left: at.x + OFFSET_PX, top: at.y + OFFSET_PX };
  return createPortal(
    <div className="wb-valuetip" role="tooltip" style={style}>
      <TipBody tip={tip} />
    </div>,
    document.body,
  );
}
