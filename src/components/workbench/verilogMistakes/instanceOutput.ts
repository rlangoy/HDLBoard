// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The port of an instance that drives a `reg`. Icarus reports the `reg` in the words it has
 * for an `assign`, and names the port in the message after it. Pure.
 */

import type { LocatedDiagnostic } from '../diagnosticLocation';

export interface DrivingPort {
  readonly port: string;
  readonly module: string;
}

const PORT_NEEDS_NET = /^(?:Output port expression must support a|Inout port expression must support) continuous assignment\.$/;
const CONNECTED_PORT = /^Port \d+ \((?<port>[^)]+)\) of (?<module>\S+) is connected to (?<target>.+)$/;

/** The port connected to `name` on the line of `diagnostic`; `undefined` when an `assign` drives it. */
export function drivingPort(name: string, diagnostic: LocatedDiagnostic, located: readonly LocatedDiagnostic[]): DrivingPort | undefined {
  const onItsLine = located.filter(({ fileId, line, message }) => fileId === diagnostic.fileId && line === diagnostic.line && PORT_NEEDS_NET.test(message));
  for (const detail of onItsLine.flatMap(({ details }) => details)) {
    const { port, module, target = '' } = CONNECTED_PORT.exec(detail)?.groups ?? {};
    if (target.match(/[A-Za-z_]\w*/g)?.includes(name)) return { port, module };
  }
  return undefined;
}
