// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Every message of the design check (docs/impl_sim_only_warnings.md § 5.2), one
 * entry per construct: what the student reads after the line, and in the tooltip
 * why the board can't run it and what to write instead. English; one file is all a
 * translation needs. Pure.
 */

import type { QuartusPackage, RegisterProblem, RegisterProblemKind, SensitivityProblem, SimOnlyConstructId, SimulatorClock } from './types';

/** The rate of HDLBoard's slow clock (docs/ghdl_implementation_plan.md § 3.2). */
const SIMULATOR_CLOCK_HZ = 500;
const HZ_PER_MHZ = 1_000_000;

/** A name as code: `count` in backticks. */
const code = (name: string) => `\`${name}\``;

export interface ConstructText {
  /** Shown after the line: one short sentence. */
  readonly headline: string;
  /** The tooltip: why the FPGA can't do it, and what to write instead. */
  readonly explanation: string;
}

const COUNT_CYCLES = "On the board, count cycles of the board's clock instead: at 50 MHz, 1 ms is 50 000 cycles.";
const NO_FILES = 'The FPGA has no file system, so this only works in the simulator.';
const SIM_RUNS = 'The simulator runs it anyway, but synthesis stops here.';
const BUILT_FROM_LATCHES = 'It still builds and runs, but from latches instead of a flip-flop: its start-up value is undefined.';
/** The register problems that build anyway (registerShared.ts keeps them quiet). */
const BUILDS: ReadonlySet<RegisterProblemKind> = new Set(['set-and-reset', 'async-load']);
const SAMPLE_IT = "To react to a button press, sample the button on the board's clock and compare it with its value one clock earlier.";
const NO_END = 'Hardware runs for as long as it has power; there is no simulation to end.';

/** What a register may have (§ 3.4), worded once: the headline's rule and the tooltip's first line. */
const ONE_EDGE = 'one clock edge, plus an optional asynchronous reset or set';
const RULE = `a register allows ${ONE_EDGE}`;
const ALLOWED = `Allowed: ${ONE_EDGE} tested as a level before it:`;
const VHDL_ALLOWED = [
  "  if rst = '0' then             -- reset or set: optional, a level",
  '  elsif rising_edge(clk) then   -- the one clock edge, last',
].join('\n');
const VERILOG_ALLOWED = [
  '  always @(posedge clk or negedge rst_n)',
  '    if (!rst_n) …   // reset or set: optional, tested first',
  '    else …          // the one clock edge',
].join('\n');
const LATCH_FIX = 'A latch holds the previous value. If the output should depend only on the current inputs, assign it on every path. Add an `else` branch or set a default value before the `if` or `case`. For a clocked register, use `always @(posedge clk)`.';

const USE_STAR = '`always @(*)` lists every signal the block uses, so none can be forgotten. If the block should store a value on a clock, write `always @(posedge clk)` instead.';

export const CONSTRUCT_TEXT: Readonly<Record<SimOnlyConstructId, ConstructText>> = {
  'vhdl-wait-for': { headline: '`wait for` only works in simulation.', explanation: `The FPGA has no timer that \`wait for\` could use, so synthesis rejects this process. ${COUNT_CYCLES}` },
  'vhdl-wait-forever': { headline: '`wait;` only works in simulation.', explanation: 'A bare `wait;` stops the process for good. Hardware never stops: write a clocked process that holds its value instead.' },
  'vhdl-wait-until': { headline: 'This `wait` only works in simulation.', explanation: 'On the FPGA a process can only wait for one clock edge, as its only wait: `wait until rising_edge(clk);`. Use a clocked process with a state machine instead.' },
  'vhdl-clock-gen': { headline: 'A clock made with `after` only works in simulation.', explanation: 'On the board the clock comes from a pin, such as CLOCK_50. Use the board\'s clock input instead of generating one.' },
  'vhdl-file-io': { headline: 'File reading and writing only works in simulation.', explanation: `${NO_FILES} To fill a ROM, write its contents as a constant array. For a memory file (.hex), Generate HDL › Create VHDL memory package writes it.` },
  'vhdl-end-sim': { headline: 'Ending the simulation only works in simulation.', explanation: NO_END },
  'vhdl-now': { headline: '`now` only works in simulation.', explanation: `\`now\` is the simulator's clock. The FPGA has no such time. ${COUNT_CYCLES}` },
  'vhdl-access': { headline: 'Pointers only work in simulation.', explanation: 'Access types, `new` and `deallocate` need memory that grows while the design runs. Hardware is fixed: use a signal or an array of a fixed size.' },
  'vhdl-protected': { headline: 'Protected types only work in simulation.', explanation: 'A protected type is a simulation object with procedures. Synthesis can\'t build it: use signals and processes.' },
  'vhdl-random': { headline: '`uniform` only works in simulation.', explanation: 'Random numbers from `math_real` are computed by the simulator. On the board, use a pseudo-random generator such as an LFSR.' },
  'vhdl-real-signal': { headline: 'A `real` signal only works in simulation.', explanation: 'The FPGA has no floating point wires. Use `unsigned`, `signed` or `integer` with a fixed range instead. `real` constants and generics are fine.' },
  'vhdl-edge-template': { headline: `This \`if\` has a second clock edge, or a branch after the edge: ${RULE}.`, explanation: [ALLOWED, VHDL_ALLOWED, `${SIM_RUNS} ${SAMPLE_IT}`].join('\n') },
  'vhdl-after': { headline: '`after` is ignored on the hardware.', explanation: 'Synthesis drops the delay, so on the board the signal changes at once. Only the simulation shows the delay.' },
  'vhdl-report': { headline: '`report` / `assert` only print in simulation.', explanation: 'Synthesis ignores them. They are harmless; the board just never prints them.' },
  'vlog-delay': { headline: 'A `#` delay only works in simulation.', explanation: `The FPGA has no timer that a \`#\` delay could use, so synthesis rejects it. ${COUNT_CYCLES}` },
  'vlog-event-wait': { headline: 'This wait only works in simulation.', explanation: 'On the FPGA an `always` block waits for its sensitivity list only, at its start. Use `always @(posedge clk)` with a state machine instead.' },
  'vlog-clock-gen': { headline: 'A clock made with `#` only works in simulation.', explanation: 'On the board the clock comes from a pin, such as CLOCK_50. Use the board\'s clock input instead of generating one.' },
  'vlog-file-io': { headline: 'File reading and writing only works in simulation.', explanation: `${NO_FILES} To fill a ROM, use \`$readmemh\` in an \`initial\` block, or a case statement.` },
  'vlog-end-sim': { headline: '`$finish` only works in simulation.', explanation: NO_END },
  'vlog-time': { headline: '`$time` only works in simulation.', explanation: `\`$time\` is the simulator's clock. The FPGA has no such time. ${COUNT_CYCLES}` },
  'vlog-random': { headline: '`$random` only works in simulation.', explanation: 'Random numbers are computed by the simulator. On the board, use a pseudo-random generator such as an LFSR.' },
  'vlog-verification': { headline: 'This statement only works in simulation.', explanation: '`force`, `fork`, `event`, `class` and the other verification statements are for testbenches; synthesis does not accept them.' },
  'vlog-real': { headline: 'A `real` variable only works in simulation.', explanation: 'The FPGA has no floating point wires. Use a vector of a fixed width instead. A `real` parameter is fine.' },
  'vlog-edge-template': { headline: `The \`if\` tests none of the edges of the \`always\`: ${RULE}.`, explanation: [ALLOWED, VERILOG_ALLOWED, `${SIM_RUNS} ${SAMPLE_IT}`].join('\n') },
  'vlog-level-storage': { headline: 'This `always` block can store a value in a latch.', explanation: LATCH_FIX },
  'vlog-sensitivity-list': { headline: 'A signal is missing in `@( … )`: write `always @(*)`.', explanation: USE_STAR },
  'vhdl-quartus-package': { headline: 'Quartus Prime Lite has no such package: it stops at this line.', explanation: 'The simulator has this VHDL-2008 package, but Quartus Prime Lite does not.' },
  'vlog-assign-delay': { headline: 'The `#` delay is ignored on the hardware.', explanation: 'Synthesis drops the delay, so on the board the wire changes at once. Only the simulation shows the delay.' },
  'vlog-display': { headline: '`$display` only prints in simulation.', explanation: 'Synthesis ignores it. It is harmless; the board just never prints it.' },
  'vlog-clocked-delay': { headline: 'The `#` delay only shows in simulation.', explanation: 'Synthesis ignores a delay in `q <= #1 d;`. On the board the register still changes at the clock edge, as in the simulation, so it is harmless. Some designs write it to make waveforms easier to read.' },
  'sim-clock': { headline: 'This clock only exists in the simulator: the board has no such pin.', explanation: "HDLBoard adds a slow clock so a design can count slowly enough to watch. The FPGA board has no such clock pin. On the board, use the board's own clock and count its cycles." },
  'synth-check': { headline: 'Synthesis cannot build this line as written.', explanation: 'The synthesis check at Start found it. Its own message is in the problem card.' },
};

/** Who the tooltip says the message is from: HDLBoard's own check, not the compiler. */
export const CHECK_SOURCE = 'HDLBoard design check';

/** The console line at Start for one SIM-only file. */
export const simOnlySummary = (fileName: string, lines: number): string =>
  `${fileName} is SIM-only: ${lines} ${lines === 1 ? 'line only works' : 'lines only work'} in simulation; they run here but not on the board.`;

/** A signal with more than one driver (§ 8.1): the warning on each of its drivers. */
export function multipleDriversText(signal: string, otherLines: readonly number[]): ConstructText {
  const others = otherLines.length === 1 ? `line ${otherLines[0]}` : `lines ${otherLines.join(', ')}`;
  return {
    headline: `\`${signal}\` has more than one driver.`,
    explanation: `\`${signal}\` is also driven on ${others}. On the FPGA a signal is one wire with one source, so synthesis refuses two ("multiple constant drivers", "multi-driven net"). In the simulator the value turns into X. Drive it from one process, or one statement: combine the cases with if / else, or \`when … else\`.`,
  };
}

/** 100000 as `100 000`, as the other messages write numbers. */
const grouped = (n: number): string => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');

/**
 * A read of the board's simulator-only clock (§ 3.5): what it is, and the fix in the
 * board's own clock, with the count that gives the same rate.
 */
export function simulatorClockText({ name, board }: SimulatorClock): ConstructText {
  const cycles = grouped((board.mhz * HZ_PER_MHZ) / SIMULATOR_CLOCK_HZ);
  return {
    headline: `${code(name)} only exists in the simulator: the board has no such clock pin.`,
    explanation: [
      `HDLBoard adds ${code(name)} (${SIMULATOR_CLOCK_HZ} Hz) so a design can count slowly enough to watch. The FPGA board has no such pin, so the design can't be built as it is.`,
      `On the board, use ${code(board.port)} (${board.mhz} MHz) instead, and count ${cycles} of its cycles for each tick of ${code(name)}.`,
    ].join('\n'),
  };
}

/** What Quartus Prime Lite does with the package: Error 10481, with VHDL-2008 on too (§ 3.6). */
const QUARTUS_STOPS = (count: number): string =>
  `The simulator has ${count === 1 ? 'this VHDL-2008 package' : 'these VHDL-2008 packages'}, but Quartus Prime Lite 25.1, the DE1-SoC's tool, does not: it stopped here with Error 10481, even in VHDL-2008 mode.`;

/** After advice to use `ieee.numeric_std`: `std_logic_arith`, of older course templates, has an `unsigned` too (Error 10621, § 3.6). */
const BESIDE_ARITH =
  ' Beside `ieee.std_logic_arith` or `ieee.numeric_bit`, whose `unsigned` and `signed` have the same names, neither is seen:' +
  ' write `ieee.numeric_std.unsigned(A)`, or remove that `use` clause if nothing else needs it.';

/** Calculating with `numeric_std` in place of a fixed- or floating-point package. */
const SIGNED_OR_UNSIGNED = 'with `signed` or `unsigned` from `ieee.numeric_std` instead (`use ieee.numeric_std.all;`)';

/** What to write instead of each package, for Quartus Prime Lite: in a `use` clause and in a name in the code alike. */
const INSTEAD: Readonly<Record<QuartusPackage, string>> = {
  numeric_std_unsigned:
    'Use `ieee.numeric_std` instead (`use ieee.numeric_std.all;`), and calculate with `unsigned`, the result converted to the type it is assigned to:' +
    ' `std_logic_vector(unsigned(A) + unsigned(B))` into a `std_logic_vector`,' +
    ' `std_ulogic_vector(unsigned(A) + unsigned(B))` into a `std_ulogic_vector`,' +
    ' `to_integer(unsigned(A))` for a number.' +
    BESIDE_ARITH,
  numeric_bit_unsigned:
    'Use `ieee.numeric_bit` instead (`use ieee.numeric_bit.all;`), and calculate with its `unsigned`: `bit_vector(unsigned(A) + unsigned(B))`, `to_integer(unsigned(A))`.' +
    ' Beside `ieee.numeric_std` or `ieee.std_logic_arith`, whose `unsigned` has the same name, neither is seen: write `ieee.numeric_bit.unsigned(A)`.',
  fixed_pkg: `For fixed point, calculate ${SIGNED_OR_UNSIGNED}, and keep track of the binary point yourself.${BESIDE_ARITH}`,
  float_pkg: `Calculate ${SIGNED_OR_UNSIGNED}, in fixed point: keep track of the binary point yourself.${BESIDE_ARITH}`,
  fixed_float_types: `It goes with \`fixed_pkg\` and \`float_pkg\`: calculate ${SIGNED_OR_UNSIGNED}, and keep track of the binary point yourself.${BESIDE_ARITH}`,
};

/** `use ieee.numeric_std_unsigned.all;` in a design: Quartus Prime Lite stops at it, and what to write instead. */
export function quartusPackageText(packages: readonly QuartusPackage[]): ConstructText {
  return {
    headline: `Quartus Prime Lite has no ${listed(packages)}: it stops at this line.`,
    explanation: [QUARTUS_STOPS(packages.length), ...packages.map((pkg) => INSTEAD[pkg])].join('\n'),
  };
}

/** `` `a` ``, `` `a` and `b` ``, `` `a`, `b` and `c` ``. */
function listed(names: readonly string[]): string {
  const quoted = names.map((n) => `\`${n}\``);
  return quoted.length <= 1 ? (quoted[0] ?? '') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/** More names than this are counted, so the message stays one line. */
const MAX_NAMES = 3;

const listedShort = (names: readonly string[]): string =>
  names.length <= MAX_NAMES ? listed(names) : `${names.slice(0, MAX_NAMES).map(code).join(', ')} and ${names.length - MAX_NAMES} more`;

/** `always @(a)` with a block that also uses `b`: what the simulator does now, and the list that is always right. */
export function sensitivityText({ missing, assigned }: SensitivityProblem): ConstructText {
  const [it, changes, follows] = missing.length === 1 ? ['it is', 'it changes', 'it'] : ['they are', 'one of them changes', 'them'];
  const [names, outputs] = [listedShort(missing), listedShort(assigned)];
  return {
    headline: `${names} ${missing.length === 1 ? 'is' : 'are'} used here but missing in \`@( … )\`: write \`always @(*)\`.`,
    explanation: [
      `The simulator runs this block only when a signal in \`@( … )\` changes. The block uses ${names}, but ${it} not in the list, so when ${changes}, ${outputs} ${assigned.length === 1 ? 'keeps its old value' : 'keep their old values'}.`,
      `The FPGA builds logic that always follows ${follows}, so the board and the simulator can behave differently.`,
      USE_STAR,
    ].join('\n'),
  };
}

type ClockProblem = Exclude<RegisterProblemKind, 'latch' | 'feedback' | 'missing-edge'>;

const REGISTER_FIX: Readonly<Record<ClockProblem, string>> = {
  'two-clocks': `Choose one of them as the clock, and test the other as a level (a reset or set), as in the template. ${SAMPLE_IT}`,
  'both-edges': 'Use one edge of the clock, `rising_edge` or `falling_edge`, not both.',
  'outside-edge': 'Put the reset or set before the edge, as in the template, and nothing after it. A condition that should act on the clock goes inside the edge branch.',
  'combined-edges': "Test one edge in the condition. An enable is a level: `rising_edge(clk) and en = '1'`.",
  'no-reset-tested': 'Take the signals that are not resets out of `@( … )`, and test them inside the clock edge.',
  'reset-polarity': 'Test the reset at the level its edge goes to: `negedge rst_n` with `if (!rst_n)`, `posedge rst` with `if (rst)`.',
  'set-and-reset': 'Keep one of them asynchronous, before the edge, and test the other inside the clock edge: a synchronous set or reset.',
  'async-load': 'Load a constant in the reset branch, and load the value inside the clock edge, where it is a normal register input.',
};

/** The fixes Verilog says in its own words: it has `posedge` and `negedge`, not `rising_edge` and `falling_edge`. */
const VERILOG_FIX: Readonly<Partial<Record<RegisterProblemKind, string>>> = {
  'both-edges': 'Use one edge of the clock, `posedge` or `negedge`, not both.',
};

interface Words {
  /** `` `count` ``, `` `x` and `y` ``. */
  readonly registers: string;
  readonly many: boolean;
  readonly clocks: readonly string[];
  readonly resetEdge?: 'rising' | 'falling';
}

/** A reset as `@( … )` has it, the level its edge goes to, and the other one: `negedge rst_n` goes low. */
const resetEdge = (w: Words) => `${w.resetEdge === 'falling' ? 'negedge' : 'posedge'} ${w.clocks[0] ?? ''}`;
const levelOf = (w: Words): 'low' | 'high' => (w.resetEdge === 'falling' ? 'low' : 'high');
const otherLevel = (w: Words): 'low' | 'high' => (levelOf(w) === 'low' ? 'high' : 'low');
/** The `if` that tests a reset at the level its edge goes to: `if (!rst_n)` for `negedge rst_n`. */
const resetTest = (w: Words): string => (levelOf(w) === 'low' ? `if (!${w.clocks[0] ?? ''})` : `if (${w.clocks[0] ?? ''})`);

const changes = (w: Words) => `${w.registers} ${w.many ? 'change' : 'changes'}`;

/** The text after the line: what is wrong, then the rule. */
const REGISTER_HEADLINE: Readonly<Record<RegisterProblemKind, (w: Words) => string>> = {
  'two-clocks': (w) => `${w.registers} ${w.many ? 'use' : 'uses'} two clocks, ${listed(w.clocks)}: ${RULE}.`,
  'both-edges': (w) => `${w.registers} ${w.many ? 'use' : 'uses'} both edges of ${listed(w.clocks)}: ${RULE}.`,
  'outside-edge': (w) => `${changes(w)} outside the clock edge of ${listed(w.clocks)}: ${RULE}, nothing after the edge.`,
  'combined-edges': (w) => `One condition tests the edges of ${listed(w.clocks)} together: ${RULE}.`,
  'no-reset-tested': (w) => `The \`if\` tests none of the edges ${listed(w.clocks)}: ${RULE}, which the \`if\` tests first.`,
  'set-and-reset': (w) => `${w.registers} ${w.many ? 'have' : 'has'} both an asynchronous reset and set, ${listed(w.clocks)}: ${RULE} — one of them, not both.`,
  'async-load': (w) => `${changes(w)} to a value that is not fixed when ${listed(w.clocks)} is active: ${RULE}, which loads a fixed value.`,
  'reset-polarity': (w) => `${code(resetEdge(w))} starts the reset when ${code(w.clocks[0] ?? '')} goes ${levelOf(w)}, but the \`if\` tests it ${otherLevel(w)}: ${RULE}, tested at the level its edge goes to.`,
  latch: (w) => `${w.registers} ${w.many ? 'keep their' : 'keeps its'} previous value without a clock edge. This can create a latch.`,
  'missing-edge': (w) => `${code(w.clocks[0] ?? '')} needs \`posedge\`: without it, this block runs at both edges of the clock.`,
  feedback: (w) => `${w.registers} ${w.many ? 'feed back into themselves' : 'feeds back into itself'} without a clock edge.`,
};

/** The tooltip's pointer at the student's own code. */
const REGISTER_HERE: Readonly<Record<ClockProblem, (w: Words) => string>> = {
  'two-clocks': (w) => `Here: ${code(w.clocks[0])} is one clock, ${code(w.clocks[1])} a second clock → error.`,
  'both-edges': (w) => `Here: the rising and the falling edge of ${code(w.clocks[0])} are two clock edges → error.`,
  'outside-edge': (w) => `Here: ${changes(w)} in a branch after the edge of ${code(w.clocks[0])} → error.`,
  'combined-edges': (w) => `Here: one condition has the edges of ${listed(w.clocks)} → error.`,
  'no-reset-tested': (w) => `Here: ${listed(w.clocks)} are all edges, and the first \`if\` tests none of them → error.`,
  'set-and-reset': (w) => `Here: ${listed(w.clocks)} both act without the clock → built from latches.`,
  'async-load': (w) => `Here: the branch of ${code(w.clocks[0] ?? '')} loads a signal, not a constant → built from latches.`,
  'reset-polarity': (w) => `Here: ${code(resetEdge(w))} needs ${code(resetTest(w))} → error.`,
};

/** A clock without `posedge`: what to write, what the simulator does now, and why the board does something else. */
function missingEdgeText(words: Words): ConstructText {
  const [clock, ...others] = words.clocks;
  const lines = [
    `Write \`always @(posedge ${clock})\`: the block then runs once per clock cycle, when the clock goes from 0 to 1.`,
    `\`always @(${clock})\` means every change of the clock, up and down, so in the simulator the block runs twice per cycle. The FPGA builds no flip-flop from it, so ${words.registers} can behave differently on the board.`,
  ];
  if (others.length > 0) {
    lines.push(`Take ${listed(others)} out of the list too. Only an asynchronous reset stays, with an edge of its own: \`always @(posedge clk or negedge rst_n)\`.`);
  }
  return { headline: REGISTER_HEADLINE['missing-edge'](words), explanation: lines.join('\n') };
}

const wordsOf = ({ registers, clocks, resetEdge: edge }: RegisterProblem): Words =>
  ({ registers: registers.length === 0 ? 'This register' : listed(registers), many: registers.length > 1, clocks, resetEdge: edge });

/**
 * Why no register can be built (§ 3.4), for a beginner: what is wrong and the rule in
 * one line, then in the tooltip the allowed shape, and the student's own clocks marked
 * "→ error". It names the registers and clocks, as synthesis tools do ("can't infer
 * register for count[0] because its behavior depends on the edges of multiple distinct
 * clocks"; "Register count_reg … is clocked by two different clocks in the same
 * process"), and names no tool: the board may be Intel or AMD.
 */
export function registerText(problem: RegisterProblem): ConstructText {
  const { kind } = problem;
  const words = wordsOf(problem);
  if (kind === 'latch') return { headline: REGISTER_HEADLINE.latch(words), explanation: LATCH_FIX };
  if (kind === 'missing-edge') return missingEdgeText(words);
  if (kind === 'feedback') {
    const explanation = `The board may update repeatedly while the simulator updates only once. For a counter, use \`always @(posedge clk)\`. ${SAMPLE_IT}`;
    return { headline: REGISTER_HEADLINE.feedback(words), explanation };
  }
  const explanation = [
    ALLOWED,
    problem.language === 'verilog' ? VERILOG_ALLOWED : VHDL_ALLOWED,
    REGISTER_HERE[kind](words),
    `${BUILDS.has(kind) ? BUILT_FROM_LATCHES : SIM_RUNS} ${(problem.language === 'verilog' ? VERILOG_FIX[kind] : undefined) ?? REGISTER_FIX[kind]}`,
  ].join('\n');
  return { headline: REGISTER_HEADLINE[kind](words), explanation };
}

/** The console line at Start for a signal with more than one driver. */
export const multipleDriversSummary = (fileName: string, signal: string, lines: readonly number[]): string =>
  `${fileName}: ${signal} has more than one driver (lines ${lines.join(', ')}); the board can't build that.`;

/** Added to the run's first console line when the check is off. */
export const DESIGN_CHECK_OFF = 'Design check: Simulation only';

/** A construct in a few words, as the badge menu's *Detected* line lists it. */
export const CONSTRUCT_TITLE: Readonly<Record<SimOnlyConstructId, string>> = {
  'vhdl-wait-for': 'wait for',
  'vhdl-wait-forever': 'wait;',
  'vhdl-wait-until': 'wait until',
  'vhdl-clock-gen': 'clock generator',
  'vhdl-file-io': 'file I/O',
  'vhdl-end-sim': 'end of simulation',
  'vhdl-now': 'now',
  'vhdl-access': 'pointer',
  'vhdl-protected': 'protected type',
  'vhdl-random': 'uniform',
  'vhdl-real-signal': 'real signal',
  'vhdl-edge-template': 'flip-flop template',
  'vhdl-after': 'after',
  'vhdl-report': 'report',
  'vlog-delay': '# delay',
  'vlog-event-wait': 'event wait',
  'vlog-clock-gen': 'clock generator',
  'vlog-file-io': 'file I/O',
  'vlog-end-sim': '$finish',
  'vlog-time': '$time',
  'vlog-random': '$random',
  'vlog-verification': 'verification statement',
  'vlog-real': 'real variable',
  'vlog-edge-template': 'flip-flop template',
  'vlog-level-storage': 'feedback without a clock',
  'vlog-sensitivity-list': 'incomplete @( … ) list',
  'vhdl-quartus-package': 'package Quartus Lite lacks',
  'vlog-assign-delay': 'assign #',
  'vlog-display': '$display',
  'vlog-clocked-delay': '<= # delay',
  'sim-clock': 'simulator clock',
  'synth-check': 'synthesis check',
};
