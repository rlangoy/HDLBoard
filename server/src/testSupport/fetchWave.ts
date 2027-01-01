// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { gunzipSync } from 'node:zlib';
import type { WsTestClient } from './WsTestClient.js';

const FETCH_TIMEOUT_MS = 60_000;

/** Sends WAVE-GET and returns the uncompressed file, or the WAVE-NONE it got. */
export async function fetchWave(client: WsTestClient, run: number): Promise<Buffer | 'none'> {
  const fromBinary = client.binary.length;
  client.sendFrame({ verb: 'WAVE-GET', run });
  const end = await client.until((frame) => (frame.verb === 'WAVE-END' || frame.verb === 'WAVE-NONE') && frame.run === run, FETCH_TIMEOUT_MS);
  if (end.verb === 'WAVE-NONE') return 'none';
  return gunzipSync(Buffer.concat(client.binary.slice(fromBinary)));
}

/** The values the first signal called `name` takes in a VCD, in order, as they are written there. */
export function vcdValues(vcd: string, name: string): string[] {
  const id = new RegExp(`^\\$var \\w+ \\d+ (?<id>\\S+) ${name}\\b`, 'im').exec(vcd)?.groups?.id;
  if (id === undefined) return [];
  return vcd.split(/\r?\n/).flatMap((line) => {
    if (line.startsWith('b')) return line.endsWith(` ${id}`) ? [line.slice(1, line.indexOf(' '))] : [];
    return /^[01xzu]/i.test(line) && line.slice(1) === id ? [line.slice(0, 1)] : [];
  });
}
