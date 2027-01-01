// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The run side of the Verilog engine: starting `vvp` on a compiled simulation
 * (docs/Verilog_implementation_plan.md § 5.4 step 3, § 5.6). A thin process layer —
 * it builds the command line and hands the child to the shared handle wrappers in
 * `runtime.ts`. `spawn` with an argument array only, never a shell string.
 */

import { spawn } from 'node:child_process';
import { childEnv } from '../childEnv.js';
import type { BoardFiles, BoardTiming } from '../engines/types.js';
import { createBatchHandle, createRunHandle, type BatchHandle, type RunHandle } from '../runtime.js';
import { SIMULATION_FILE_NAME } from './fileNames.js';
import { runtimeFlags, type ToolPaths } from './toolPaths.js';

/**
 * `-n`: `$stop` ends the simulation like `$finish` instead of opening an interactive
 * prompt nobody can answer. `-i`: unbuffered output — through a pipe `vvp` otherwise
 * holds a design's `$display` text back until it exits, so nothing appears while it
 * runs (M4).
 */
const NON_INTERACTIVE_UNBUFFERED = ['-n', '-i'];

export interface BoardRunRequest {
  /** The session directory, where `sim.vvp` and the exchange files live. */
  readonly dir: string;
  readonly files: BoardFiles;
  readonly timing: BoardTiming;
  /** The RS232 terminal's models the wrapper has; absent, none. */
  readonly uart?: { readonly rx: boolean; readonly tx: boolean };
}

export interface BatchRunRequest {
  readonly dir: string;
  /** A batch run is expected to reach its own end; this stops one that does not. */
  readonly timeoutMs: number;
  /** `+name=value` arguments for the simulation: the waveform helper's file name. */
  readonly plusargs?: readonly string[];
}

/**
 * Settings reach the generated testbench as `+name=value` plusargs — no recompile per
 * run, and every file name relative to `cwd` (M11).
 */
export function boardRunArguments(tools: ToolPaths, files: BoardFiles, timing: BoardTiming): string[] {
  return [
    ...runtimeFlags(tools),
    ...NON_INTERACTIVE_UNBUFFERED,
    SIMULATION_FILE_NAME,
    `+input_file=${files.input}`,
    `+output_file=${files.output}`,
    `+heartbeat_file=${files.heartbeat}`,
    `+poll_interval_ns=${timing.pollIntervalNs}`,
    `+min_dwell_ns=${timing.minDwellNs}`,
  ];
}

/** The RS232 terminal's files, for the models the wrapper has (docs/impl_rs232_terminal.md § 7.1). */
export function uartPlusargs({ files, uart }: Pick<BoardRunRequest, 'files' | 'uart'>): string[] {
  if (files.uart === undefined || uart === undefined) return [];
  return [
    ...(uart.rx ? [`+uart_in_file=${files.uart.queue}`, `+uart_ack_file=${files.uart.ack}`] : []),
    ...(uart.tx ? [`+uart_rx_file=${files.uart.log}`] : []),
  ];
}

/** The SPI memory's files, when the run has one (docs/impl_spi_memory.md § 2). */
export function spiPlusargs({ spi }: Pick<BoardFiles, 'spi'>): string[] {
  return spi === undefined ? [] : [`+spi_seed_file=${spi.seed}`, `+spi_log_file=${spi.log}`, `+spi_state_file=${spi.state}`];
}

/** A testbench may end at any moment: its memory writes its files after each command. */
export const SPI_FLUSH_COMMANDS_PLUSARG = '+spi_flush_commands';

export function batchRunArguments(tools: ToolPaths, plusargs: readonly string[] = []): string[] {
  return [...runtimeFlags(tools), ...NON_INTERACTIVE_UNBUFFERED, SIMULATION_FILE_NAME, ...plusargs];
}

/**
 * Starts the persistent, free-running board simulation. Not awaited to completion: it
 * runs until `kill()` (Stop, Reset, teardown) — or until the design ends it itself with
 * `$finish`, which the handle reports through `onExit`.
 */
export function startVerilogBoardRun(tools: ToolPaths, request: BoardRunRequest): RunHandle {
  const args = [...boardRunArguments(tools, request.files, request.timing), ...uartPlusargs(request), ...spiPlusargs(request.files)];
  return createRunHandle(spawn(tools.vvp, args, { cwd: request.dir, env: childEnv() }));
}

/** Starts a standalone testbench, forwarding each line it prints to `onOutput`. */
export function startVerilogBatchRun(tools: ToolPaths, request: BatchRunRequest, onOutput: (line: string) => void): BatchHandle {
  const child = spawn(tools.vvp, batchRunArguments(tools, request.plusargs), { cwd: request.dir, env: childEnv() });
  return createBatchHandle(child, onOutput, request.timeoutMs);
}
