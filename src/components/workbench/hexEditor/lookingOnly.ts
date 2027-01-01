// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { HexCommand } from './keyCommands';
import type { HexEditing } from './useHexEditor';

/** What works in a grid that only shows its bytes: none of them writes. */
const LOOKING: ReadonlySet<HexCommand> = new Set<HexCommand>(['selectAll', 'cancel', 'switchColumn']);

/** `editing` with every way to write answered by `reason`; selecting, moving and copying stay. */
export function lookingOnly(editing: HexEditing, reason: string): HexEditing {
  const refuse = () => editing.say(reason);
  return {
    ...editing,
    canEdit: false,
    digit: null,
    typeDigit: refuse,
    typeWrong: refuse,
    typeText: refuse,
    paste: refuse,
    requestSize: refuse,
    confirmSize: refuse,
    run: (command) => (LOOKING.has(command) ? editing.run(command) : refuse()),
  };
}
