// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * A line in the received data that is not data (docs/impl_rs232_terminal.md § 4.3): bytes
 * lost, the receive limit, where a run starts, or that older bytes were trimmed away. Every
 * view draws them the same way.
 */

import type { Mark } from './uartTable';
import { FULL_LINE } from './uartTexts';

export function MarkLine({ mark }: { mark: Mark }) {
  switch (mark.kind) {
    case 'lost':
      return <span className="pb-uart__mark pb-uart__mark--error">{mark.count} {mark.count === 1 ? 'byte' : 'bytes'} could not be read from the simulator</span>;
    case 'full':
      return <span className="pb-uart__mark pb-uart__mark--error">{FULL_LINE}</span>;
    case 'separator':
      return <span className="pb-uart__mark">── new run ──</span>;
    case 'trimmed':
      return <span className="pb-uart__mark">Earlier bytes are not shown</span>;
  }
}
