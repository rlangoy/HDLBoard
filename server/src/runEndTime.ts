// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The simulated time a run's output line names, so the waveform can reach the run's end
 * (docs/impl_testbench_run_fixes.md § 3). A GHW waveform stops at its last change: a
 * testbench that changes nothing after 200 ms and finishes at 300 ms would otherwise end
 * at 200 ms. Pure.
 *
 *   tb.vhd:39:9:@200ns:(assertion failure): boom        GHDL report or assertion
 *   simulation finished @300ms                           GHDL, std.env.finish
 *   simulation stopped @5ns with status 1                GHDL, std.env.stop(1)
 *   ghdl:info: simulation stopped by --stop-time @1us    GHDL, a stop time
 *   tb.v:8: $finish called at 300000 (1ps)               Icarus, $finish / $stop
 */

const FS_PER_UNIT: Readonly<Record<string, bigint>> = {
  fs: 1n,
  ps: 1_000n,
  ns: 1_000_000n,
  us: 1_000_000_000n,
  ms: 1_000_000_000_000n,
  sec: 1_000_000_000_000_000n,
  s: 1_000_000_000_000_000n,
  min: 60_000_000_000_000_000n,
  hr: 3_600_000_000_000_000_000n,
};

const TIME = String.raw`(\d+(?:\.\d+)?)(fs|ps|ns|us|ms|sec|min|hr)`;
/** `file.vhd:39:9:@200ns:(report note): …` – the time field of a report, not text inside one. */
const GHDL_REPORT = new RegExp(String.raw`^[^:\s][^@]*?\.vhdl?:\d+:\d+:@${TIME}:\((?:report|assertion) `, 'i');
/** `simulation finished @300ms`, `simulation stopped @5ns with status 1`, `…stopped by --stop-time @1us`. */
const GHDL_END = new RegExp(String.raw`^(?:[^:]*:(?:info|note):\s*)?simulation (?:finished|stopped)\b[^@]*@${TIME}\b`, 'i');
/** `tb.v:8: $finish called at 300000 (1ps)`: the time in the unit printed after it. */
const ICARUS_END = /\$(?:finish|stop) called at (\d+) \((1|10|100)(fs|ps|ns|us|ms|s)\)\s*$/;

/** The time `line` names, in femtoseconds, or undefined when it names none (or a nonsense one). */
export function lineTimeFs(line: string): number | undefined {
  const ghdl = GHDL_REPORT.exec(line) ?? GHDL_END.exec(line);
  if (ghdl) return femtoseconds(ghdl[1], FS_PER_UNIT[ghdl[2].toLowerCase()]);
  const icarus = ICARUS_END.exec(line);
  if (icarus) return femtoseconds(icarus[1], BigInt(icarus[2]) * FS_PER_UNIT[icarus[3]]);
  return undefined;
}

const DECIMAL_BASE = 10n;
const NONE = 0n;

/**
 * `digits` (perhaps with a decimal point) of a unit of `unitFs`, exactly: `1.5ns` is
 * 1500000, and a time that is no whole number of femtoseconds (`0.5fs`) is no time.
 */
function femtoseconds(digits: string, unitFs: bigint): number | undefined {
  const [whole, fraction = ''] = digits.split('.');
  const scaled = BigInt(whole + fraction) * unitFs;
  const divisor = DECIMAL_BASE ** BigInt(fraction.length);
  return scaled % divisor === NONE ? Number(scaled / divisor) : undefined;
}

/** The later of a run's time so far and the one `line` names. */
export function laterTime(sofar: number | undefined, line: string): number | undefined {
  const fs = lineTimeFs(line);
  if (fs === undefined) return sofar;
  return sofar === undefined ? fs : Math.max(sofar, fs);
}
