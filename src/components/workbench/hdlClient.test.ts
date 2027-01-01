// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HdlClient, SYNTH_ANSWER_WAIT_MS, VALUES_ANSWER_WAIT_MS, busyNotice, parseSynthResult, parseWaveReady, type RunSettings } from './hdlClient';
import type { VhdlFile } from './files';
import { builtInBoard, DEFAULT_BOARD } from '../../boards/boardCatalog';
import { encodeBoardFrame, encodeV1BoardFrame } from '../../boards/boardFrame';
import { BOARD_TEXT } from './boardText';
import type { CompilerOptions } from '../../project/types';

const DE1_SOC = builtInBoard('de1-soc');

/** Just enough of a WebSocket to see what `run` puts on the wire. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static last: FakeSocket | undefined;
  /** What a new socket starts as; a test sets CONNECTING to see what waits for `open`. */
  static initialState = FakeSocket.OPEN;
  readyState = FakeSocket.initialState;
  readonly sent: string[] = [];
  private readonly openListeners: Array<() => void> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.last = this;
  }

  send(text: string): void {
    this.sent.push(text);
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === 'open') this.openListeners.push(listener);
  }

  closed = false;

  close(): void {
    this.closed = true;
  }

  /** A text frame from the server. */
  receive(text: string): void {
    this.onmessage?.({ data: text });
  }

  /** Completes the connection the way a browser does: the `onopen` handler, then the listeners. */
  open(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
    for (const listener of this.openListeners) listener();
  }
}

const file = (name: string, folder: VhdlFile['folder']): VhdlFile => ({ id: name, name, folder, content: `// ${name}` });

const PROJECT: VhdlFile[] = [
  file('top.vhd', 'vhdl'),
  file('tb_top.vhd', 'work'),
  file('DE1_SoC.v', 'verilog'),
  file('defs.vh', 'verilog'),
];

/** What a backend of this release answers HELLO with; a run waits for it. */
const WELCOME_CURRENT = 'WELCOME 11';

const lastFrame = (): string => {
  const sent = FakeSocket.last?.sent ?? [];
  return sent[sent.length - 1] ?? '';
};

const sentNames = (): string[] =>
  lastFrame()
    .split('\n')
    .filter((line) => line.startsWith('@@FILE '))
    .map((line) => line.slice('@@FILE '.length, -'@@'.length));

function recordingHandlers() {
  return {
    onReady: vi.fn(),
    onState: vi.fn(),
    onLog: vi.fn(),
    onError: vi.fn(),
    onRefused: vi.fn(),
    onDone: vi.fn(),
    onClosed: vi.fn(),
  };
}

function runWith(topFileName?: string, runTarget?: string | null): string {
  const client = new HdlClient('ws://test', recordingHandlers());
  client.run(PROJECT, topFileName, runTarget ?? null, { recordWave: false, board: DEFAULT_BOARD.ports });
  FakeSocket.last?.receive(WELCOME_CURRENT);
  return lastFrame();
}

describe('HdlClient.run', () => {
  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('K-6: with a Verilog top, only the verilog/ files are sent', () => {
    const frame = runWith('DE1_SoC.v');
    expect(frame.split('\n')[0]).toBe('RUN DE1_SoC.v');
    expect(sentNames()).toEqual(['DE1_SoC.v', 'defs.vh']);
  });

  test('K-7: with a VHDL top, only the vhdl/ files are sent', () => {
    runWith('top.vhd');
    expect(sentNames()).toEqual(['top.vhd']);
  });

  describe.each(['top.vhd', 'DE1_SoC.v'])('the memory files, with %s as the top', (top) => {
    const memory = (name: string, content: string): VhdlFile => ({ id: name, name, folder: 'memory', content });
    const files = [...PROJECT, memory('program.hex', '41 42\r\n'), memory('table.hex', '@4 0F')];
    beforeEach(() => {
      new HdlClient('ws://test', recordingHandlers()).run(files, top, null, { recordWave: false, board: DEFAULT_BOARD.ports });
      FakeSocket.last?.receive(WELCOME_CURRENT);
    });

    test('go with the run', () => expect(sentNames()).toEqual(expect.arrayContaining([top, 'program.hex', 'table.hex'])));
    test('are sent with one byte per line', () => expect(lastFrame()).toContain('@@FILE program.hex@@\n41\n42\n'));
    test('are sent as written when they are not plain bytes', () => expect(lastFrame()).toContain('@@FILE table.hex@@\n@4 0F'));
  });

  test('K-7: with no top marked, the vhdl/ files are sent as they always were', () => {
    const frame = runWith(undefined);
    expect(frame.split('\n')[0]).toBe('RUN');
    expect(sentNames()).toEqual(['top.vhd']);
  });

  test('a run started while connecting sends HELLO once, then RUN', () => {
    FakeSocket.initialState = FakeSocket.CONNECTING;
    runWith('top.vhd');
    FakeSocket.last?.open();
    FakeSocket.last?.receive(WELCOME_CURRENT);
    const verbs = (FakeSocket.last?.sent ?? []).map((frame) => frame.split(/\s/)[0]);
    expect(verbs).toEqual(['HELLO', 'WAVE', 'BOARD', 'OPTIONS', 'RUN']);
  });

  test('R-1 / AC-6: no run target, the header is exactly as before', () => {
    expect(runWith('top.vhd', null).split('\n')[0]).toBe('RUN top.vhd');
  });

  test('R-2: a run target is sent as RUN <file> @<unit>', () => {
    expect(runWith('top.vhd', 'top_tb').split('\n')[0]).toBe('RUN top.vhd @top_tb');
  });

  test('R-4 / D21: a work/ testbench as top is sent with the vhdl/ files, and no other work/ file', () => {
    expect(runWith('tb_top.vhd', 'top_tb').split('\n')[0]).toBe('RUN tb_top.vhd @top_tb');
    expect(sentNames()).toEqual(['top.vhd', 'tb_top.vhd']);
  });
});

describe('HdlClient and the compiler options (OPTIONS)', () => {
  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The frame sent just before RUN, after the backend answered HELLO with `welcome`. */
  function frameBeforeRun(compilerOptions: CompilerOptions | undefined, welcome = WELCOME_CURRENT): string {
    new HdlClient('ws://test', recordingHandlers()).run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, compilerOptions });
    FakeSocket.last?.receive(welcome);
    const sent = FakeSocket.last?.sent ?? [];
    return sent[sent.length - 2] ?? '';
  }

  test('sends the project’s options as JSON, right before RUN', () => {
    expect(frameBeforeRun({ ghdl: { synopsys: true } })).toBe('OPTIONS\n{"ghdl":{"synopsys":true}}');
  });

  test('sends an empty object without options, so the last project’s options do not stay', () => {
    expect(frameBeforeRun(undefined)).toBe('OPTIONS\n{}');
  });

  test('sends no OPTIONS to a backend that predates it', () => {
    expect(frameBeforeRun({ ghdl: { synopsys: true } }, 'WELCOME 5')).toMatch(/^BOARD/);
  });
});

describe('HdlClient and waveforms (docs/waveform_viewer_spec.md § 7.4)', () => {
  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const waveHandlers = () => ({ onReady: vi.fn(), onBegin: vi.fn(), onChunk: vi.fn(), onEnd: vi.fn(), onNone: vi.fn() });
  const WAVE_READY_1 = 'WAVE-READY 1 ghw 2420 complete';

  test('WAVE on/off and the board go right before every RUN', () => {
    const client = new HdlClient('ws://test', recordingHandlers());
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DE1_SOC.ports });
    FakeSocket.last?.receive(WELCOME_CURRENT);
    const sent = FakeSocket.last?.sent ?? [];
    expect(sent.slice(-4, -2)).toEqual(['WAVE on', encodeBoardFrame(DE1_SOC.ports)]);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    expect(sent.slice(-4, -2)).toEqual(['WAVE off', encodeBoardFrame(DEFAULT_BOARD.ports)]);
  });

  test('the WAVE frames reach their handlers; binary frames only inside a transfer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const wave = waveHandlers();
    const client = new HdlClient('ws://test', { ...recordingHandlers(), wave });
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    const socket = FakeSocket.last;
    if (socket === undefined) throw new Error('no socket was opened');
    // The server's run 3 is the page's first: the handlers see page-wide numbers.
    socket.receive('WAVE-READY 3 ghw 2420 complete');
    expect(wave.onReady).toHaveBeenCalledWith({ run: 1, format: 'ghw', bytes: 2420, status: 'complete' });
    socket.onmessage?.({ data: new ArrayBuffer(4) });
    expect(wave.onChunk).not.toHaveBeenCalled();
    socket.receive('WAVE-BEGIN 3 2420');
    socket.onmessage?.({ data: new ArrayBuffer(4) });
    socket.receive('WAVE-END 3');
    socket.onmessage?.({ data: new ArrayBuffer(4) });
    expect(wave.onBegin).toHaveBeenCalledWith(1, 2420);
    expect(wave.onChunk).toHaveBeenCalledOnce();
    expect(wave.onEnd).toHaveBeenCalledWith(1);
    socket.receive('WAVE-NONE 3');
    expect(wave.onNone).toHaveBeenCalledWith(1);
    socket.receive('WAVE-READY 3 fst 1 complete');
    expect(wave.onReady).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledTimes(3);
    client.waveGet(1);
    expect(socket.sent[socket.sent.length - 1]).toBe('WAVE-GET 3');
  });

  test("WAVE-READY's optional end time: kept when whole digits, dropped (the offer kept) when not", () => {
    expect(parseWaveReady('3 ghw 2420 complete 300000000000000')).toEqual({
      run: 3, format: 'ghw', bytes: 2420, status: 'complete', endFs: 300e12,
    });
    expect(parseWaveReady('3 ghw 2420 complete')).toEqual({ run: 3, format: 'ghw', bytes: 2420, status: 'complete' });
    expect(parseWaveReady('3 ghw 2420 complete 3e14')).toEqual({ run: 3, format: 'ghw', bytes: 2420, status: 'complete' });
    expect(parseWaveReady('3 ghw 2420 complete 1000000000000000000000')?.endFs).toBe(1e21);
  });

  test("WAVE-READY's limit (protocol 11): a sixth field, read strictly", () => {
    const ready = { run: 3, format: 'ghw', bytes: 2420, status: 'size-limit' };
    expect(parseWaveReady('3 ghw 2420 size-limit - 16777216')).toEqual({ ...ready, limit: 16777216 });
    expect(parseWaveReady('3 ghw 2420 size-limit 300000000000000 33554432')).toEqual({ ...ready, endFs: 300e12, limit: 33554432 });
    expect(parseWaveReady('3 ghw 2420 size-limit - 0')).toEqual({ ...ready, limit: 0 });
    for (const bad of ['- x', '- 1.5', '3e14 16', '- 99999999999999999', '- 16 7']) {
      expect(parseWaveReady(`3 ghw 2420 size-limit ${bad}`), bad).toBeUndefined();
    }
  });

  /** The frames a run sends before its RUN, to a backend that answered `welcome`. */
  function framesBeforeRun(settings: Partial<RunSettings>, welcome = WELCOME_CURRENT): string[] {
    new HdlClient('ws://test', recordingHandlers()).run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports, ...settings });
    FakeSocket.last?.receive(welcome);
    return (FakeSocket.last?.sent ?? []).filter((frame) => frame.startsWith('WAVE'));
  }

  test('WAVE-LIMIT goes beside WAVE when the page asks for a limit (the desktop app)', () => {
    expect(framesBeforeRun({ waveLimitBytes: 33554432 })).toEqual(['WAVE on', 'WAVE-LIMIT 33554432']);
  });

  test('no WAVE-LIMIT from a page that asks for none (a browser), nor to a backend before protocol 11', () => {
    expect(framesBeforeRun({})).toEqual(['WAVE on']);
    expect(framesBeforeRun({ waveLimitBytes: 33554432 }, 'WELCOME 10')).toEqual(['WAVE on']);
  });

  test('the limit reaches the waveform handlers with its offer', () => {
    const wave = waveHandlers();
    const client = new HdlClient('ws://test', { ...recordingHandlers(), wave });
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(WELCOME_CURRENT);
    FakeSocket.last?.receive('WAVE-READY 1 ghw 2420 size-limit - 33554432');
    expect(wave.onReady).toHaveBeenCalledWith({ run: 1, format: 'ghw', bytes: 2420, status: 'size-limit', limit: 33554432 });
  });

  test('a run of a closed session is gone: nothing is asked of the next session', () => {
    const onNone = vi.fn();
    const client = new HdlClient('ws://test', { ...recordingHandlers(), wave: { ...waveHandlers(), onNone } });
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(WAVE_READY_1);
    client.close();
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(WELCOME_CURRENT);
    client.waveGet(1);
    expect(onNone).toHaveBeenCalledWith(1);
  });

  test('the same server run in a new session is a new page run, so the view fetches it', () => {
    const wave = waveHandlers();
    const client = new HdlClient('ws://test', { ...recordingHandlers(), wave });
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(WAVE_READY_1);
    client.close();
    client.run(PROJECT, 'top.vhd', null, { recordWave: true, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(WAVE_READY_1);
    expect(wave.onReady.mock.calls.map(([ready]) => ready.run)).toEqual([1, 2]);
  });
});

describe('HdlClient and an older backend (docs/board_io_config_spec.md § 6.5)', () => {
  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const OLD_BACKEND_ANSWER = 'ERROR protocol\nUnknown verb: "BOARD"';

  test('says so once, sends no more BOARD frames, and does not report the answer as an error', () => {
    const handlers = { ...recordingHandlers(), onOldBackend: vi.fn() };
    const client = new HdlClient('ws://test', handlers);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DE1_SOC.ports });
    const socket = FakeSocket.last!;
    socket.receive('WELCOME 1');
    socket.receive(OLD_BACKEND_ANSWER);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DE1_SOC.ports });
    socket.receive(OLD_BACKEND_ANSWER);

    expect(handlers.onOldBackend).toHaveBeenCalledTimes(1);
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(socket.sent.filter((frame) => frame.startsWith('BOARD'))).toHaveLength(1);
  });

  test('a protocol-2 backend gets the 1.6 frame for a board of the Default shape (§ 6.3)', () => {
    const client = new HdlClient('ws://test', recordingHandlers());
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DE1_SOC.ports });
    const socket = FakeSocket.last!;
    socket.receive('WELCOME 2');
    expect(socket.sent).toContain(encodeV1BoardFrame(DE1_SOC.ports));
    expect(socket.sent[socket.sent.length - 1].startsWith('RUN')).toBe(true);
  });

  test('a protocol-2 backend runs no board of another shape, and says why', () => {
    const handlers = recordingHandlers();
    new HdlClient('ws://test', handlers).run(PROJECT, 'top.vhd', null, { recordWave: false, board: builtInBoard('basys3').ports });
    const socket = FakeSocket.last!;
    socket.receive('WELCOME 2');
    expect(socket.sent.filter((frame) => frame.startsWith('RUN') || frame.startsWith('BOARD'))).toEqual([]);
    expect(handlers.onError).toHaveBeenCalledWith('protocol', BOARD_TEXT.oldBackendShape);
    expect(BOARD_TEXT.oldBackendShape).toContain('10 switches, 4 keys and 6 displays');
  });

  test('a run waits for WELCOME, and sends nothing before it', () => {
    new HdlClient('ws://test', recordingHandlers()).run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    const socket = FakeSocket.last!;
    expect(socket.sent).toEqual([]);
    socket.receive(WELCOME_CURRENT);
    expect(socket.sent).toContain(encodeBoardFrame(DEFAULT_BOARD.ports));
  });

  test('an older backend\'s other protocol error is reported as an error: it may have refused the RUN', () => {
    const handlers = recordingHandlers();
    new HdlClient('ws://test', handlers).run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    FakeSocket.last!.receive('WELCOME 6');
    FakeSocket.last!.receive('ERROR protocol\nRUN refused: the last BOARD frame was not valid.');
    expect(handlers.onError).toHaveBeenCalledWith('protocol', 'RUN refused: the last BOARD frame was not valid.');
  });
});

describe('HdlClient.stimSteps (a bouncing pushbutton)', () => {
  const STEPS = [{ bits: '1110', holdNs: 20000 }, { bits: '1111', holdNs: 150000 }, { bits: '1110' }];

  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function clientWelcomedBy(welcome: string): HdlClient {
    const client = new HdlClient('ws://test', recordingHandlers());
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.receive(welcome);
    return client;
  }

  test('sends all the timed steps as one STIM, each but the last with its hold', () => {
    clientWelcomedBy(WELCOME_CURRENT).stimSteps(STEPS);
    expect(lastFrame()).toBe('STIM 1110/20000 1111/150000 1110');
  });

  test('a backend older than protocol 4 gets the final state alone', () => {
    clientWelcomedBy('WELCOME 3').stimSteps(STEPS);
    expect(lastFrame()).toBe('STIM 1110');
  });
});

describe('after a run, its place on the server is freed', () => {
  const BOARD_RUN = { recordWave: false, board: DEFAULT_BOARD.ports };
  const COMPILE_ERROR = 'ERROR analyze\ntop.vhd:3:1: syntax error';
  const WAVE_READY = 'WAVE-READY 1 ghw 2420 complete';

  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A client whose run is under way on `FakeSocket.last`. */
  function running(handlers = recordingHandlers()): HdlClient {
    const client = new HdlClient('ws://test', { ...handlers, wave: { onReady: vi.fn(), onBegin: vi.fn(), onChunk: vi.fn(), onEnd: vi.fn(), onNone: vi.fn() } });
    client.run(PROJECT, 'top.vhd', null, BOARD_RUN);
    FakeSocket.last?.receive(WELCOME_CURRENT);
    return client;
  }

  test('a stopped run closes the socket', () => {
    running();
    FakeSocket.last?.receive('DONE stopped');
    expect(FakeSocket.last?.closed).toBe(true);
  });

  test('a run that fails to compile closes the socket', () => {
    running();
    FakeSocket.last?.receive(COMPILE_ERROR);
    expect(FakeSocket.last?.closed).toBe(true);
  });

  test('the close that follows the run’s end is not reported: its handler is gone', () => {
    running();
    FakeSocket.last?.receive('DONE stopped');
    expect(FakeSocket.last?.onclose).toBeNull();
  });

  test('a protocol error leaves the run going, and the socket open', () => {
    running();
    FakeSocket.last?.receive('ERROR protocol\nSTIM has 3 bits; this board takes 14.');
    expect(FakeSocket.last?.closed).toBe(false);
  });

  describe('a refused request (protocol 7)', () => {
    const RESET_REFUSED = 'Reset ignored: too many runs and resets in a short time.';

    test('is reported as refused', () => {
      const handlers = recordingHandlers();
      running(handlers);
      FakeSocket.last?.receive(`ERROR protocol\n${RESET_REFUSED}`);
      expect(handlers.onRefused).toHaveBeenCalledWith(RESET_REFUSED);
    });

    test('is no error that ends the run', () => {
      const handlers = recordingHandlers();
      running(handlers);
      FakeSocket.last?.receive(`ERROR protocol\n${RESET_REFUSED}`);
      expect(handlers.onError).not.toHaveBeenCalled();
    });

    test('leaves the socket open: the run goes on', () => {
      running();
      FakeSocket.last?.receive(`ERROR protocol\n${RESET_REFUSED}`);
      expect(FakeSocket.last?.closed).toBe(false);
    });

    test('a refused RUN ends with DONE refused, which frees its place on the server', () => {
      running();
      FakeSocket.last?.receive('ERROR protocol\nRUN refused: the last BOARD frame was not valid.');
      FakeSocket.last?.receive('DONE refused');
      expect(FakeSocket.last?.closed).toBe(true);
    });
  });

  test('a run that dies at runtime closes the socket', () => {
    running();
    FakeSocket.last?.receive('ERROR runtime\nbound check failure');
    expect(FakeSocket.last?.closed).toBe(true);
  });

  test('the next Start opens a fresh socket', () => {
    const client = running();
    const ended = FakeSocket.last;
    ended?.receive('DONE stopped');
    client.run(PROJECT, 'top.vhd', null, BOARD_RUN);
    expect(FakeSocket.last).not.toBe(ended);
  });

  test('a run that offered a waveform keeps the socket, so it can be fetched', () => {
    running();
    FakeSocket.last?.receive(WAVE_READY);
    FakeSocket.last?.receive('DONE completed');
    expect(FakeSocket.last?.closed).toBe(false);
  });

  test('a failing testbench that offered a waveform keeps the socket too', () => {
    running();
    FakeSocket.last?.receive(WAVE_READY);
    FakeSocket.last?.receive('ERROR runtime\nassertion failed');
    expect(FakeSocket.last?.closed).toBe(false);
  });

  test('the run after a waveform run closes the socket again', () => {
    const client = running();
    const socket = FakeSocket.last;
    socket?.receive(WAVE_READY);
    socket?.receive('DONE completed');
    client.run(PROJECT, 'top.vhd', null, BOARD_RUN);
    socket?.receive('DONE stopped');
    expect(socket?.closed).toBe(true);
  });

  test('an older backend’s answer to BOARD keeps the socket: its run goes on', () => {
    running();
    FakeSocket.last?.receive('ERROR protocol\nUnknown verb: "BOARD"');
    expect(FakeSocket.last?.closed).toBe(false);
  });

  test('a waveform asked for once the socket is closed is gone (WAVE-NONE)', () => {
    const onNone = vi.fn();
    const client = new HdlClient('ws://test', { ...recordingHandlers(), wave: { onReady: vi.fn(), onBegin: vi.fn(), onChunk: vi.fn(), onEnd: vi.fn(), onNone } });
    client.waveGet(4);
    expect(onNone).toHaveBeenCalledWith(4);
  });
});

describe('a full server (ERROR busy)', () => {
  const RELEASES = 'https://github.com/rlangoy/HDLBoard/releases';
  const BUSY = `ERROR busy\nThe server is busy: all 4 simulation sessions are in use. Try again in a few minutes, or download the offline version of HDLBoard to simulate on your own computer: ${RELEASES}`;

  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('reports it, closes the socket at once and says it is closed — not "Could not reach"', () => {
    const handlers = recordingHandlers();
    const client = new HdlClient('ws://test', handlers);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    const refused = FakeSocket.last;
    refused?.receive(BUSY);
    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError.mock.calls[0]?.[0]).toBe('busy');
    expect(refused?.closed).toBe(true);
    expect(handlers.onClosed).toHaveBeenCalledTimes(1);
    // The close the server sends later is not reported again.
    refused?.onclose?.();
    expect(handlers.onError).toHaveBeenCalledTimes(1);
  });

  test('the next Start opens a fresh socket and runs on it', () => {
    const client = new HdlClient('ws://test', recordingHandlers());
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    const refused = FakeSocket.last;
    refused?.receive(BUSY);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    expect(FakeSocket.last).not.toBe(refused);
    FakeSocket.last?.receive(WELCOME_CURRENT);
    expect(lastFrame().split('\n')[0]).toBe('RUN top.vhd');
  });

  test('busyNotice takes the download link off the end of the text', () => {
    const notice = busyNotice(BUSY.slice('ERROR busy\n'.length));
    expect(notice.url).toBe(RELEASES);
    expect(notice.text).toMatch(/to simulate on your own computer\.$/);
  });

  test('busyNotice keeps a text without a link as it is', () => {
    expect(busyNotice('The server is busy.')).toEqual({ text: 'The server is busy.' });
  });
});

/** Protocol 8: the synthesis check beside a run (docs/impl_sim_only_warnings.md § 7). */
describe('the synthesis check', () => {
  const CHECK = { id: 3, top: 'top', files: ['top.vhd'] };

  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function startChecked(welcome: string) {
    const handlers = { ...recordingHandlers(), onSynthResult: vi.fn() };
    const client = new HdlClient('ws://test', handlers);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports, synthCheck: CHECK });
    const socket = FakeSocket.last;
    socket?.receive(welcome);
    return { client, handlers, socket };
  }

  const verbs = (socket: FakeSocket | undefined) => (socket?.sent ?? []).map((frame) => frame.split(/\s/)[0]);

  test('goes right before RUN, with the unit and the files as JSON', () => {
    const { socket } = startChecked(WELCOME_CURRENT);
    expect(verbs(socket)).toEqual(['WAVE', 'BOARD', 'OPTIONS', 'SYNTH-CHECK', 'RUN']);
    expect(socket?.sent.find((frame) => frame.startsWith('SYNTH-CHECK'))).toBe('SYNTH-CHECK 3\n{"top":"top","files":["top.vhd"]}');
  });

  test('is never sent to a protocol-7 backend, which gets exactly the frames it got before', () => {
    const { socket, handlers } = startChecked('WELCOME 7');
    expect(verbs(socket)).toEqual(['WAVE', 'BOARD', 'OPTIONS', 'RUN']);
    expect(handlers.onSynthResult).toHaveBeenCalledWith({ id: 3, outcome: { kind: 'unsupported' }, text: '' });
  });

  test('is not sent when the run asks for none', () => {
    runWith('top.vhd');
    expect(verbs(FakeSocket.last)).not.toContain('SYNTH-CHECK');
  });

  test('hands its answer on', () => {
    const { socket, handlers } = startChecked(WELCOME_CURRENT);
    socket?.receive('SYNTH-RESULT 3 exit 1\ntop.vhd:7:10:error: latch infered for net "q"');
    expect(handlers.onSynthResult).toHaveBeenCalledWith({ id: 3, outcome: { kind: 'exit', code: 1 }, text: 'top.vhd:7:10:error: latch infered for net "q"' });
  });

  test('keeps a finished run\'s socket open until its answer is in, then closes it', () => {
    const { socket } = startChecked(WELCOME_CURRENT);
    socket?.receive('READY');
    socket?.receive('DONE completed');
    expect(socket?.closed).toBe(false);
    socket?.receive('SYNTH-RESULT 3 exit 0\n');
    expect(socket?.closed).toBe(true);
  });

  test('closes a finished run\'s socket at once without a check', () => {
    runWith('top.vhd');
    FakeSocket.last?.receive('READY');
    FakeSocket.last?.receive('DONE completed');
    expect(FakeSocket.last?.closed).toBe(true);
  });

  test('allows compilation to finish before timing the synthesis answer', () => {
    vi.useFakeTimers();
    const { socket, handlers } = startChecked(WELCOME_CURRENT);
    vi.advanceTimersByTime(SYNTH_ANSWER_WAIT_MS + 1);
    expect(handlers.onSynthResult).not.toHaveBeenCalled();
    socket?.receive('READY');
    vi.advanceTimersByTime(SYNTH_ANSWER_WAIT_MS);
    expect(handlers.onSynthResult).toHaveBeenCalledWith({ id: 3, outcome: { kind: 'no-answer' }, text: '' });
  });

  test('gives up waiting after SYNTH_ANSWER_WAIT_MS, with no answer', () => {
    vi.useFakeTimers();
    const { socket, handlers } = startChecked(WELCOME_CURRENT);
    socket?.receive('DONE completed');
    vi.advanceTimersByTime(SYNTH_ANSWER_WAIT_MS);
    expect(handlers.onSynthResult).toHaveBeenCalledWith({ id: 3, outcome: { kind: 'no-answer' }, text: '' });
    expect(socket?.closed).toBe(true);
  });

  test('has no answer when its socket closes first', () => {
    const { socket, handlers } = startChecked(WELCOME_CURRENT);
    socket?.onclose?.();
    expect(handlers.onSynthResult).toHaveBeenCalledWith({ id: 3, outcome: { kind: 'no-answer' }, text: '' });
  });
});

describe('parseSynthResult', () => {
  test('reads an exit code and every stop', () => {
    expect(parseSynthResult('4 exit 0', 'x')).toEqual({ id: 4, outcome: { kind: 'exit', code: 0 }, text: 'x' });
    for (const kind of ['timeout', 'crash', 'unavailable', 'busy', 'skipped', 'refused'] as const) {
      expect(parseSynthResult(`4 ${kind}`, '')).toEqual({ id: 4, outcome: { kind }, text: '' });
    }
  });

  test('refuses anything else', () => {
    for (const inline of ['', 'x exit 0', '4 exit', '4 exit -1', '4 melted', '4 timeout 2', '4 exit 0 0']) {
      expect(parseSynthResult(inline, '')).toBeUndefined();
    }
  });
});

describe('a run after a checked one', () => {
  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => vi.unstubAllGlobals());

  test('closes its socket at once when it ends: the last check was cancelled with the last run, and is never answered', () => {
    const client = new HdlClient('ws://test', { ...recordingHandlers(), onSynthResult: vi.fn() });
    const settings = { recordWave: false, board: DEFAULT_BOARD.ports };
    client.run(PROJECT, 'top.vhd', null, { ...settings, synthCheck: { id: 1, top: 'top', files: ['top.vhd'] } });
    const socket = FakeSocket.last;
    socket?.receive(WELCOME_CURRENT);
    client.run(PROJECT, 'top.vhd', null, settings);
    socket?.receive('DONE completed');
    expect(socket?.closed).toBe(true);
  });
});

describe('the values at a runtime error (protocol 10)', () => {
  const VALUES = { timeFs: '30000000', scopes: [{ path: '', entity: 'tb' }], signals: [{ path: 'count', type: 'integer', width: 32, value: '11' }], unrecorded: [] };

  beforeEach(() => {
    FakeSocket.last = undefined;
    FakeSocket.initialState = FakeSocket.OPEN;
    vi.stubGlobal('WebSocket', FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A run that stops on a runtime error, its values announced before the ERROR. */
  function stoppedRun() {
    const handlers = { ...recordingHandlers(), onValues: vi.fn() };
    const client = new HdlClient('ws://test', handlers);
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    const socket = FakeSocket.last;
    socket?.receive(WELCOME_CURRENT);
    socket?.receive('READY');
    socket?.receive('VALUES-PENDING');
    socket?.receive('ERROR runtime\ntb.vhd:9:5:@30ns:(report failure): boom');
    return { client, handlers, socket };
  }

  test('the client says it reads them', () => {
    FakeSocket.initialState = FakeSocket.CONNECTING;
    new HdlClient('ws://test', recordingHandlers()).run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    FakeSocket.last?.open();
    expect(FakeSocket.last?.sent[0]).toBe('HELLO 12');
  });

  test('keeps the stopped run\'s socket open until they come, hands them on, then closes it', () => {
    const { socket, handlers } = stoppedRun();
    expect(socket?.closed).toBe(false);
    socket?.receive(`VALUES\n${JSON.stringify(VALUES)}`);
    expect({ values: handlers.onValues.mock.calls, closed: socket?.closed }).toEqual({ values: [[VALUES]], closed: true });
  });

  test('closes the socket when there are none', () => {
    const { socket, handlers } = stoppedRun();
    socket?.receive('LOG\nNo values: the run read bytes from the RS232 terminal.');
    socket?.receive('VALUES-NONE');
    expect({ values: handlers.onValues.mock.calls.length, closed: socket?.closed }).toEqual({ values: 0, closed: true });
  });

  test('gives up after VALUES_ANSWER_WAIT_MS', () => {
    vi.useFakeTimers();
    const { socket } = stoppedRun();
    vi.advanceTimersByTime(VALUES_ANSWER_WAIT_MS - 1);
    expect(socket?.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(socket?.closed).toBe(true);
  });

  test('drops a malformed frame, and still closes the socket', () => {
    const { socket, handlers } = stoppedRun();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    socket?.receive('VALUES\n{"signals": 3}');
    warn.mockRestore();
    expect({ values: handlers.onValues.mock.calls.length, closed: socket?.closed }).toEqual({ values: 0, closed: true });
  });

  test.each(['stop', 'reset'] as const)('%s, which cancels them on the server, ends the wait and closes the socket', (verb) => {
    vi.useFakeTimers();
    const { client, socket } = stoppedRun();
    client[verb]();
    expect({ sent: socket?.sent.at(-1), closed: socket?.closed, timers: vi.getTimerCount() }).toEqual({ sent: verb.toUpperCase(), closed: true, timers: 0 });
  });

  test('close ends the wait', () => {
    vi.useFakeTimers();
    const { client } = stoppedRun();
    client.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a new run forgets the last run\'s values, which no longer reach the page', () => {
    const { client, socket, handlers } = stoppedRun();
    client.run(PROJECT, 'top.vhd', null, { recordWave: false, board: DEFAULT_BOARD.ports });
    socket?.receive(`VALUES\n${JSON.stringify(VALUES)}`);
    expect(handlers.onValues).not.toHaveBeenCalled();
  });
});
