// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { ConsoleLine } from '../ConsoleOutput';
import type { VhdlFile } from '../files';
import { isPackageOf, memoryPackage, packageFileName } from './memoryPackage';
import { memoryNames } from './memoryNames';

export interface MemoryPackagesOptions {
  readonly files: readonly VhdlFile[];
  readonly addFile: (name: string, content: string) => void;
  readonly onChange: (fileId: string, content: string) => void;
  readonly log: (text: string, tone?: ConsoleLine['tone']) => void;
}

/** `taken`: a file of the package's name that HDLBoard did not write. */
export type PackageState = 'none' | 'current' | 'outdated' | 'taken';

export interface MemoryPackages {
  /** The project's files, to tell the packages' state from. */
  readonly files: readonly VhdlFile[];
  /** Creates the package or brings it up to date, and returns what to tell the student. */
  save(memoryFile: string, bytes: Uint8Array): string;
}

function packageOf(files: readonly VhdlFile[], memoryFile: string): VhdlFile | undefined {
  const wanted = packageFileName(memoryFile).toLowerCase();
  return files.find((file) => file.name.toLowerCase() === wanted);
}

export function packageState(files: readonly VhdlFile[], memoryFile: string, bytes: Uint8Array): PackageState {
  const existing = packageOf(files, memoryFile);
  if (existing === undefined) return 'none';
  if (!isPackageOf(memoryFile, existing.content)) return 'taken';
  return existing.content.replace(/\r\n/g, '\n') === memoryPackage(memoryFile, bytes) ? 'current' : 'outdated';
}

/** The VHDL packages made from the project's memory files. */
export function useMemoryPackages({ files, addFile, onChange, log }: MemoryPackagesOptions): MemoryPackages {
  const create = (memoryFile: string, bytes: Uint8Array): string => {
    const names = memoryNames(memoryFile);
    addFile(packageFileName(memoryFile), memoryPackage(memoryFile, bytes));
    log(`Added ${packageFileName(memoryFile)}. Use it with: use work.${names.package}.all; and signal ${names.signal} : ${names.type} := ${names.constant};`, 'success');
    return `Added ${packageFileName(memoryFile)} to Files. Its first lines show how to use it.`;
  };
  const save = (memoryFile: string, bytes: Uint8Array): string => {
    const name = packageFileName(memoryFile);
    const state = packageState(files, memoryFile, bytes);
    if (state === 'none') return create(memoryFile, bytes);
    if (state === 'taken') return `${name} is a file of your own, so it was not changed. Rename it to create the package.`;
    const existing = packageOf(files, memoryFile);
    if (state === 'outdated' && existing) onChange(existing.id, memoryPackage(memoryFile, bytes));
    return `${name} is up to date.`;
  };
  return { files, save };
}
