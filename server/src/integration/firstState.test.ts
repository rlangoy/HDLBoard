// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The generated testbench's input and output steps on the real simulators: the state it
 * publishes with an input's number is the one that input gives, and a timed input is held
 * exactly as long as it says. Each design ends its own run between the first poll and the
 * second, so the state that is read is the first one: nothing here is a race.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, test, type TestContext } from 'node:test';
import { DEFAULT_BOARD_IO } from '../engines/boardPorts.js';
import { ghdlEngine } from '../engines/ghdlEngine.js';
import type { BoardFiles, BoardTiming, SimEngine } from '../engines/types.js';
import { verilogEngine } from '../engines/verilogEngine.js';
import { setGhdlExe } from '../ghdl.js';
import type { VhdlFileInput } from '../protocol.js';
import { icarusForTests } from '../testSupport/icarus.js';
import { requireTool } from '../testSupport/requireTool.js';
import { makeTempDir } from '../testSupport/sessionDir.js';
import { setToolPaths } from '../verilog/tools.js';

const ghdl = requireTool('ghdl');
const icarus = icarusForTests();

const FILES: BoardFiles = { input: 'input.txt', output: 'output.txt', heartbeat: 'heartbeat.txt' };
/** The designs end at 18 ms: after this poll, and before the run would wait for its first pacing grant at 20 ms. */
const ONE_POLL: BoardTiming = { pollIntervalNs: 15_000_000, minDwellNs: 10_000 };
const ENDS_WITHIN_MS = 10_000;
/** Starts the long queue at 1 ms; a step that misses its time waits a whole poll more. */
const EARLY_POLL: BoardTiming = { pollIntervalNs: 1_000_000, minDwellNs: 10_000 };
const LONG_QUEUE_STEPS = 150;
const STEP_HOLD_NS = 1_000;
const STEP_HOLD_PS = STEP_HOLD_NS * 1_000;
const PS_PER_MS = 1_000_000_000;

const KEYS_RELEASED = '1111';
const PATTERN = '1010101010';
const INVERTED = '0101010101';

interface Language {
  readonly name: string;
  readonly skip: string | false;
  readonly engine: SimEngine;
  /** SW to LEDR through signals that each take a step of their own. */
  readonly chained: VhdlFileInput;
  /** Prints `at <ms> <ps within it>` whenever SW changes: in one number it would overflow a VHDL integer. */
  readonly timed: VhdlFileInput;
  /** How long after the poll interval the first input is applied: the Verilog testbench starts 1 ns late. */
  readonly firstInputPs: number;
}

const vhdlDesign = (declarations: string, body: string): string => `library ieee;
use ieee.std_logic_1164.all;
entity d is
    port (SW : in std_logic_vector(9 downto 0); LEDR : out std_logic_vector(9 downto 0));
end entity;
architecture rtl of d is
${declarations}
begin
${body}
    process
    begin
        wait for 18 ms;
        std.env.finish;
    end process;
end architecture;
`;

const verilogDesign = (body: string): string => `module d (input wire [9:0] SW, output wire [9:0] LEDR);
${body}
  initial #18000000 $finish;
endmodule
`;

const LANGUAGES: readonly Language[] = [
  {
    name: 'VHDL',
    skip: ghdl.skip,
    engine: ghdlEngine,
    chained: {
      name: 'd.vhd',
      content: vhdlDesign('    signal first, second : std_logic_vector(9 downto 0);', '    first <= SW;\n    second <= first;\n    LEDR <= second;'),
    },
    timed: {
      name: 'd.vhd',
      content: vhdlDesign(
        '',
        `    LEDR <= SW;
    process (SW)
    begin
        if now > 0 ns then
            report "at " & integer'image(now / 1 ms) & " " & integer'image((now - (now / 1 ms) * 1 ms) / 1 ps);
        end if;
    end process;`,
      ),
    },
    firstInputPs: 0,
  },
  {
    name: 'Verilog',
    skip: icarus.skip,
    engine: verilogEngine,
    chained: {
      name: 'd.v',
      content: verilogDesign('  reg [9:0] first, second;\n  always @* first <= SW;\n  always @* second <= first;\n  assign LEDR = second;'),
    },
    timed: {
      name: 'd.v',
      content: verilogDesign('  assign LEDR = SW;\n  always @(SW) if ($realtime > 0) $display("at %0d %0.0f", $rtoi($realtime / 1000000.0), ($realtime - 1000000.0 * $floor($realtime / 1000000.0)) * 1000.0);'),
    },
    firstInputPs: 1_000,
  },
];

interface BoardInputs {
  readonly design: VhdlFileInput;
  /** The lines of the input file. */
  readonly queue: readonly string[];
  readonly timing?: BoardTiming;
  /** Keeps replacing the input file while the run reads it, as the backend does at every acknowledgement. */
  readonly replaceQueue?: boolean;
}

/** What Windows answers when the simulator has the file open. */
const HELD_OPEN = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Replaces `file` with `content`; false when the simulator has it open just then. */
function replaceFile(file: string, content: string): boolean {
  writeFileSync(`${file}.tmp`, content);
  try {
    renameSync(`${file}.tmp`, file);
    return true;
  } catch (error) {
    if (!HELD_OPEN.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
    return false;
  }
}

/** True while the run in `dir` has applied some of the long queue's inputs, but not all. */
function isApplyingQueue(dir: string): boolean {
  const output = join(dir, FILES.output);
  if (!existsSync(output)) return false;
  const applied = Number(readFileSync(output, 'utf8').trim().split(' ')[1] ?? 0);
  return applied > 0 && applied < LONG_QUEUE_STEPS;
}

/** Replaces the input file again and again until the returned function is called: how often it did while the queue was applied. */
function keepReplacing(dir: string, content: string): () => number {
  const file = join(dir, FILES.input);
  let stopped = false;
  let replaced = 0;
  const next = () => {
    if (stopped) return;
    const wasApplying = isApplyingQueue(dir);
    if (replaceFile(file, content) && wasApplying && isApplyingQueue(dir)) replaced += 1;
    setImmediate(next);
  };
  next();
  return () => {
    stopped = true;
    return replaced;
  };
}

/** Runs `design` with `queue` as its inputs until it ends: the state it published and what it printed. */
async function runToEnd(t: TestContext, engine: SimEngine, { design, queue, timing = ONE_POLL, replaceQueue = false }: BoardInputs) {
  const session = makeTempDir('hdlboard-first-state-');
  t.after(() => session.cleanup());
  const dir = session.path;
  const prepared = await engine.prepare({ board: DEFAULT_BOARD_IO, dir, files: [design], topFile: design.name });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const lines = queue.map((line) => `${line}\n`).join('');
  writeFileSync(join(dir, FILES.input), lines);
  const run = engine.startBoardRun({ ...prepared.plan, timing }, FILES);
  const stopReplacing = replaceQueue ? keepReplacing(dir, lines) : () => 0;
  const printed: string[] = [];
  run.onOutput((line) => printed.push(line));
  const backstop = setTimeout(() => run.kill(), ENDS_WITHIN_MS);
  const exit = await new Promise<{ code: number | null; stderr: string }>((resolve) => run.onExit((code, stderr) => resolve({ code, stderr })));
  clearTimeout(backstop);
  const replaced = stopReplacing();
  assert.equal(exit.code, 0, `the run did not end by itself: ${exit.stderr}`);
  return { state: readFileSync(join(dir, FILES.output), 'utf8').trim(), printed, replaced };
}

/** The simulated times, in ps, that a `timed` design printed. */
function changeTimes(printed: readonly string[]): number[] {
  const matches = printed.map((line) => /\bat (\d+) (\d+)$/.exec(line)).filter((match) => match !== null);
  return matches.map(([, ms, ps]) => Number(ms) * PS_PER_MS + Number(ps));
}

for (const { name, skip, engine, chained, timed, firstInputPs } of LANGUAGES) {
  describe(`${name}: a board run's inputs and the state it publishes`, { skip }, () => {
    before(() => {
      if (ghdl.exe) setGhdlExe(ghdl.exe);
      setToolPaths(icarus.tools);
    });

    test('the first state with the number of an input has the LEDs of that input', async (t) => {
      const { state } = await runToEnd(t, engine, { design: chained, queue: [`1 ${PATTERN}${KEYS_RELEASED}`] });
      assert.match(state, new RegExp(`^${PATTERN}[01]+ 1$`));
    });

    test('timed inputs follow each other after exactly their hold times', async (t) => {
      const queue = [`1 ${PATTERN}${KEYS_RELEASED} 1`, `2 ${INVERTED}${KEYS_RELEASED} 25`, `3 ${PATTERN}${KEYS_RELEASED}`];
      const { printed } = await runToEnd(t, engine, { design: timed, queue });
      const times = changeTimes(printed);
      assert.deepEqual(times, [0, 1_000, 26_000].map((offset) => ONE_POLL.pollIntervalNs * 1_000 + firstInputPs + offset), printed.join('\n'));
    });

    test('hold times stay exact while the input file is being replaced', async (t) => {
      const queue = Array.from({ length: LONG_QUEUE_STEPS }, (_, index) => `${index + 1} ${index % 2 === 0 ? PATTERN : INVERTED}${KEYS_RELEASED} ${STEP_HOLD_NS}`);
      const { printed, replaced } = await runToEnd(t, engine, { design: timed, queue, timing: EARLY_POLL, replaceQueue: true });
      const times = changeTimes(printed);
      assert.ok(replaced > 0, 'the input file was never replaced while the queue was applied');
      assert.equal(times.length, LONG_QUEUE_STEPS);
      const gaps = times.slice(1).map((time, index) => time - (times[index] ?? 0));
      assert.deepEqual([...new Set(gaps)], [STEP_HOLD_PS]);
    });
  });
}
