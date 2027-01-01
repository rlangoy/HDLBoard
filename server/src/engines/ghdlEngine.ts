// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The GHDL engine: everything `Session.handleRun` used to do that is specific to GHDL
 * — analysing the project, finding the top entity, generating and elaborating the
 * board testbench, and starting the run — moved behind `SimEngine`
 * (docs/Verilog_implementation_plan.md § 5.7, step E2). The logic is moved, not
 * rewritten: each stage does what it did, and the characterization tests pin it.
 */

import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_COMPILER_OPTIONS } from '../compilerOptions.js';
import { getGhdlExe, runBatch, SPI_FLUSH_COMMANDS_ARG, spiGenericArgs, startPersistentRun, type GhdlRunTarget } from '../ghdl.js';
import { findEntityNames, findTopEntity, type TopEntity } from '../portDetect.js';
import type { ErrorStage, VhdlFileInput } from '../protocol.js';
import { runCommand, type CmdResult } from '../runtime.js';
import type { SpiPinNames } from '../spi/spiFrame.js';
import type { SpiFileNames } from '../spi/spiRun.js';
import { generateTestbench } from '../tbTemplate.js';
import { boardTimingFor, TIMING_WITHOUT_CLOCK_50 } from './boardTiming.js';
import { planGhdlFlags } from './ghdlFlags.js';
import { declaresPort, type BoardIo } from './boardPorts.js';
import { checkBoardPortShapes, shapeErrors, shapeNotes, type DeclaredPort } from './boardShapeCheck.js';
import { explainUnconnectedPorts, planExtraPorts, type TopSource } from './extraPorts.js';
import { blankCommentsAndStrings, ghdlPosition, inExtendedIdentifier, portDeclarations } from './vhdlPorts.js';
import { sameNameNotes } from './sameNameNotes.js';
import { devicePorts, resolveDevices, withDevices, type DeviceResolution } from './boardDevices.js';
import type { PortCandidate } from './devicePins.js';
import { SPI_BENCH_UNIT, resolveSpiBench, spiConnection } from './spiPins.js';
import { spiBenchText } from './vhdlSpiText.js';
import type {
  BoardFiles, BoardTiming, PlannedWave, PrepareRequest, PrepareResult, RunPlan, SimEngine, SynthCommand, SynthInputs, SynthTarget, ValuesReplay, WaveRequest,
} from './types.js';
import type { WaveFormat } from '../protocol.js';

const TB_ENTITY = 'hdl_board_tb';
const MISSING_ARCHITECTURE = new RegExp(
  `^(?:${TB_ENTITY}|${SPI_BENCH_UNIT})\\.vhdl:\\d+:\\d+:\\s*(?:error:\\s*)?no architecture in library for entity "(\\w+)"\\s*$`, 'im',
);

/**
 * Where the testbench's real-time pacing grants come from on this platform. Windows has
 * no `mkfifo` and Node's `fs` no `O_NONBLOCK`, so it paces through stdin; POSIX keeps
 * the FIFO (docs/ghdl_implementation_plan.md § 5.13, § 5.15).
 */
const PACING: RunPlan['pacing'] = process.platform === 'win32' ? 'stdin' : 'fifo';

/** Where GHDL compiles this run, and the options each of its commands gets (ghdlFlags.ts). */
interface Workspace {
  readonly dir: string;
  readonly flags: readonly string[];
  readonly signal?: AbortSignal;
}

/**
 * `ghdl -a <file>` or `ghdl -e <unit>`, with the run's flags. Expected to finish in
 * seconds, so they run under the shared build timeout (§ 7.4).
 */
const ghdl = (command: '-a' | '-e', fileOrUnit: string, { dir, flags, signal }: Workspace): Promise<CmdResult> =>
  runCommand({ cmd: getGhdlExe(), args: [command, ...flags, fileOrUnit], cwd: dir, signal });

const failure = (stage: ErrorStage, text: string): PrepareResult => ({ ok: false, stage, text });

/** The error text if `ghdl -a` rejects the file, `undefined` if it is analysed. */
async function analyzeFile(workspace: Workspace, name: string): Promise<string | undefined> {
  const result = await ghdl('-a', name, workspace);
  if (result.code === 0) return undefined;
  if (result.timedOut) return `Analysis of ${name} timed out.\n${result.err}`;
  return result.err || `ghdl -a failed on ${name} with no output.`;
}

/** The analysis of a run's files: the errors of those that never analysed, or the order they analysed in. */
type Analysis = { readonly errors: string } | { readonly errors?: undefined; readonly order: readonly string[] };

/**
 * Files are analysed to a fixed point rather than strictly in the order submitted: a
 * `RUN`'s files are not guaranteed top-entity-last (§ 6.3), so a project whose top
 * entity instantiates a component declared in a file that happens to arrive first
 * would otherwise fail with a spurious "unit not found in library work". Each pass
 * analyses whatever is still pending; a pass that analyses nothing new means the
 * remaining failures are real, not just waiting on an unanalysed dependency.
 *
 * Returns the errors of the files that never analysed, or, when all did, the order they
 * analysed in: one in which every file finds what it uses, as the synthesis check reads them.
 */
async function analyzeToFixedPoint(workspace: Workspace, files: readonly VhdlFileInput[]): Promise<Analysis> {
  let pending = files.map((file) => file.name);
  const order: string[] = [];
  const lastErrors = new Map<string, string>();
  while (pending.length > 0) {
    const stillFailing: string[] = [];
    for (const name of pending) {
      const error = await analyzeFile(workspace, name);
      if (error === undefined) {
        order.push(name);
      } else {
        lastErrors.set(name, error);
        stillFailing.push(name);
      }
    }
    if (stillFailing.length === pending.length) return { errors: stillFailing.map((name) => lastErrors.get(name)).join('\n') };
    pending = stillFailing;
  }
  return { order };
}

/** A standalone testbench supplies its own stimuli, so its polling timing is never used. */
function batchPlan({ dir, flags }: Workspace, entityName: string, messages: readonly string[]): RunPlan {
  return { mode: 'batch', dir, runTarget: entityName, timing: TIMING_WITHOUT_CLOCK_50, pacing: PACING, messages, runFlags: flags };
}

/** A batch run records a waveform when one was asked for (docs/waveform_viewer_spec.md § 7.3). */
function withWave(result: PrepareResult, wave: WaveRequest | undefined): PrepareResult {
  if (!result.ok || wave === undefined || result.plan.mode !== 'batch') return result;
  return { ok: true, plan: { ...result.plan, wave: { format: wave.vhdlFormat } } };
}

/** GHDL's option per waveform format (docs/waveform_viewer_spec.md § 7.3). Never `--vcd-4states`: U, W, L, H, - stay. */
const WAVE_OPTION: Readonly<Record<WaveFormat, string>> = { ghw: '--wave=', vcd: '--vcd=' };

/** The run options that record the waveform into `waveFile`, relative to the session directory. */
export function waveArguments(wave: PlannedWave | undefined, waveFile: string | undefined): string[] {
  return wave === undefined || waveFile === undefined ? [] : [`${WAVE_OPTION[wave.format]}${waveFile}`];
}

/** `messages`: the GHDL banner, a note on a same-named entity, then the warnings about extra ports. */
function boardPlan({ dir, flags }: Workspace, timing: BoardTiming, messages: readonly string[]): RunPlan {
  return { mode: 'board', dir, runTarget: TB_ENTITY, timing, pacing: PACING, messages, runFlags: flags };
}

/**
 * The first line of `ghdl --version` — "GHDL 6.0.0 (6.0.0.r0.ge589c69) [Dunoon edition]" —
 * so the console names the GHDL actually running (the Windows app and the Docker image
 * ship 6.0.0, a Linux host has whatever its distribution packages).
 * It never changes for a given executable, so it is read once; a failed read is
 * tried again on the next run rather than cached.
 */
const bannerByExe = new Map<string, string>();

async function ghdlBanner(dir: string): Promise<string | undefined> {
  const exe = getGhdlExe();
  const known = bannerByExe.get(exe);
  if (known !== undefined) return known;
  const result = await runCommand({ cmd: exe, args: ['--version'], cwd: dir });
  const banner = result.code === 0 ? result.out.split(/\r?\n/)[0]?.trim() : undefined;
  if (!banner) return undefined;
  bannerByExe.set(exe, banner);
  return banner;
}

/** A genuinely portless entity: no wrapper, run directly (see `runBatch`'s own doc comment). */
async function prepareBatch(workspace: Workspace, entityName: string, notes: readonly string[]): Promise<PrepareResult> {
  const elaborated = await ghdl('-e', entityName, workspace);
  if (elaborated.code !== 0) return failure('elaborate', elaborated.err);
  return { ok: true, plan: batchPlan(workspace, entityName, notes) };
}

/** A testbench whose only ports are the SPI memory's wires: HDLBoard's own unit around it has the memory. */
async function prepareSpiBench(workspace: Workspace, { source, pins }: SpiBench, notes: readonly string[]): Promise<PrepareResult> {
  const fileName = `${SPI_BENCH_UNIT}.vhdl`;
  writeFileSync(join(workspace.dir, fileName), spiBenchText(source.entityName, pins));
  const analyzed = await ghdl('-a', fileName, workspace);
  if (analyzed.code !== 0) return failure('internal', `Internal testbench build error:\n${analyzed.err}`);
  const elaborated = await ghdl('-e', SPI_BENCH_UNIT, workspace);
  if (elaborated.code !== 0) return failure('elaborate', explainMissingArchitecture(elaborated.err, source) ?? elaborated.err);
  return { ok: true, plan: withDevices(batchPlan(workspace, SPI_BENCH_UNIT, notes), { spi: pins }) };
}

/** An entity and the file it is in. */
type EntitySource = Pick<TopSource, 'fileName' | 'content' | 'entityName'>;

interface SpiBench {
  readonly source: EntitySource;
  readonly pins: SpiPinNames;
}

/** The top entity of a board run, with its file's text, where the testbench is built. */
interface BoardTop {
  readonly workspace: Workspace;
  readonly top: TopEntity;
  readonly topContent: string;
  readonly board: BoardIo;
  /** The pins of the RS232 terminal and the SPI memory: to connect when on, for a hint when off. */
  readonly devicePins: DevicePinNames;
}

type DevicePinNames = Pick<PrepareRequest, 'uart' | 'uartHint' | 'spi' | 'spiHint'>;

const LOGIC_TYPES: ReadonlySet<string> = new Set(['std_logic', 'std_ulogic']);

/** The direction of a VHDL port mode, as the devices' pins are checked against it. */
function directionOf(mode: string): PortCandidate['direction'] {
  if (mode === 'in') return 'in';
  if (mode === 'out' || mode === 'buffer') return 'out';
  return mode === 'inout' ? 'inout' : 'other';
}

/**
 * The top's ports as the devices' pins are matched against them (docs/impl_rs232_terminal.md
 * § 7.1). A port's position is worked out only when a message names it: finding it scans the
 * text before it, too slow to do for every port of a large entity. Names inside an extended
 * identifier are left out.
 */
function pinCandidates(source: EntitySource): PortCandidate[] {
  const code = blankCommentsAndStrings(source.content);
  const ports = portDeclarations(source.content, source.entityName).filter((port) => !inExtendedIdentifier(code, port.offset));
  return ports.map((port) => ({
    name: port.name,
    direction: directionOf(port.mode),
    width: port.width,
    logicType: LOGIC_TYPES.has(port.type) && !port.constrained,
    type: port.type,
    get location() {
      const { line, column } = ghdlPosition(source.content, port.offset);
      return `${source.fileName}:${line}:${column}:`;
    },
  }));
}

/** The top's ports with their widths and where they are declared, for the width check (§ 8). */
function declaredPorts(source: TopSource): DeclaredPort[] {
  return portDeclarations(source.content, source.entityName).map((port) => {
    const { line, column } = ghdlPosition(source.content, port.offset);
    const location = `${source.fileName}:${line}:${column}:`;
    return { name: port.name, declaration: port.declaration, width: port.width, vector: port.width === undefined ? undefined : port.constrained, location };
  });
}

/** The wrapper is where GHDL instantiates the entity. Point students to their own declaration. */
function explainMissingArchitecture(output: string, source: EntitySource): string | undefined {
  const missing = MISSING_ARCHITECTURE.exec(output);
  const { entityName, fileName, content } = source;
  if (missing?.[1].toLowerCase() !== entityName.toLowerCase()) return undefined;

  const code = blankCommentsAndStrings(content);
  const header = new RegExp(`\\bentity\\s+(?=${entityName}\\s+is\\b)`, 'i').exec(code);
  if (!header) return undefined;
  const { line, column } = ghdlPosition(content, header.index + header[0].length);
  return `${fileName}:${line}:${column}:error: ${entityName} needs an architecture. ` +
    `After the entity, add an architecture that describes what the circuit does.\n` +
    `architecture rtl of ${entityName} is\nbegin\n    -- Add your logic here\nend architecture;`;
}

/** A design with board ports: wrap it in the generated testbench, then elaborate that. */
async function prepareBoard({ workspace, top, topContent, board, devicePins }: BoardTop, notes: readonly string[]): Promise<PrepareResult> {
  // Ports the board does not have: the testbench holds an extra input at 0 or leaves it
  // open (`extraPorts.ts`), and GHDL's error about an open one is moved onto its declaration.
  const plain: TopSource = { fileName: top.fileName, content: topContent, entityName: top.name, ports: top.ports, board, uartHint: devicePins.uartHint, spiHint: devicePins.spiHint };
  // A board port of the wrong width is said plainly, before GHDL would fail on the testbench.
  const shapes = checkBoardPortShapes(declaredPorts(plain), board, 'vhdl');
  const widthErrors = shapeErrors(shapes);
  if (widthErrors !== undefined) return failure('elaborate', widthErrors);
  // The devices' pins: connected to their models, so no longer extra ports.
  const resolved = resolveTopDevices(devicePins, plain);
  if (!resolved.ok) return failure('elaborate', resolved.text);
  const { devices } = resolved;
  const source: TopSource = { ...plain, devicePorts: new Set(devicePorts(devices).map((name) => name.toLowerCase())) };
  const extraPorts = planExtraPorts(source);
  const testbench = generateTestbench(top.name, top.ports, board, {
    pacingFromStdin: PACING === 'stdin',
    tiedInputs: extraPorts.tiedInputs,
    uart: devices.uart,
    spi: spiConnection(devices.spi),
  });
  writeFileSync(join(workspace.dir, `${TB_ENTITY}.vhdl`), testbench);

  const analyzed = await ghdl('-a', `${TB_ENTITY}.vhdl`, workspace);
  if (analyzed.code !== 0) {
    const explained = explainUnconnectedPorts(analyzed.err, source);
    if (explained !== undefined) return failure('elaborate', explained);
    return failure('internal', `Internal testbench build error:\n${analyzed.err}`);
  }

  const elaborated = await ghdl('-e', TB_ENTITY, workspace);
  if (elaborated.code !== 0) {
    const explained = explainMissingArchitecture(elaborated.err, source);
    return failure('elaborate', explained ?? elaborated.err);
  }

  // The same condition `tbTemplate.ts` uses to decide whether `clkgen` exists (§ 5.8),
  // which is what decides how fast simulated time runs, and so how finely to poll.
  const timing = boardTimingFor(declaresPort(top.ports, board.clock.port));
  const banner = await ghdlBanner(workspace.dir);
  const messages = [...(banner === undefined ? [] : [banner]), ...notes, ...shapeNotes(shapes), ...extraPorts.warnings];
  return { ok: true, plan: withDevices(boardPlan(workspace, timing, messages), devices) };
}

/** The devices' ports of the top; the ports are read only when a device is on. */
function resolveTopDevices(pins: DevicePinNames, source: TopSource): DeviceResolution {
  if (pins.uart === undefined && pins.spi === undefined) return { ok: true, devices: {} };
  return resolveDevices(pins, { name: source.entityName, language: 'vhdl', ports: pinCandidates(source) });
}

/**
 * The other files that declare an entity by the top's name — a testbench copied to a
 * new file that kept its entity name, say. VHDL names ignore case.
 */
function otherFilesDeclaring(files: readonly VhdlFileInput[], top: TopEntity): string[] {
  const sameName = (name: string) => name.toLowerCase() === top.name.toLowerCase();
  return files
    .filter((file) => file.name !== top.fileName && findEntityNames(file.content).some(sameName))
    .map((file) => file.name);
}

/** GHDL's library index files: `work-obj08.cf` for `--std=08` (ghdlFlags.ts). */
const WORK_LIBRARY_FILE = /^work-obj\d*\.cf$/;

/**
 * Empties the session's work library, so every run analyses its files from scratch.
 * A session keeps its directory from run to run, and with the last run's library still
 * there a testbench sent before its design was analysed against the old design, which
 * the new one then made obsolete: `architecture "sim" of "adder4_tb" is obsoleted by
 * entity "adder4"`. A file deleted from the project would also have stayed analysed.
 */
function clearWorkLibrary(dir: string): void {
  for (const name of readdirSync(dir)) {
    if (WORK_LIBRARY_FILE.test(name)) rmSync(join(dir, name), { force: true });
  }
}

/** A fresh session directory: no library of an earlier run, then this run's files. */
function writeSources(dir: string, files: readonly VhdlFileInput[]): void {
  clearWorkLibrary(dir);
  for (const file of files) writeFileSync(join(dir, file.name), file.content);
}

async function prepare(request: PrepareRequest): Promise<PrepareResult> {
  writeSources(request.dir, request.files);
  return prepareAnalysed(request);
}

/** The run's folder with the GHDL flags its files and options call for, and the warnings that explain them. */
function planWorkspace({ dir, files, compilerOptions = DEFAULT_COMPILER_OPTIONS, signal }: PrepareRequest) {
  const { flags, warnings } = planGhdlFlags(compilerOptions.ghdl, files);
  const workspace: Workspace = { dir, flags, signal };
  return { workspace, warnings };
}

/** Analyses the student's files, then decides how the top runs. */
async function prepareAnalysed(request: PrepareRequest): Promise<PrepareResult> {
  const { files, topFile, runTarget, wave, board } = request;
  const { workspace, warnings } = planWorkspace(request);
  // Every file is analysed before our own port scan, so a genuine syntax error gets
  // GHDL's real diagnosis under `analyze` instead of being intercepted early by
  // `findTopEntity`'s regex heuristic, which runs on source not yet known to be VHDL.
  const analysis = await analyzeToFixedPoint(workspace, files);
  if (analysis.errors !== undefined) return failure('analyze', analysis.errors);

  const top = findTopEntity([...files], board, topFile, runTarget);
  if ('message' in top) return failure('elaborate', top.message);

  // The library holds whichever same-named entity was analysed last: analysing the top's
  // file once more makes its own entity the one that is elaborated and run.
  const others = otherFilesDeclaring(files, top);
  const reanalysisError = others.length > 0 ? await analyzeFile(workspace, top.fileName) : undefined;
  if (reanalysisError !== undefined) return failure('analyze', reanalysisError);
  const notes = [...warnings, ...sameNameNotes({ unitKind: 'entity', names: [top.name], topFile: top.fileName, otherFiles: others })];
  const synth: SynthInputs = { flags: workspace.flags, order: synthOrder(analysis.order, top.fileName, others) };

  return withSynth(withWave(await prepareTop({ workspace, top, topContent: contentOf(files, top.fileName), board, devicePins: request }, notes), wave), synth);
}

const contentOf = (files: readonly VhdlFileInput[], name: string): string => files.find((file) => file.name === name)?.content ?? '';

/** The top as it runs: a testbench by itself or with the SPI memory on its ports, else a design on the board. */
async function prepareTop(design: BoardTop, notes: readonly string[]): Promise<PrepareResult> {
  const { workspace, top, topContent, devicePins: { spi } } = design;
  const source: EntitySource = { fileName: top.fileName, content: topContent, entityName: top.name };
  const bench = resolveSpiBench(spi, { name: top.name, language: 'vhdl', ports: spi === undefined ? [] : pinCandidates(source) });
  if (!bench.ok) return failure('elaborate', bench.text);
  if (top.ports.size === 0) return prepareBatch(workspace, top.name, notes);
  return bench.pins === undefined ? prepareBoard(design, notes) : prepareSpiBench(workspace, { source, pins: bench.pins }, notes);
}

/** The order the synthesis check reads the files in: as they analysed, the top's last when it was analysed again. */
function synthOrder(analysed: readonly string[], topFile: string, sameNamed: readonly string[]): readonly string[] {
  return sameNamed.length > 0 ? [...analysed.filter((name) => name !== topFile), topFile] : analysed;
}

/** A prepared run carries what its synthesis check repeats of the compile. */
function withSynth(result: PrepareResult, synth: SynthInputs): PrepareResult {
  return result.ok ? { ok: true, plan: { ...result.plan, synth } } : result;
}

/**
 * GHDL's synthesis check (docs/impl_sim_only_warnings.md § 7): `ghdl --synth` reads the
 * files again, in the order they analysed, with the run's flags. Read again rather than
 * taken from the run's library, so `-- synthesis translate_off` is honoured and the next
 * run may clear the library meanwhile. `--out=none`: no netlist on stdout. `-Wno-pragma`:
 * no warning about a comment that starts with "synthesis".
 */
export function ghdlSynthCommand(inputs: SynthInputs, target: SynthTarget): SynthCommand {
  const files = inputs.order.filter((name) => target.files.includes(name));
  return { cmd: getGhdlExe(), args: ['--synth', ...inputs.flags, '--out=none', '-Wno-pragma', ...files, '-e', target.top] };
}

/** What `ghdl -r` runs: the plan's target, with the options its units were compiled with. */
const runTargetOf = (plan: RunPlan): GhdlRunTarget => ({ cwd: plan.dir, entityName: plan.runTarget, flags: plan.runFlags ?? [] });

/** File names arrive relative to the session directory; GHDL has always been given absolute paths. */
function startBoardRun(plan: RunPlan, files: BoardFiles) {
  const absolute = (name: string) => join(plan.dir, name);
  return startPersistentRun(runTargetOf(plan), {
    inputFile: absolute(files.input),
    outputFile: absolute(files.output),
    pollIntervalNs: plan.timing.pollIntervalNs,
    minDwellNs: plan.timing.minDwellNs,
    heartbeatFile: absolute(files.heartbeat),
    // Empty when there is no FIFO (stdin pacing): see `startPersistentRun`.
    pacingFile: files.pacing === undefined ? '' : absolute(files.pacing),
    uart: uartGenerics(plan, files, absolute),
    spi: files.spi === undefined ? undefined : absoluteNames(files.spi, absolute),
    stimLogFile: files.stimLog === undefined ? undefined : absolute(files.stimLog),
  });
}

/** The terminal's files for the models the testbench has (docs/impl_rs232_terminal.md § 7.1). */
function uartGenerics(plan: RunPlan, files: BoardFiles, absolute: (name: string) => string) {
  if (plan.uart === undefined || files.uart === undefined) return undefined;
  const { queue, ack, log } = files.uart;
  return { ...(plan.uart.rx ? { inFile: absolute(queue), ackFile: absolute(ack) } : {}), ...(plan.uart.tx ? { rxFile: absolute(log) } : {}) };
}

/** The SPI memory's files for its model (docs/impl_spi_memory.md § 2). */
const absoluteNames = ({ seed, log, state }: SpiFileNames, absolute: (name: string) => string): SpiFileNames =>
  ({ seed: absolute(seed), log: absolute(log), state: absolute(state) });

/** The board testbench's generics in a replay: its input log, and the run's own timing (docs/impl_values_at_error.md § 4.2). */
function replayGenerics(plan: RunPlan, replay: ValuesReplay): string[] {
  if (plan.mode !== 'board' || replay.inputLog === undefined) return [];
  const { pollIntervalNs, minDwellNs } = plan.timing;
  const uartLog = replay.uartLog === undefined ? [] : [`-guart_rx_file=${replay.uartLog}`];
  return [`-greplay_file=${replay.inputLog}`, `-gpoll_interval_ns=${pollIntervalNs}`, `-gmin_dwell_ns=${minDwellNs}`, ...uartLog];
}

/**
 * The run options of a replay: the testbench's generics, where it stops at the latest, and
 * a VCD of the design with enumerations by name, after GHDL's instance tree (§ 2).
 */
export function valuesRunArguments(plan: RunPlan, replay: ValuesReplay): string[] {
  const stop = replay.stopTimeMs === undefined ? [] : [`--stop-time=${replay.stopTimeMs}ms`];
  const recording = [`--vcd=${replay.vcd}`, '--vcd-enums', '--vcd-nodate', '--disp-tree=inst'];
  const filter = replay.waveOptions === undefined ? [] : [`--read-wave-opt=${replay.waveOptions}`];
  const list = replay.listSignals === undefined ? [] : [`--write-wave-opt=${replay.listSignals}`];
  return [...replayGenerics(plan, replay), ...spiGenericArgs(replay.spi), ...stop, ...recording, ...filter, ...list];
}

export const ghdlEngine: SimEngine = {
  language: 'vhdl',
  prepare,
  startBoardRun,
  startBatchRun: (plan, { onOutput, timeoutMs, waveFile, spi }) =>
    runBatch(runTargetOf(plan), onOutput, timeoutMs, [...waveArguments(plan.wave, waveFile), ...(spi === undefined ? [] : [...spiGenericArgs(spi), SPI_FLUSH_COMMANDS_ARG])]),
  synthCommand: ghdlSynthCommand,
  startValuesRun: (plan, replay, { onOutput, timeoutMs }) =>
    runBatch(runTargetOf(plan), onOutput, timeoutMs, valuesRunArguments(plan, replay)),
};
