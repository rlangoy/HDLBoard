// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { afterEach, describe, expect, it, vi } from 'vitest';
import { droppedFileHandles } from './fileSystemAccess';

function dropOf(name: string) {
  const handle = { kind: 'file', name } as FileSystemFileHandle;
  const getAsFileSystemHandle = vi.fn(() => Promise.resolve(handle));
  const dataTransfer = { items: [{ kind: 'file', getAsFileSystemHandle }] } as unknown as DataTransfer;
  return { dataTransfer, getAsFileSystemHandle, handle };
}

describe('droppedFileHandles', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the handles of dropped files in a secure context', async () => {
    vi.stubGlobal('isSecureContext', true);
    const { dataTransfer, handle } = dropOf('halfadder.zip');
    expect((await droppedFileHandles(dataTransfer)).get('halfadder.zip')).toBe(handle);
  });

  it('never asks for handles on plain http from a LAN address, where Chrome kills the tab for it', async () => {
    vi.stubGlobal('isSecureContext', false);
    const { dataTransfer, getAsFileSystemHandle } = dropOf('halfadder.zip');
    expect((await droppedFileHandles(dataTransfer)).size).toBe(0);
    expect(getAsFileSystemHandle).not.toHaveBeenCalled();
  });
});
