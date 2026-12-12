// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { waveArguments } from '../engines/ghdlEngine.js';
import { decodeClientFrame, decodeServerFrame, encodeClientFrame, encodeServerFrame, type ServerFrame } from '../protocol.js';
import { DEFAULT_DUMP_FILE, findOwnDump } from '../verilog/dumpDetection.js';
import { compileArguments } from '../verilog/process.js';
import { batchRunArguments } from '../verilog/run.js';
import { validateSourceName } from '../verilog/fileNames.js';
import { WAVE_MODULE_NAME, waveModuleSource, wavePlusarg } from '../verilog/waveModule.js';
import { isOwnDumpNotice, limitText, overLimitMessage, sizeLimitMessage } from './waveConsole.js';
import { sendWaveFile } from './waveTransfer.js';

const SYSTEM_INSTALL = { iverilog: 'iverilog', vvp: 'vvp' };

describe('WAVE frames', () => {
  test('client frames round-trip', () => {
    for (const text of ['WAVE on', 'WAVE off', 'WAVE-GET 7', 'WAVE-LIMIT 33554432']) {
      const frame = decodeClientFrame(text);
      assert.ok(!('message' in frame), text);
      assert.equal(encodeClientFrame(frame), text);
    }
    assert.deepEqual(decodeClientFrame('WAVE on'), { verb: 'WAVE', on: true });
    assert.deepEqual(decodeClientFrame('WAVE-LIMIT 33554432'), { verb: 'WAVE-LIMIT', limit: { ok: true, bytes: 33554432 } });
  });

  test('an invalid WAVE-LIMIT is decoded as invalid, so the session can clear the request', () => {
    for (const text of ['WAVE-LIMIT', 'WAVE-LIMIT 0', 'WAVE-LIMIT -5', 'WAVE-LIMIT 1.5', 'WAVE-LIMIT 1e9', 'WAVE-LIMIT 99999999999999999', 'WAVE-LIMIT 16 32', 'WAVE-LIMIT 16\nbody']) {
      const frame = decodeClientFrame(text);
      assert.ok(!('message' in frame) && frame.verb === 'WAVE-LIMIT' && !frame.limit.ok, text);
    }
  });

  test('bad client frames are refused', () => {
    for (const text of ['WAVE', 'WAVE maybe', 'WAVE-GET', 'WAVE-GET x', 'WAVE-GET -1']) {
      assert.ok('message' in decodeClientFrame(text), text);
    }
  });

  test('server frames round-trip', () => {
    const frames: ServerFrame[] = [
      { verb: 'WAVE-READY', run: 3, format: 'ghw', bytes: 2420, status: 'complete' },
      { verb: 'WAVE-READY', run: 4, format: 'vcd', bytes: 16, status: 'size-limit' },
      { verb: 'WAVE-BEGIN', run: 3, bytes: 2420 },
      { verb: 'WAVE-END', run: 3 },
      { verb: 'WAVE-NONE', run: 2 },
    ];
    for (const frame of frames) assert.deepEqual(decodeServerFrame(encodeServerFrame(frame)), frame);
    assert.ok('message' in decodeServerFrame('WAVE-READY 3 fst 10 complete'));
    assert.ok('message' in decodeServerFrame('WAVE-READY 3 vcd 10 crashed'));
  });

  test("WAVE-READY's optional end time: whole femtoseconds, even past 2^53", () => {
    const frame: ServerFrame = { verb: 'WAVE-READY', run: 3, format: 'ghw', bytes: 2420, status: 'complete', endFs: 300e12 };
    assert.equal(encodeServerFrame(frame), 'WAVE-READY 3 ghw 2420 complete 300000000000000');
    assert.deepEqual(decodeServerFrame(encodeServerFrame(frame)), frame);
    assert.equal(encodeServerFrame({ ...frame, endFs: 1e21 }), 'WAVE-READY 3 ghw 2420 complete 1000000000000000000000');
    assert.ok('message' in decodeServerFrame('WAVE-READY 3 ghw 2420 complete 3e14'));
    assert.ok('message' in decodeServerFrame('WAVE-READY 3 ghw 2420 complete -5'));
  });

  test("WAVE-READY's limit (protocol 11): a sixth field, the end time `-` when there is none", () => {
    const frame: ServerFrame = { verb: 'WAVE-READY', run: 3, format: 'ghw', bytes: 2420, status: 'size-limit', limit: 16777216 };
    assert.equal(encodeServerFrame(frame), 'WAVE-READY 3 ghw 2420 size-limit - 16777216');
    assert.deepEqual(decodeServerFrame(encodeServerFrame(frame)), frame);
    const withEnd: ServerFrame = { ...frame, endFs: 300e12 };
    assert.equal(encodeServerFrame(withEnd), 'WAVE-READY 3 ghw 2420 size-limit 300000000000000 16777216');
    assert.deepEqual(decodeServerFrame(encodeServerFrame(withEnd)), withEnd);
    // 0 is a valid HDL_MAX_WAVE_BYTES, so a valid limit.
    assert.deepEqual(decodeServerFrame('WAVE-READY 3 ghw 2420 size-limit - 0'), { ...frame, limit: 0 });
    for (const bad of ['- 1.5', '- x', 'x 16', '- 16 7', '-', '- 99999999999999999']) {
      assert.ok('message' in decodeServerFrame(`WAVE-READY 3 ghw 2420 complete ${bad}`), bad);
    }
  });
});

describe('GHDL wave arguments', () => {
  test('GHW or VCD, after the entity name, never --vcd-4states', () => {
    assert.deepEqual(waveArguments({ format: 'ghw' }, 'wave-1.ghw'), ['--wave=wave-1.ghw']);
    assert.deepEqual(waveArguments({ format: 'vcd' }, 'wave-2.vcd'), ['--vcd=wave-2.vcd']);
    assert.deepEqual(waveArguments(undefined, 'wave-2.vcd'), []);
  });
});

describe('the Verilog helper module', () => {
  test('dumps the top from a plusarg file name', () => {
    const source = waveModuleSource('counter_tb');
    assert.match(source, /module hdlboard_wave;/);
    assert.match(source, /\$dumpvars\(0, counter_tb\);/);
    assert.match(source, /\$value\$plusargs\("hdlboard_wave=%s", file_name\)/);
    assert.equal(wavePlusarg('wave-3.vcd'), '+hdlboard_wave=wave-3.vcd');
  });

  test('compiled as a root before the testbench, its file name reserved', () => {
    const args = compileArguments(SYSTEM_INSTALL, { dir: '.', target: 'tb', files: ['hdlboard_wave.v', 'tb.v'], extraRoots: [WAVE_MODULE_NAME] });
    assert.deepEqual(args.slice(args.indexOf('-s'), args.indexOf('-o')), ['-s', 'hdlboard_wave', '-s', 'tb']);
    assert.equal(validateSourceName('hdlboard_wave.v').ok, false);
    assert.deepEqual(batchRunArguments(SYSTEM_INSTALL, ['+hdlboard_wave=wave-1.vcd']), ['-n', '-i', 'sim.vvp', '+hdlboard_wave=wave-1.vcd']);
  });
});

describe('the student’s own dump', () => {
  test('none', () => {
    assert.deepEqual(findOwnDump(['module t; initial $display("$dumpvars"); endmodule']), { present: false });
    assert.deepEqual(findOwnDump(['// $dumpvars(0, t);\n/* $dumpfile("a.vcd"); */ module t; endmodule']), { present: false });
  });

  test('$dumpvars without $dumpfile writes dump.vcd', () => {
    assert.deepEqual(findOwnDump(['module t; initial if (x) $dumpvars(0, t); endmodule']), { present: true, file: DEFAULT_DUMP_FILE });
  });

  test('a plain $dumpfile name, also in a header', () => {
    assert.deepEqual(findOwnDump(['module t; endmodule', 'initial begin $dumpfile ( "my_wave.vcd" ); $dumpvars; end']), {
      present: true,
      file: 'my_wave.vcd',
    });
  });

  test('a path, another extension or a computed name cannot be offered', () => {
    assert.deepEqual(findOwnDump(['initial $dumpfile("../out/w.vcd");']), { present: true });
    assert.deepEqual(findOwnDump(['initial $dumpfile("w.fst");']), { present: true });
    assert.deepEqual(findOwnDump(['initial $dumpfile(name);']), { present: true });
  });
});

describe('console lines', () => {
  test("Icarus's notice for HDLBoard's own file is recognised", () => {
    assert.equal(isOwnDumpNotice('VCD info: dumpfile wave-7.vcd opened for output.', 'wave-7.vcd'), true);
    assert.equal(isOwnDumpNotice('VCD info: dumpfile mine.vcd opened for output.', 'wave-7.vcd'), false);
  });

  test('the size-limit message names the limit and explains how to end the testbench', () => {
    assert.match(sizeLimitMessage(16 * 1024 * 1024), /passed the 16 MiB limit, so the simulation was stopped there\..*std\.env\.stop/);
  });

  test('the over-limit message says nothing about how the run ended', () => {
    assert.equal(overLimitMessage(32 * 1024 * 1024), 'The waveform passed the 32 MiB limit and is marked as too large.');
  });

  test('a limit is whole MiB, or else exact bytes – never a rounded 0.0 MiB', () => {
    assert.equal(limitText(16 * 1024 * 1024), '16 MiB');
    assert.equal(limitText(128 * 1024 * 1024), '128 MiB');
    assert.equal(limitText(1_000_000), '1,000,000 bytes');
    assert.equal(limitText(1), '1 bytes');
    assert.equal(limitText(0), '0 bytes');
  });
});

describe('sendWaveFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hdl-wave-test-'));
  const path = join(dir, 'wave-1.vcd');
  const content = Buffer.from(Array.from({ length: 50_000 }, (_, i) => `#${i * 5}\n${i % 2}!\n`).join(''));
  writeFileSync(path, content);

  test('WAVE-BEGIN, gzip in frames no larger than the limit, WAVE-END', async () => {
    const frames: ServerFrame[] = [];
    const chunks: Buffer[] = [];
    await sendWaveFile({ path, run: 1, sink: { send: (f) => frames.push(f), sendBinary: (c) => chunks.push(c) }, isCurrent: () => true, maxFrameBytes: 4096 });
    assert.deepEqual(frames, [
      { verb: 'WAVE-BEGIN', run: 1, bytes: content.length },
      { verb: 'WAVE-END', run: 1 },
    ]);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((c) => c.length <= 4096));
    assert.deepEqual(gunzipSync(Buffer.concat(chunks)), content);
  });

  test('a missing file is WAVE-NONE', async () => {
    const frames: ServerFrame[] = [];
    await sendWaveFile({ path: join(dir, 'gone.vcd'), run: 2, sink: { send: (f) => frames.push(f), sendBinary: () => {} }, isCurrent: () => true });
    assert.deepEqual(frames, [{ verb: 'WAVE-NONE', run: 2 }]);
  });

  test('sends no further frame while the sink is still writing one', async () => {
    const chunks: Buffer[] = [];
    let release!: () => void;
    let firstWritten!: () => void;
    const writing = new Promise<void>((resolve) => (release = resolve));
    const firstChunk = new Promise<void>((resolve) => (firstWritten = resolve));
    const sendBinary = async (chunk: Buffer) => {
      chunks.push(chunk);
      firstWritten();
      await writing;
    };
    const pending = sendWaveFile({ path, run: 1, maxFrameBytes: 4096, isCurrent: () => true, sink: { send: () => {}, sendBinary } });
    await firstChunk;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const sentWhileWriting = chunks.length;
    release();
    await pending;
    assert.equal(sentWhileWriting, 1);
  });

  test('a run that stops being current stops sending', async () => {
    const frames: ServerFrame[] = [];
    let current = true;
    const chunks: Buffer[] = [];
    await sendWaveFile({
      path,
      run: 3,
      sink: { send: (f) => frames.push(f), sendBinary: (c) => { chunks.push(c); current = false; } },
      isCurrent: () => current,
      maxFrameBytes: 1024,
    });
    assert.deepEqual(frames, [{ verb: 'WAVE-BEGIN', run: 3, bytes: content.length }]);
    assert.equal(chunks.length, 1);
    rmSync(dir, { recursive: true, force: true });
  });
});
