// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** A settings frame's JSON body (`UART`, `SPI`): one object, with only the fields it may have. Pure. */

/** Characters of an unknown field's name that a reason quotes: a body may be large. */
const MAX_QUOTED_NAME = 40;

/** The body's object, or why it is not one with only the known fields. */
export function readFrameObject(body: string, knownKeys: ReadonlySet<string>): Record<string, unknown> | string {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return 'the body is not valid JSON';
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'the body must be an object';
  const unknown = Object.keys(value).find((key) => !knownKeys.has(key));
  return unknown === undefined ? (value as Record<string, unknown>) : `unknown field ${JSON.stringify(unknown.slice(0, MAX_QUOTED_NAME))}`;
}
