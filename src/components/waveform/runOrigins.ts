// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which run each waveform came from (docs/waveform_viewer_spec.md § 8.7, FR-18). The
 * newest run's waveform is offered at once, but the view keeps showing the one before
 * until the new one is parsed – longer still when it fails. So the origin is kept per
 * run: the newest one says what is offered, the shown waveform's run says which files
 * its declarations are in. The files are kept by id, which a rename does not change.
 * Pure.
 */

import type { VhdlFile } from '../workbench/files';

/**
 * A run's testbench – its source (file and unit) – the files the run compiled, and what
 * it was given, to tell whether the code has changed since (`changedInputs`).
 */
export interface RunOrigin {
  readonly source: string;
  readonly fileIds: readonly string[];
  readonly inputs?: RunInputs;
}

/** The runs that offered a waveform, oldest first. */
export type RunOrigins = ReadonlyArray<readonly [run: number, origin: RunOrigin]>;

/** Enough for the shown waveform to stay a few runs behind the newest. */
const KEPT_RUNS = 4;

/**
 * `origins` with a run's origin added as the newest; only the last few are kept, and the
 * origin of `shown` – the waveform on screen, however many runs ago it was offered.
 */
export function withOrigin(origins: RunOrigins, [run, origin]: readonly [number, RunOrigin], shown: number | null = null): RunOrigins {
  const all = [...origins.filter(([kept]) => kept !== run), [run, origin] as const];
  const recent = all.slice(-KEPT_RUNS);
  const shownOrigin = all.find(([kept]) => kept === shown && kept !== run);
  return shownOrigin && !recent.includes(shownOrigin) ? [shownOrigin, ...recent] : recent;
}

/** The origin of `run`, or null when it is not known. */
export function originOf(origins: RunOrigins, run: number | null): RunOrigin | null {
  return origins.find(([kept]) => kept === run)?.[1] ?? null;
}

/**
 * The project's files that `origin`'s run compiled, as they read now (renamed or
 * edited since); every file while the origin is not known.
 */
export function filesOf(origin: RunOrigin | null, files: readonly VhdlFile[]): readonly VhdlFile[] {
  if (origin === null) return files;
  const ids = new Set(origin.fileIds);
  return files.filter((file) => ids.has(file.id));
}

/** The newest run's origin: the waveform on offer. */
export function newestOrigin(origins: RunOrigins): RunOrigin | null {
  return origins[origins.length - 1]?.[1] ?? null;
}

/** A testbench run as it was started, to run it again: its file, the unit named to the backend, and its unit. */
export interface RunTarget {
  readonly fileId: string;
  readonly runTarget: string | null;
  readonly unitName: string | null;
}

/**
 * What a run was given (docs/impl_changed_code_waveform.md § 3.1): the files sent for it
 * (`filesForRun`), each by id with its name and text, the compiler options, and the
 * testbench – null when the run had no top file.
 */
export interface RunInputs {
  readonly files: ReadonlyArray<Pick<VhdlFile, 'id' | 'name' | 'content'>>;
  readonly options: string;
  readonly target: RunTarget | null;
}

/** Since a run: the files changed, added or renamed (names as they read now), the ones deleted, and the options. */
export interface ChangedInputs {
  readonly files: readonly string[];
  readonly deleted: readonly string[];
  readonly options: boolean;
}

/**
 * How the inputs a run of the same testbench would be given now (`now`: the files it
 * would send, the options) differ from `inputs`; null when nothing does. An edit that
 * was undone is no change.
 */
export function changedInputs(inputs: RunInputs, now: Omit<RunInputs, 'target'>): ChangedInputs | null {
  const before = new Map(inputs.files.map((file) => [file.id, file]));
  const sent = new Set(now.files.map((file) => file.id));
  const files = now.files
    .filter((file) => {
      const old = before.get(file.id);
      return old === undefined || old.name !== file.name || old.content !== file.content;
    })
    .map((file) => file.name);
  const deleted = inputs.files.filter((file) => !sent.has(file.id)).map((file) => file.name);
  const options = inputs.options !== now.options;
  return files.length === 0 && deleted.length === 0 && !options ? null : { files, deleted, options };
}

/**
 * The compiler options as one string, the same for the same options: keys in order, and an
 * option left out the same as an empty group (both mean the defaults).
 */
export function optionsKey(options: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, inner]) => [key, canonical(inner)] as const)
      .filter(([, inner]) => inner !== undefined && !(typeof inner === 'object' && inner !== null && Object.keys(inner).length === 0))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(entries);
  };
  return JSON.stringify(canonical(options ?? {}));
}
