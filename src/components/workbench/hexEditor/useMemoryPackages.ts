// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { ConsoleLine } from '../ConsoleOutput';
import type { VhdlFile } from '../files';
import { packageSignalCode, packageUseCode } from './hdlSnippets';
import { isPackageOf, memoryPackage, packageFileName } from './memoryPackage';

export interface MemoryPackagesOptions {
  readonly files: readonly VhdlFile[];
  readonly addFile: (name: string, content: string) => void;
  readonly onChange: (fileId: string, content: string) => void;
  readonly log: (text: string, tone?: ConsoleLine['tone']) => void;
}

/** `taken`: a file of the package's name that HDLBoard did not write. */
export type PackageState = 'none' | 'current' | 'outdated' | 'taken';

export interface PackageSaving {
  /** What the package was before. */
  readonly before: PackageState;
  /** What to tell the student. */
  readonly notice: string;
}

export interface MemoryPackages {
  /** The project's files, to tell the packages' state from. */
  readonly files: readonly VhdlFile[];
  /** Creates the package or brings it up to date; one that is `taken` is left alone. */
  save(memoryFile: string, bytes: Uint8Array): PackageSaving;
}

const NOTICES: Readonly<Record<PackageState, (packageName: string) => string>> = {
  none: (name) => `Added ${name} to Files. Its first lines show how to use it.`,
  current: (name) => `${name} is up to date.`,
  outdated: (name) => `${name} is up to date.`,
  taken: (name) => `${name} is a file of your own, so it was not changed. Rename it to create the package.`,
};

function packageOf(files: readonly VhdlFile[], memoryFile: string): VhdlFile | undefined {
  const wanted = packageFileName(memoryFile).toLowerCase();
  return files.find((file) => file.name.toLowerCase() === wanted);
}

function stateOf(existing: VhdlFile | undefined, memoryFile: string, bytes: Uint8Array): PackageState {
  if (existing === undefined) return 'none';
  if (!isPackageOf(memoryFile, existing.content)) return 'taken';
  return existing.content.replace(/\r\n/g, '\n') === memoryPackage(memoryFile, bytes) ? 'current' : 'outdated';
}

export const packageState = (files: readonly VhdlFile[], memoryFile: string, bytes: Uint8Array): PackageState =>
  stateOf(packageOf(files, memoryFile), memoryFile, bytes);

/** The VHDL packages made from the project's memory files. */
export function useMemoryPackages({ files, addFile, onChange, log }: MemoryPackagesOptions): MemoryPackages {
  const create = (memoryFile: string, bytes: Uint8Array) => {
    const name = packageFileName(memoryFile);
    addFile(name, memoryPackage(memoryFile, bytes));
    log(`Added ${name}. Use it with: ${packageUseCode(memoryFile)} and ${packageSignalCode(memoryFile)}`, 'success');
  };
  const save = (memoryFile: string, bytes: Uint8Array): PackageSaving => {
    const existing = packageOf(files, memoryFile);
    const before = stateOf(existing, memoryFile, bytes);
    if (existing === undefined) create(memoryFile, bytes);
    else if (before === 'outdated') onChange(existing.id, memoryPackage(memoryFile, bytes));
    return { before, notice: NOTICES[before](packageFileName(memoryFile)) };
  };
  return { files, save };
}
