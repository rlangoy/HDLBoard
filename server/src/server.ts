// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * WebSocket server entry point — ../../docs/ghdl_implementation_plan.md § 7.1,
 * § 5.8, § 11. Accepts connections, speaks HELLO/WELCOME, and dispatches
 * everything else to a per-connection Session.
 *
 * Two deployments, one code path:
 *
 *  - **Server mode** (`./scripts/start.sh`, `node dist/server.js`) — WebSocket
 *    only, bound to `0.0.0.0` so the LAN can reach it, with the frontend
 *    served separately by Vite on its own port. This is the default and
 *    behaves exactly as it always has.
 *  - **Desktop mode** (the packaged Windows app) — `serveDir` is set, so
 *    this also serves the built frontend over HTTP and binds loopback
 *    only. One port, one origin: the renderer derives its WebSocket URL
 *    from `window.location`, so page and socket must agree, and they
 *    cannot under `file://` (hostname is empty there). Serving the
 *    frontend from here is what lets the Electron app reuse `src/**`
 *    completely unmodified.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream, promises as fs } from 'node:fs';
import { extname, normalize, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { setGhdlExe } from './ghdl.js';
import { resolveGhdlExe } from './ghdlPath.js';
import { setToolPaths } from './verilog/tools.js';
import { hasShellSpecial, resolveToolPaths, withUsableBundledDir } from './verilog/toolPaths.js';
import { hasSpace, posixLinkPath, windowsShortPath } from './verilog/shortPath.js';
import { TOOL_ARGS_USAGE, parseToolArgs } from './cliArgs.js';
import {
  GITHUB_SIGNINS_PER_MINUTE,
  IDLE_GRACE_SECONDS,
  MAX_SESSIONS,
  REPLACE_AFTER_MINUTES,
  TRUSTED_HTTP_PROXIES,
  TRUSTED_PROXIES,
  WS_PORT,
  readIntSetting,
  readIntSettingOr,
} from './settings.js';
import {
  ReplacementPolicy,
  closedIdleText,
  closedLogLine,
  closedSimulatingText,
  fullText,
  refusedLogLine,
  sessionsFrom,
  type Newcomer,
} from './sessionLimit.js';
import { MS_PER_MINUTE, MS_PER_SECOND } from './timeUnits.js';
import { clientAddress, loggedAddress } from './clientAddress.js';
import {
  GitHubAuthForwarder,
  credentialsFromEnv,
  handleGitHubAuthRequest,
  isGitHubAuthPath,
  type OAuthAppCredentials,
} from './githubAuth.js';
import { socketRequestAllowed } from './requestOrigin.js';
import { UpgradeLimiter } from './rateLimit.js';
import { EXPLAINED_REFUSALS_PER_MINUTE, readWsLimits, TOO_MANY_CONNECTIONS_TEXT, tooManyConnectionsLogLine, type WsLimits } from './wsLimits.js';
import { MAX_CLIENT_FRAME_BYTES } from './frameLimits.js';
import { ClientConnection, refuseBusy, type ConnectionContext } from './clientConnection.js';
import { resolveWaveLimits } from './wave/waveLimits.js';

const WSPATH = '/hdlsim';
// The path's name from when GHDL was the only simulator; still accepted so an
// older page or proxy config keeps working. New clients use WSPATH.
const LEGACY_WSPATH = '/ghdlsim';
/** Log lines a minute about one address over its connection budget: a flood of refusals is one line. */
const REFUSAL_LOG_LINES_PER_MINUTE = 1;

export interface BackendOptions {
  /** Defaults to `HDL_WS_PORT` (or the legacy `GHDL_WS_PORT`), then 9010. */
  port?: number;
  /**
   * A GHDL installation, the program in its `bin/` (the packaged app's `resources/ghdl`).
   * Set, it wins over `ghdlExe` and over the environment. Defaults to `GHDL_DIR`.
   */
  ghdlDir?: string;
  /** Absolute path to the GHDL executable. Defaults to `GHDL_EXE`, then `'ghdl'`. */
  ghdlExe?: string;
  /**
   * The flat Icarus Verilog tree the packaged app ships (`resources/iverilog`). Set, it
   * wins over the executables below and over the environment. Defaults to `IVERILOG_DIR`.
   */
  iverilogDir?: string;
  /** Absolute path to `iverilog`. Defaults to `IVERILOG_EXE`, then `'iverilog'` on PATH. */
  iverilogExe?: string;
  /** Absolute path to `vvp`. Defaults to `VVP_EXE`, then the one beside `iverilogExe`. */
  vvpExe?: string;
  /**
   * Directory of the built frontend to serve over HTTP. Unset (the
   * default) keeps today's WebSocket-only, LAN-bound behaviour.
   */
  serveDir?: string;
  /**
   * § 7.1/§ 11 — bounds how many students can simulate at once. Defaults to
   * `HDL_MAX_SESSIONS` (or the legacy `GHDL_MAX_SESSIONS`), then 32.
   */
  maxSessions?: number;
  /**
   * On a full server, when no idle session can be closed, a session open at least this many
   * minutes is closed for a new one (sessionLimit.ts); 0 closes nothing and refuses the new
   * one instead. Defaults to `HDL_REPLACE_AFTER_MINUTES`, then 9.
   */
  replaceAfterMinutes?: number;
  /**
   * On a full server, a session idle less than this is spared unless its address has another
   * (sessionLimit.ts). Defaults to `HDL_IDLE_GRACE_SECONDS`, then 60.
   */
  idleGraceSeconds?: number;
  /**
   * How many proxies in front of the backend append to `X-Forwarded-For`; 0 ignores the
   * header (clientAddress.ts). Defaults to `HDL_TRUSTED_PROXIES`, then 0.
   */
  trustedProxies?: number;
  /**
   * The same for plain HTTP requests (the GitHub sign-in routes). Defaults to
   * `HDL_TRUSTED_HTTP_PROXIES`, then `trustedProxies`.
   */
  trustedHttpProxies?: number;
  /** GitHub sign-ins started per client address and minute. Defaults to `HDL_GITHUB_SIGNINS_PER_MINUTE`, then 20. */
  githubSignInsPerMinute?: number;
  /** WebSocket abuse limits; defaults read from HDL_WS_* settings (docs/HOSTING.md). */
  wsLimits?: Partial<WsLimits>;
  /**
   * How large a waveform a client may ask for with `WAVE-LIMIT`, in bytes: the desktop app's
   * slider (docs/impl_wave_limit_slider.md). An administrator's `HDL_MAX_WAVE_BYTES` caps it.
   * Omitted, no request passes the server's own limit. Invalid, the backend does not start.
   */
  maxWaveRequestBytes?: number;
  /** The clock sessions' ages are measured on, in ms. Defaults to `Date.now`; tests move it. */
  now?: () => number;
  /**
   * The GitHub OAuth App the sign-in routes forward for (githubAuth.ts). Defaults to
   * `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, then HDLBoard's own app without a secret.
   */
  githubOAuthApp?: OAuthAppCredentials;
}

export interface BackendHandle {
  /**
   * Destroys every session (and its simulator child) and closes the socket.
   * `onClosed` fires once the listening socket is fully released — the
   * script entry uses it to exit only after teardown, rather than racing
   * the sessions' own async temp-directory cleanup.
   */
  stop(onClosed?: () => void): void;
  /** The port actually listening — useful to log. */
  port: number;
  /**
   * Resolves once the port is listening. Rejects with the listen error — `EADDRINUSE`
   * when something else holds the port — which `listen()` can only report
   * asynchronously, after `startBackend` has already returned.
   */
  ready: Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * The request's path, percent-decoded, or `undefined` for a malformed escape such as
 * `/%E0%A4%A` — `decodeURIComponent` throws on those, and from inside a request handler
 * that is an unhandled rejection, which ends the process.
 */
function decodedPath(req: IncomingMessage): string | undefined {
  try {
    return decodeURIComponent((req.url ?? '/').split('?')[0]);
  } catch {
    return undefined;
  }
}

/**
 * An upgrade request's path, or `undefined` when it is no URL. `new URL` throws on some
 * request targets Node's parser lets through (`GET //`), and a throw inside the `upgrade`
 * handler ends the process: one request would take every session down.
 */
function upgradePathname(req: IncomingMessage): string | undefined {
  try {
    return new URL(req.url ?? '/', 'http://localhost').pathname;
  } catch {
    return undefined;
  }
}

/**
 * Serves one file out of `rootDir`. The `normalize`-then-prefix-check is
 * the path traversal guard: a request for `/../../etc/passwd` normalizes
 * to something outside `rootDir`, and anything that does is refused
 * rather than clamped, so there is no encoding trick that turns into a
 * read. Loopback-only binding already makes this hard to reach, but a
 * static server that can leave its root is a bug regardless of who can
 * talk to it.
 */
async function serveStatic(rootDir: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const urlPath = decodedPath(req);
  if (urlPath === undefined) {
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end('Bad request');
    return;
  }
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const target = resolve(rootDir, normalize(rel));

  if (target !== rootDir && !target.startsWith(rootDir + sep)) {
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'content-type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'content-length': stat.size,
      // The desktop app reinstalls over itself and the asset names are
      // content-hashed by Vite anyway; caching index.html would just mean
      // a stale shell after an upgrade.
      'cache-control': 'no-cache',
    });
    // A file removed between the stat and the read fails here, after the headers
    // went out; unhandled, that stream error would take the backend down.
    createReadStream(target)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}

/**
 * Starts the backend. Returns a handle rather than running to process
 * exit, so Electron can own the lifecycle — it calls `stop()` from
 * `before-quit`, where a process signal never arrives.
 */
export function startBackend(opts: BackendOptions = {}): BackendHandle {
  const port = opts.port ?? readIntSetting(WS_PORT);
  const maxSessions = opts.maxSessions ?? readIntSetting(MAX_SESSIONS);
  const replaceAfterMs = (opts.replaceAfterMinutes ?? readIntSetting(REPLACE_AFTER_MINUTES)) * MS_PER_MINUTE;
  const idleGraceMs = (opts.idleGraceSeconds ?? readIntSetting(IDLE_GRACE_SECONDS)) * MS_PER_SECOND;
  const trustedProxies = opts.trustedProxies ?? readIntSetting(TRUSTED_PROXIES);
  const trustedHttpProxies = opts.trustedHttpProxies ?? readIntSettingOr(TRUSTED_HTTP_PROXIES, trustedProxies);
  const replacementPolicy = new ReplacementPolicy(replaceAfterMs, idleGraceMs);
  const now = opts.now ?? Date.now;
  // Budgets refill on a clock that never jumps; tests move `now` instead.
  const monotonicNow = opts.now ?? (() => performance.now());
  const wsLimits = readWsLimits(opts.wsLimits);
  const waveLimits = resolveWaveLimits(opts.maxWaveRequestBytes);
  const upgrades = new UpgradeLimiter({ perMinute: wsLimits.upgradesPerMinute, now: monotonicNow });
  const refusalLogLines = new UpgradeLimiter({ perMinute: REFUSAL_LOG_LINES_PER_MINUTE, now: monotonicNow });
  const explainedRefusals = new UpgradeLimiter({ perMinute: EXPLAINED_REFUSALS_PER_MINUTE, now: monotonicNow });
  const serveDir = opts.serveDir ? resolve(opts.serveDir) : null;
  // Before anything can spawn.
  const ghdlExe = resolveGhdlExe(process.env, opts);
  setGhdlExe(ghdlExe);
  const shorten = process.platform === 'win32' ? windowsShortPath : posixLinkPath;
  const iverilogTools = withUsableBundledDir(resolveToolPaths(process.env, opts), shorten);
  setToolPaths(iverilogTools);
  if (process.platform === 'win32' && iverilogTools.bundledDir !== undefined && hasSpace(iverilogTools.bundledDir)) {
    console.warn(
      `hdl-board: the Icarus Verilog folder "${iverilogTools.bundledDir}" contains a space and has no 8.3 short name; ` +
        'Verilog compiles will fail. Install HDLBoard to a folder without spaces.',
    );
  }
  if (process.platform !== 'win32' && iverilogTools.bundledDir !== undefined && hasShellSpecial(iverilogTools.bundledDir)) {
    console.warn(
      `hdl-board: the Icarus Verilog folder "${iverilogTools.bundledDir}" contains a space or shell character and no link ` +
        'to it could be made in the temporary directory; Verilog compiles will fail. Move HDLBoard to a plainer folder.',
    );
  }

  // Desktop mode is a single-user app on one machine; exposing a simulator
  // spawner to the LAN there would be a gratuitous attack surface.
  const host = serveDir ? '127.0.0.1' : '0.0.0.0';

  const githubAuth = new GitHubAuthForwarder(opts.githubOAuthApp ?? credentialsFromEnv(process.env));
  const githubSignInsPerMinute = opts.githubSignInsPerMinute ?? readIntSetting(GITHUB_SIGNINS_PER_MINUTE);
  const githubSignIns = new UpgradeLimiter({ perMinute: githubSignInsPerMinute, now: monotonicNow });
  const githubRefusalLogLines = new UpgradeLimiter({ perMinute: REFUSAL_LOG_LINES_PER_MINUTE, now: monotonicNow });
  const admitGitHubSignIn = (req: IncomingMessage): boolean => {
    const address = clientAddress(req, trustedHttpProxies);
    if (githubSignIns.take(address)) return true;
    if (githubRefusalLogLines.take(address)) {
      console.log(`hdl-board: GitHub sign-in refused ${loggedAddress(req, trustedHttpProxies)}, over its ${githubSignInsPerMinute} a minute`);
    }
    return false;
  };

  const httpServer: Server = createServer((req, res) => {
    // GitHub sign-in for the page, in both modes: the page reaches it where it reaches the socket.
    if (isGitHubAuthPath(decodedPath(req) ?? '')) {
      // Unhandled, a rejection here (a client gone mid-answer) would end the process.
      handleGitHubAuthRequest({ forwarder: githubAuth, admitSignIn: admitGitHubSignIn }, req, res).catch(() => res.destroy());
    } else if (serveDir) {
      void serveStatic(serveDir, req, res);
    } else {
      // Matches what `new WebSocketServer({ port })` used to answer to a
      // plain GET: this endpoint speaks WebSocket, nothing else.
      res.writeHead(426, { 'content-type': 'text/plain' });
      res.end('Upgrade Required — this port speaks WebSocket at ' + WSPATH);
    }
  });

  /**
   * `noServer` rather than `{ port }`: the HTTP server above owns the
   * port, and the upgrade is routed by path so `/hdlsim` (or the legacy
   * `/ghdlsim`) is a socket
   * while everything else stays a normal request.
   */
  // `autoPong` off: a ping is answered through the connection's output, under its cap and budget.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_FRAME_BYTES, autoPong: false });

  httpServer.on('upgrade', (req, socket: Duplex, head) => {
    socket.on('error', () => socket.destroy());
    const pathname = upgradePathname(req);
    if (pathname !== WSPATH && pathname !== LEGACY_WSPATH) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    // Only HDLBoard's own page may start simulations, never another site (requestOrigin.ts).
    if (!socketRequestAllowed(req, { loopbackOnly: serveDir !== null })) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    // Counted after the Origin check: another site open in one student's browser must not
    // spend the budget of everyone behind that student's address (a school's NAT).
    const address = clientAddress(req, trustedProxies);
    if (upgrades.take(address)) wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    else if (explainedRefusals.take(address)) wss.handleUpgrade(req, socket, head, (ws) => refuseOverBudget(ws, req, address));
    else shedOverBudget(socket, req, address);
  });

  /** Past the refusals explained (EXPLAINED_REFUSALS_PER_MINUTE): an HTTP 429, with no WebSocket to set up. */
  const shedOverBudget = (socket: Duplex, req: IncomingMessage, address: string) => {
    if (refusalLogLines.take(address)) console.log(tooManyConnectionsLogLine(loggedAddress(req, trustedProxies), wsLimits.upgradesPerMinute));
    socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
    socket.destroy();
  };

  /**
   * An address over its connection budget is told why, as `ERROR busy`, like a full
   * server's newcomer: a page cannot read an HTTP 429 to a WebSocket, and showed only
   * "stopped". No session is made. Logged at most once a minute for each address.
   */
  const refuseOverBudget = (ws: WebSocket, req: IncomingMessage, address: string) => {
    const logAddress = loggedAddress(req, trustedProxies);
    const logLine = refusalLogLines.take(address) ? tooManyConnectionsLogLine(logAddress, wsLimits.upgradesPerMinute) : undefined;
    refuseBusy(ws, wsLimits, { text: TOO_MANY_CONNECTIONS_TEXT, logLine, logAddress });
  };

  /**
   * Every live connection, so shutdown can reach them. Without this, killing
   * the backend (`stop.sh`, Ctrl-C, a restart) left each session's `ghdl -r`
   * child orphaned and spinning at 100 % CPU forever — the wrapper loops on
   * purpose (§ 5), so nothing ever ends it on its own, and § 7.2's teardown
   * only ever fired on a WebSocket close. Real incident, § 5.10.
   */
  const connections = new Set<ClientConnection>();
  const context: ConnectionContext = {
    limits: wsLimits,
    now,
    monotonicNow,
    onEnded: (connection) => connections.delete(connection),
    waveLimits,
  };

  /** Closes the connection the policy picks for `newcomer`; false when it picks none. */
  const makeRoomFor = (newcomer: Newcomer): boolean => {
    const open = [...connections];
    const closed = replacementPolicy.sessionToClose(open, newcomer);
    if (closed === undefined) return false;
    const sameAddress = sessionsFrom(closed.clientAddress, open, newcomer);
    const text = closed.simulating ? closedSimulatingText() : closedIdleText();
    // Ended now, not on its close: the place is the new connection's at once.
    closed.closeBusy(text, closedLogLine(closed, sameAddress, newcomer));
    return true;
  };

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const logAddress = loggedAddress(req, trustedProxies);
    const newcomer: Newcomer = { clientAddress: clientAddress(req, trustedProxies), logAddress, at: now() };
    const hasPlace = connections.size < maxSessions || makeRoomFor(newcomer);
    if (hasPlace) connections.add(new ClientConnection(ws, newcomer, context));
    else refuseBusy(ws, wsLimits, { text: fullText(maxSessions), logLine: refusedLogLine([...connections], newcomer), logAddress });
  });

  // Only a listen error belongs to `ready`; once listening, the listener is removed so
  // a later error is not silently absorbed by an already-settled promise.
  const ready = new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.once('listening', () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  httpServer.listen(port, host, () => {
    console.log(`hdl-board simulation backend listening on ws://${host}:${port}${WSPATH}`);
    console.log(`hdl-board GHDL: ${ghdlExe}`);
    console.log(`hdl-board Icarus Verilog: ${iverilogTools.iverilog}${iverilogTools.bundledDir ? ' (bundled tree)' : ''}`);
    if (serveDir) console.log(`hdl-board serving frontend from ${serveDir} on http://${host}:${port}/`);
  });

  let stopped = false;
  return {
    port,
    ready,
    stop: (onClosed?: () => void) => {
      if (stopped) {
        onClosed?.();
        return;
      }
      stopped = true;
      for (const connection of [...connections]) connection.end();
      // An open WebSocket is a live connection as far as the HTTP server
      // is concerned, so `httpServer.close()` would wait forever on it —
      // its callback only fires once every connection has ended.
      for (const client of wss.clients) client.terminate();
      wss.close();
      httpServer.close(() => onClosed?.());
    },
  };
}

/**
 * Script entry. `pathToFileURL` rather than string-concatenating
 * `file://`: on Windows `process.argv[1]` is `C:\…\server.js`, whose URL
 * form is `file:///C:/…/server.js`, so the naive comparison is never
 * equal there and the backend would silently refuse to start as a script.
 */
const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

// Re-exported for Electron, which reads the same flags from its own argv.
export { parseToolArgs };

if (invokedDirectly) {
  const parsed = parseToolArgs(process.argv.slice(2), { strict: true });
  if (!parsed.ok) {
    console.error(`hdl-board backend: ${parsed.error}\n${TOOL_ARGS_USAGE}`);
    process.exit(2);
  }
  const backend = startBackend(parsed.args);
  backend.ready.catch((err: unknown) => {
    console.error(`hdl-board backend could not listen on port ${backend.port}: ${String(err)}`);
    process.exit(1);
  });

  /**
   * A signalled backend must not outlive its simulator children (§ 5.10). Node's
   * default SIGTERM/SIGINT disposition exits immediately without unwinding
   * anything, which is exactly how `stop.sh` (a plain `kill`) used to strand
   * them. Killing each child is synchronous, so it completes before the exit
   * below regardless of what the socket close is doing.
   *
   * Registered only for the script entry: an embedding host (Electron)
   * drives teardown through `stop()` on its own lifecycle and must not
   * inherit process-wide handlers for signals it never sends.
   */
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received — shutting down before exit.`);
    backend.stop(() => process.exit(0));
    // A socket that never finishes closing must not hold the process open.
    setTimeout(() => process.exit(0), 1000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
