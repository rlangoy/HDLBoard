// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Spawning and managing GHDL child processes.
 * ../../docs/ghdl_implementation_plan.md § 7.4 / § 11 (security).
 *
 * `spawn(cmd, argsArray, { cwd })` only, everywhere — never a shell
 * string. No source content, filename, or generic value is ever
 * concatenated into a command line. Do not "simplify" this to `exec`.
 */

import { spawn } from 'node:child_process';
import { childEnv } from './childEnv.js';
import { createBatchHandle, createRunHandle, type BatchHandle, type RunHandle } from './runtime.js';
import { resolveGhdlExe } from './ghdlPath.js';
import type { SpiFileNames } from './spi/spiRun.js';

/**
 * Which GHDL to run. `'ghdl'` means "whatever is on PATH", which is what
 * every non-desktop deployment wants and what `GHDL_DIR` / `GHDL_EXE`
 * let an operator override. The packaged Windows app is the case that
 * needs more: it ships its own GHDL under `resources/ghdl/` and must not
 * depend on the student having installed one, so Electron passes that
 * directory to `startBackend()`, which calls `setGhdlExe()` before
 * anything can spawn.
 */
let ghdlExe = resolveGhdlExe(process.env);

export function setGhdlExe(path: string): void {
  ghdlExe = path;
}

/** The resolved executable. */
export function getGhdlExe(): string {
  return ghdlExe;
}

/** What `ghdl -r` runs, where, and with which options: the same as the run's `-a` and `-e` (engines/ghdlFlags.ts). */
export interface GhdlRunTarget {
  readonly cwd: string;
  readonly entityName: string;
  readonly flags: readonly string[];
}

/** The generics that connect the generated board testbench to the session. */
export interface BoardGenerics {
  readonly inputFile: string;
  readonly outputFile: string;
  readonly pollIntervalNs: number;
  readonly minDwellNs: number;
  readonly heartbeatFile: string;
  /** Empty when there is no FIFO (stdin pacing). */
  readonly pacingFile: string;
  /** The RS232 terminal's files, absolute; only those of a model the testbench has (docs/impl_rs232_terminal.md § 7.1). */
  readonly uart?: { readonly inFile?: string; readonly ackFile?: string; readonly rxFile?: string };
  /** The SPI memory's files, when the testbench has one (docs/impl_spi_memory.md § 2). */
  readonly spi?: SpiFileNames;
  /** Where the testbench logs the inputs it applies, for a replay after an error (docs/impl_values_at_error.md § 4.1). */
  readonly stimLogFile?: string;
}

/** `-guart_in_file=…` and its kin, for each file given: GHDL rejects a generic passed empty. */
function uartGenericArgs(uart: BoardGenerics['uart']): string[] {
  if (uart === undefined) return [];
  const pairs: Array<[string, string | undefined]> = [['uart_in_file', uart.inFile], ['uart_ack_file', uart.ackFile], ['uart_rx_file', uart.rxFile]];
  return pairs.flatMap(([name, path]) => (path === undefined ? [] : [`-g${name}=${path}`]));
}

/** A testbench may end at any moment: its memory writes its files after each command. */
export const SPI_FLUSH_COMMANDS_ARG = '-gspi_flush_commands=true';

/** `-gspi_seed_file=…` and its kin, for a testbench with the SPI memory. */
export function spiGenericArgs(spi: SpiFileNames | undefined): string[] {
  return spi === undefined ? [] : [`-gspi_seed_file=${spi.seed}`, `-gspi_log_file=${spi.log}`, `-gspi_state_file=${spi.state}`];
}

/**
 * Starts the persistent, free-running simulation — Candidate A
 * (§ 5.4.1). Not awaited to completion: the process runs until `kill()`
 * is called (Stop/Reset/session teardown), which is the whole point of
 * this architecture over re-simulating from t=0.
 */
export function startPersistentRun({ cwd, entityName, flags }: GhdlRunTarget, generics: BoardGenerics): RunHandle {
  const child = spawn(
    ghdlExe,
    [
      '-r',
      ...flags,
      entityName,
      `-ginput_file=${generics.inputFile}`,
      `-goutput_file=${generics.outputFile}`,
      `-gpoll_interval_ns=${generics.pollIntervalNs}`,
      `-gmin_dwell_ns=${generics.minDwellNs}`,
      `-gheartbeat_file=${generics.heartbeatFile}`,
      // Omitted rather than passed empty when there is no FIFO (Windows,
      // which paces through stdin instead — see session.ts's PACING):
      // `-gpacing_file=` with no value is a hard "missing value in generic
      // override option" from GHDL, not an empty string. The generic's own
      // declared default in tbTemplate.ts is already `""`, which is exactly
      // the "no FIFO" state.
      ...(generics.pacingFile ? [`-gpacing_file=${generics.pacingFile}`] : []),
      ...uartGenericArgs(generics.uart),
      ...spiGenericArgs(generics.spi),
      ...(generics.stimLogFile ? [`-gstim_log_file=${generics.stimLogFile}`] : []),
    ],
    { cwd, env: childEnv() },
  );

  return createRunHandle(child);
}

/**
 * Runs a design directly — `ghdl -r <entityName>`, no generated wrapper,
 * no board polling. For a genuinely portless entity (`session.ts` only
 * calls this when the resolved top declares zero ports at all): a design
 * with real board ports still gets `startPersistentRun`'s wrapper, since
 * *something* has to supply `CLOCK_50`/`SW`/`KEY` for it to do anything.
 * A portless entity supplies its own stimuli (the classic self-contained
 * testbench shape — this file's own `stim_proc`, say), so wrapping it in
 * anything would be redundant at best and an elaboration error at worst.
 *
 * Bounded by `timeoutMs`, unlike the persistent run: this process is
 * expected to reach quiescence and exit on its own, and without our own
 * infinite polling loop keeping it alive, a design bug (an unconditional
 * loop with no `wait`) has nothing else to save it from a hang.
 */
export function runBatch(
  { cwd, entityName, flags }: GhdlRunTarget,
  onOutput: (line: string) => void,
  timeoutMs: number,
  runOptions: readonly string[] = [],
): BatchHandle {
  // Run options such as `--wave=` follow the entity name: they belong to the simulation, not to GHDL.
  const child = spawn(ghdlExe, ['-r', ...flags, entityName, ...runOptions], { cwd, env: childEnv() });
  return createBatchHandle(child, onOutput, timeoutMs);
}
