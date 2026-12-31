// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Intel HEX, the record format Quartus and most assemblers write. A memory file is RAW HEX;
 * this converts one way or the other when the student asks for it. Pure.
 */

import { hexByte } from '../uart/uartBytes';
import { MAX_MEMORY_BYTES } from './hexText';

const HEX_RADIX = 16;
const BYTE_RANGE = 256;
const BYTES_PER_RECORD = 16;
/** Length, two address bytes, type and checksum: what every record has besides its data. */
const RECORD_OVERHEAD = 5;
const DATA_START = 4;
const RECORD = /^:((?:[0-9A-Fa-f]{2})+)$/;

const RECORD_TYPE = { data: 0, end: 1, segmentBase: 2, segmentStart: 3, linearBase: 4, linearStart: 5 } as const;
/** How far the 16-bit base of each base record is shifted. */
const BASE_SHIFT: Readonly<Record<number, number>> = { [RECORD_TYPE.segmentBase]: 4, [RECORD_TYPE.linearBase]: 16 };
/** How many data bytes each kind of record has; a data record has any number. */
const DATA_LENGTH: Readonly<Record<number, number>> = {
  [RECORD_TYPE.end]: 0,
  [RECORD_TYPE.segmentBase]: 2,
  [RECORD_TYPE.segmentStart]: 4,
  [RECORD_TYPE.linearBase]: 2,
  [RECORD_TYPE.linearStart]: 4,
};

export type IntelReading =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly line: number; readonly reason: string };

interface IntelRecord {
  readonly address: number;
  readonly type: number;
  readonly data: readonly number[];
}

const sumOf = (bytes: readonly number[]): number => bytes.reduce((sum, byte) => sum + byte, 0) % BYTE_RANGE;

const hexAddress = (address: number): string => address.toString(HEX_RADIX).toUpperCase();

/** One line's record, or what is wrong with it. */
function recordOf(line: string): IntelRecord | string {
  const digits = RECORD.exec(line)?.[1];
  if (digits === undefined) return 'this is not an Intel HEX record (: and pairs of hex digits).';
  const bytes = (digits.match(/../g) ?? []).map((pair) => parseInt(pair, HEX_RADIX));
  if (bytes.length < RECORD_OVERHEAD || bytes.length !== bytes[0] + RECORD_OVERHEAD) return 'the record has another length than it says.';
  if (sumOf(bytes) !== 0) return 'the checksum is wrong, so the line has been changed or damaged.';
  return { address: bytes[1] * BYTE_RANGE + bytes[2], type: bytes[3], data: bytes.slice(DATA_START, -1) };
}

/** The memory as its records fill it. */
class IntelMemory {
  private readonly bytes = new Uint8Array(MAX_MEMORY_BYTES);
  /** 1 for each address a record has filled. */
  private readonly filled = new Uint8Array(MAX_MEMORY_BYTES);
  private base = 0;
  private size = 0;
  ended = false;

  /** Applies one record, or says why it cannot. */
  apply(record: IntelRecord): string | undefined {
    if (record.type === RECORD_TYPE.data) return this.store(record);
    const length = DATA_LENGTH[record.type];
    if (length === undefined) return 'this kind of Intel HEX record is not known.';
    if (record.data.length !== length) return 'the record has another length than its kind has.';
    this.ended = record.type === RECORD_TYPE.end;
    const shift = BASE_SHIFT[record.type];
    if (shift !== undefined) this.base = (record.data[0] * BYTE_RANGE + record.data[1]) * 2 ** shift;
    return undefined;
  }

  get content(): Uint8Array {
    return this.bytes.slice(0, this.size);
  }

  private store({ address, data }: IntelRecord): string | undefined {
    const start = this.base + address;
    const end = start + data.length;
    if (end > MAX_MEMORY_BYTES) return `address ${hexAddress(start)} is past the ${MAX_MEMORY_BYTES} bytes a memory file can hold.`;
    const clash = data.findIndex((byte, at) => this.filled[start + at] === 1 && this.bytes[start + at] !== byte);
    if (clash >= 0) return `address ${hexAddress(start + clash)} already has another byte from a line above.`;
    this.bytes.set(data, start);
    this.filled.fill(1, start, end);
    this.size = Math.max(this.size, end);
    return undefined;
  }
}

/** The bytes of an Intel HEX file from address 0; addresses it leaves out are 00. A cut or joined file is refused, not half read. */
export function readIntelHex(text: string): IntelReading {
  const memory = new IntelMemory();
  const lines = text.trimEnd().split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (line.trim() === '') continue;
    if (memory.ended) return { ok: false, line: index + 1, reason: 'there is more after the end record (:00000001FF).' };
    const record = recordOf(line.trim());
    const problem = typeof record === 'string' ? record : memory.apply(record);
    if (problem !== undefined) return { ok: false, line: index + 1, reason: problem };
  }
  if (!memory.ended) return { ok: false, line: lines.length, reason: 'the end record (:00000001FF) is missing, so a part of the file may be too.' };
  return { ok: true, bytes: memory.content };
}

function recordText(address: number, type: number, data: readonly number[]): string {
  const bytes = [data.length, Math.floor(address / BYTE_RANGE), address % BYTE_RANGE, type, ...data];
  const checksum = (BYTE_RANGE - sumOf(bytes)) % BYTE_RANGE;
  return `:${[...bytes, checksum].map(hexByte).join('')}\n`;
}

export function formatIntelHex(bytes: Uint8Array): string {
  const records: string[] = [];
  for (let at = 0; at < bytes.length; at += BYTES_PER_RECORD) {
    records.push(recordText(at, RECORD_TYPE.data, [...bytes.subarray(at, at + BYTES_PER_RECORD)]));
  }
  return [...records, recordText(0, RECORD_TYPE.end, [])].join('');
}
