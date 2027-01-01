// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useRef, useState } from 'react';

/** Opens the dialog with its first field selected; what had the focus before gets it back. */
export function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opener] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)));
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector('input')?.select();
    return () => opener?.focus();
  }, [opener]);
  return dialog;
}
