// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Electron main process for the HDLBoard desktop app.
 *
 * The whole architecture is three lines of intent: start the existing
 * backend in-process, have it serve the existing frontend over loopback
 * HTTP, and point a BrowserWindow at it. Nothing is reimplemented for the
 * desktop — the renderer is `src/**` byte-for-byte, running against the
 * same WebSocket protocol it uses in a browser, because the page and the
 * socket share an origin and a port. See the plan's finding F2 for why
 * `loadFile()` cannot work here: under `file://`,
 * `window.location.hostname` is empty and the renderer's derived
 * `ws://…:<port>/hdlsim` URL comes out malformed.
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, screen, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { BACKEND_PORTS, isPortUnavailable, startOnFirstFreePort } = require('./backendPort');

// Linux: ~/.config/HDLBoard (or $XDG_CONFIG_HOME/HDLBoard); macOS:
// ~/Library/Application Support/HDLBoard. The folders the READMEs name, rather
// than ones named after the npm package. Windows keeps the folder it has always
// used, so no installed copy loses its settings. Chromium's own --user-data-dir
// switch wins everywhere: the macOS smoke test starts the app with an empty one.
const userDataSwitch = app.commandLine.getSwitchValue('user-data-dir');
if (userDataSwitch) app.setPath('userData', path.resolve(userDataSwitch));
else if (process.platform !== 'win32') app.setPath('userData', path.join(app.getPath('appData'), 'HDLBoard'));

let backend = null;
// Set once the backend listens, and kept after it stops: the page still saves on its way out.
let appOrigin = null;
let mainWindow = null;
let logStream = null;

/**
 * Where the three shipped pieces live, which differs entirely between a
 * checkout and an installed app. Dev deliberately uses `'ghdl'` from PATH
 * rather than the vendored Windows binary: the repo is developed on Linux
 * too, where `winInstaller/vendor/ghdl/bin/ghdl.exe` does not exist.
 */
function resolvePaths() {
  if (app.isPackaged) {
    const res = process.resourcesPath;
    return {
      frontend: path.join(res, 'frontend'),
      backend: path.join(res, 'backend.mjs'),
      preload: path.join(res, 'preload.js'),
      // GHDL's own tree, the program in bin\.
      ghdlDir: path.join(res, 'ghdl'),
      // The flat Icarus tree; the backend runs it with -B/-M.
      iverilogDir: path.join(res, 'iverilog'),
    };
  }
  const repo = path.join(__dirname, '..', '..');
  return {
    frontend: path.join(repo, 'dist'),
    backend: path.join(repo, 'server', 'dist', 'server.js'),
    preload: path.join(__dirname, 'preload.js'),
    // Dev: GHDL_DIR / GHDL_EXE / IVERILOG_DIR / IVERILOG_EXE / VVP_EXE or PATH,
    // resolved by the backend itself.
    ghdlDir: undefined,
    iverilogDir: undefined,
  };
}

/**
 * The simulator locations the installer wrote into the shortcut
 * (`--iverilog-dir`, `--ghdl-dir`, `--ghdl-exe` — the backend's own flags,
 * parsed by the backend's own parser). A flag wins over the default above;
 * with none, an installed app still finds its bundled trees beside itself.
 *
 * The chosen directories are also exported as IVERILOG_DIR / GHDL_DIR, so
 * anything that reads the environment agrees with what the backend runs.
 */
function applyToolArgs(paths, parseToolArgs) {
  const parsed = parseToolArgs(process.argv.slice(1), { strict: false });
  if (!parsed.ok) throw new Error(`bad command line: ${parsed.error}`);
  const { iverilogDir, ghdlDir, ghdlExe } = parsed.args;
  if (iverilogDir) paths.iverilogDir = iverilogDir;
  if (ghdlDir) paths.ghdlDir = ghdlDir;
  if (ghdlExe) {
    paths.ghdlExe = ghdlExe;
    // An explicit program beats the bundled default directory, which would otherwise win.
    if (!ghdlDir) paths.ghdlDir = undefined;
  }
  if (paths.iverilogDir) process.env.IVERILOG_DIR = paths.iverilogDir;
  if (paths.ghdlDir) process.env.GHDL_DIR = paths.ghdlDir;
  // The backend ranks GHDL_DIR above an explicit program; an inherited one must not win.
  else if (ghdlExe) delete process.env.GHDL_DIR;
}

/**
 * Mirrors the backend's console output into a file under `userData`, so a
 * student reporting "it won't start" has something to send. Electron has
 * no attached terminal, so without this the backend's own diagnostics —
 * GHDL paths, listen errors — go nowhere.
 */
function initLogging() {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const logPath = path.join(dir, 'backend.log');
  logStream = fs.createWriteStream(logPath, { flags: 'a' });

  const stamp = () => new Date().toISOString();
  for (const level of ['log', 'warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      try {
        logStream.write(`${stamp()} [${level}] ${args.join(' ')}\n`);
      } catch {
        // A broken log file must never take the app down with it.
      }
    };
  }
  console.log(`--- HDLBoard ${app.getVersion()} starting (packaged=${app.isPackaged}) ---`);
  return logPath;
}

/**
 * Project storage ("persistProjects") is opt-in and desktop-only. The
 * flag is resolved once, at startup, each layer overriding the last:
 *
 *   1. off — the source default, so a dev run (`npm start`) stores nothing;
 *   2. resources/settings.default.json — shipped only in the packaged app,
 *      which is how the installer build turns the feature on without
 *      writing anything into a user's profile at install time;
 *   3. <userData>/settings.json — the user's own choice from Settings.
 *
 * Changing it applies on the next launch: the preload's API and the IPC
 * handlers below are fixed for the life of the window.
 */
function readJson(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function userSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function resolvePersistProjects() {
  let enabled = false;
  if (app.isPackaged) {
    const shipped = readJson(path.join(process.resourcesPath, 'settings.default.json'));
    if (typeof shipped.persistProjects === 'boolean') enabled = shipped.persistProjects;
  }
  const user = readJson(userSettingsPath());
  if (typeof user.persistProjects === 'boolean') enabled = user.persistProjects;
  return enabled;
}

/*
 * The window reopens where and how large it was left. The renderer
 * remembers its divider positions in pixels, so the window's own size has
 * to come back too, or those widths get re-clamped to a different window.
 */
const DEFAULT_WINDOW = { width: 1500, height: 950 };

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

/** The stored bounds, or the defaults when they are missing or no longer on any screen. */
function loadWindowState() {
  const s = readJson(windowStatePath());
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!num(s.x) || !num(s.y) || !num(s.width) || !num(s.height)) return { ...DEFAULT_WINDOW, maximized: false };
  const bounds = { x: s.x, y: s.y, width: s.width, height: s.height };
  // A monitor that has since been unplugged would put the window off-screen.
  const area = screen.getDisplayMatching(bounds).workArea;
  const visible =
    bounds.x < area.x + area.width - 50 && bounds.x + bounds.width > area.x + 50 &&
    bounds.y >= area.y - 10 && bounds.y < area.y + area.height - 50;
  if (!visible) return { ...DEFAULT_WINDOW, maximized: s.maximized === true };
  return { ...bounds, maximized: s.maximized === true };
}

function saveWindowState(win) {
  try {
    // getNormalBounds: the un-maximized size, so un-maximizing later restores it.
    const state = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    fs.writeFileSync(windowStatePath(), JSON.stringify(state));
  } catch (err) {
    console.error(`could not save window state: ${err}`);
  }
}

/** Saved projects never go near $INSTDIR: an update or uninstall would take them with it. */
function projectsDir() {
  return path.join(app.getPath('userData'), 'projects');
}

/**
 * The one place a stored file's path is built. Names are fixed today
 * (`workspace.json`), but the check stays so a future named-project
 * feature cannot walk out of the projects folder by accident.
 */
function projectFile(name) {
  const base = projectsDir();
  const file = path.resolve(base, path.basename(name));
  if (path.dirname(file) !== path.resolve(base)) throw new Error(`invalid project file name: ${name}`);
  return file;
}

const WORKSPACE_FILE = 'workspace.json';
// Generous for source text; a cap only so a runaway renderer cannot fill the disk.
const MAX_WORKSPACE_BYTES = 16 * 1024 * 1024;

/** Only the app's own page may use these — never a frame from anywhere else. */
function fromApp(event) {
  const url = event.senderFrame ? event.senderFrame.url : '';
  if (!isAppUrl(url)) throw new Error(`IPC refused from ${url}`);
}

/**
 * Who installs new versions of this copy, when it is not the user: snapd for the
 * snap (linuxSnap/), which sets $SNAP. The renderer then leaves GitHub alone
 * (src/components/workbench/useUpdateCheck.ts), since a release found there
 * reaches the Snap Store later and is installed by snapd, not downloaded by hand.
 */
function updatesManagedByArgument() {
  return process.env.SNAP ? ['--hdlboard-updates-managed-by=snap'] : [];
}

/** Whether `url` is on the page this copy of the app serves itself, on the port its backend got (backendPort.js). */
function isAppUrl(url) {
  return appOrigin !== null && url.startsWith(appOrigin);
}

// Open Project / Save project by path: only project and source files, only by a full
// path, and only text of a sensible size.
const LOCAL_FILE_EXTENSIONS = ['.json', '.vhd', '.vhdl', '.v', '.vh', '.hex'];

function localFilePath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error(`not a full path: ${filePath}`);
  const resolved = path.resolve(filePath);
  if (!LOCAL_FILE_EXTENSIONS.includes(path.extname(resolved).toLowerCase())) {
    throw new Error(`only ${LOCAL_FILE_EXTENSIONS.join(' ')} files can be opened or saved: ${resolved}`);
  }
  return resolved;
}

function registerLocalFileIpc() {
  ipcMain.handle('hdlboard:read-local-file', (event, filePath) => {
    fromApp(event);
    const file = localFilePath(filePath);
    if (fs.statSync(file).size > MAX_WORKSPACE_BYTES) throw new Error(`too large: ${file}`);
    return fs.readFileSync(file, 'utf8');
  });

  ipcMain.handle('hdlboard:write-local-file', (event, filePath, text) => {
    fromApp(event);
    const file = localFilePath(filePath);
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_WORKSPACE_BYTES) {
      throw new Error('file rejected: not a string, or too large');
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
    return true;
  });

  // Save project's folder layout (docs/impl_project_structure.md § 6.6). Everything below
  // takes the project file's folder and a path relative to it, and refuses a path that
  // leaves that folder.

  // The file names directly in a folder; none when it does not exist.
  ipcMain.handle('hdlboard:list-folder-files', (event, base, relative) => {
    fromApp(event);
    // '' is the project file's own folder.
    const folder = relative === '' ? insideFolder(base, '.', true) : insideFolder(base, relative);
    if (!fs.existsSync(folder)) return [];
    return fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  });

  // The old copy of a moved file, or the old project file after a rename.
  ipcMain.handle('hdlboard:delete-local-file', (event, base, relative) => {
    fromApp(event);
    const file = localFilePath(insideFolder(base, relative));
    fs.unlinkSync(file);
    return true;
  });

  ipcMain.handle('hdlboard:folder-is-empty', (event, base, relative) => {
    fromApp(event);
    const folder = insideFolder(base, relative);
    return fs.existsSync(folder) && fs.statSync(folder).isDirectory() && fs.readdirSync(folder).length === 0;
  });

  // Remove folder on the project page: rmdir fails on a folder that is not empty.
  ipcMain.handle('hdlboard:remove-empty-folder', (event, base, relative) => {
    fromApp(event);
    fs.rmdirSync(insideFolder(base, relative));
    return true;
  });
}

/**
 * `relative` (with `/`) inside the absolute folder `base`; throws when it would leave it.
 * `orBase`: `base` itself is allowed too.
 */
function insideFolder(base, relative, orBase = false) {
  if (typeof base !== 'string' || !path.isAbsolute(base)) throw new Error(`not a full path: ${base}`);
  if (typeof relative !== 'string' || relative === '' || path.isAbsolute(relative)) throw new Error(`not a relative path: ${relative}`);
  const root = path.resolve(base);
  const resolved = path.resolve(root, ...relative.split('/'));
  if (orBase && resolved === root) return root;
  if (!resolved.startsWith(root + path.sep)) throw new Error(`outside the project folder: ${relative}`);
  return resolved;
}

/*
 * The Projects page (docs/project_browse_page.md § 6): the projects folder and the project
 * files in it and in the folders directly inside it. Only *.hdlboard.json files are read,
 * each at most MAX_PROJECT_FILE_BYTES, at most MAX_LISTED_PROJECTS of them.
 */
const PROJECT_FILE_SUFFIX = '.hdlboard.json';
const MAX_PROJECT_FILE_BYTES = 1024 * 1024;
const MAX_LISTED_PROJECTS = 200;

/** The folder chosen on the Projects page, else Documents\HDLBoard Projects. */
function projectsFolder() {
  const chosen = readJson(userSettingsPath()).projectsFolder;
  return typeof chosen === 'string' && path.isAbsolute(chosen) ? chosen : path.join(app.getPath('documents'), 'HDLBoard Projects');
}

/** The project files in `folder` (not in its subfolders), each read, or why it was skipped. */
function readProjectFilesIn(folder, found) {
  let names;
  try {
    names = fs.readdirSync(folder).filter((name) => name.toLowerCase().endsWith(PROJECT_FILE_SUFFIX));
  } catch (err) {
    found.skipped.push({ path: folder, reason: String(err.message ?? err) });
    return;
  }
  for (const name of names) {
    if (found.projects.length >= MAX_LISTED_PROJECTS) {
      found.truncated = true;
      return;
    }
    const file = path.join(folder, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) continue;
      if (stat.size > MAX_PROJECT_FILE_BYTES) throw new Error('larger than 1 MB');
      found.projects.push({ path: file, text: fs.readFileSync(file, 'utf8'), modifiedMs: stat.mtimeMs });
    } catch (err) {
      found.skipped.push({ path: file, reason: String(err.message ?? err) });
    }
  }
}

function listLocalProjects() {
  const folder = projectsFolder();
  fs.mkdirSync(folder, { recursive: true });
  const found = { folder, projects: [], skipped: [], truncated: false };
  readProjectFilesIn(folder, found);
  // Symlinked folders are not followed: a link could lead anywhere.
  const subfolders = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  for (const entry of subfolders) readProjectFilesIn(path.join(folder, entry.name), found);
  return found;
}

function registerProjectsFolderIpc() {
  ipcMain.handle('hdlboard:list-local-projects', (event) => {
    fromApp(event);
    return listLocalProjects();
  });

  ipcMain.handle('hdlboard:choose-projects-folder', async (event) => {
    fromApp(event);
    const picked = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: 'Choose the folder with your HDLBoard projects',
      defaultPath: projectsFolder(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const file = userSettingsPath();
    const settings = readJson(file);
    settings.projectsFolder = picked.filePaths[0];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}
`, 'utf8');
    return picked.filePaths[0];
  });

  ipcMain.handle('hdlboard:show-in-folder', (event, filePath) => {
    fromApp(event);
    const file = localFilePath(filePath);
    if (!file.toLowerCase().endsWith(PROJECT_FILE_SUFFIX)) throw new Error(`not a project file: ${file}`);
    shell.showItemInFolder(file);
    return true;
  });
}

/**
 * The GitHub sign-in (docs/GITHUB.md), kept so the student is not asked to sign in
 * at every start. Encrypted with safeStorage — on Windows that is DPAPI, so only
 * this Windows user on this computer can read it back — and never written in
 * plain text: without encryption the token is simply not kept.
 */
const GITHUB_TOKEN_FILE = 'github-token.bin';
// A GitHub token is well under 1 KB; anything larger is not one.
const MAX_GITHUB_TOKEN_LENGTH = 1024;

function githubTokenPath() {
  return path.join(app.getPath('userData'), GITHUB_TOKEN_FILE);
}

function loadGitHubToken() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(fs.readFileSync(githubTokenPath()));
  } catch {
    return null; // none stored, or stored by another Windows user: sign in again
  }
}

function saveGitHubToken(token) {
  if (typeof token !== 'string' || token === '' || token.length > MAX_GITHUB_TOKEN_LENGTH) throw new Error('not a GitHub token');
  if (!safeStorage.isEncryptionAvailable()) return false;
  fs.mkdirSync(path.dirname(githubTokenPath()), { recursive: true });
  fs.writeFileSync(githubTokenPath(), safeStorage.encryptString(token));
  return true;
}

async function forgetGitHubToken() {
  fs.rmSync(githubTokenPath(), { force: true });
  // Sign out also signs the GitHub window out of github.com, so the next student
  // on this Windows account does not find the last one still signed in there.
  await session.fromPartition(GITHUB_WINDOW_PARTITION).clearStorageData();
  return true;
}

/**
 * GitHub's sign-in pages, shown in a dialog of the app's own: a child window,
 * modal over the main one, rather than the user's web browser. It is a top-level
 * window to Chromium, not a frame, so github.com's refusal to be framed does not
 * apply. It has its own persistent session (no preload, no Node), so the student
 * signs in to github.com there once, until Sign out.
 *
 * With `callbackUrl` (the one-click web flow), GitHub's redirect back to it after
 * "Authorize" is caught with will-redirect and never loaded: the answer is the
 * redirect's code, state and error. Without it (the code sign-in), the window
 * just shows GitHub until the renderer closes it. Closing it by hand answers null,
 * which the renderer takes as Cancel.
 */
const GITHUB_WINDOW_PARTITION = 'persist:github-sign-in';
const GITHUB_PAGE_PREFIX = 'https://github.com/';
const MAX_GITHUB_WINDOW_TITLE_LENGTH = 200;
let gitHubWindow = null;

function openGitHubWindow(url, options) {
  if (typeof url !== 'string' || !url.startsWith(GITHUB_PAGE_PREFIX)) throw new Error(`not a GitHub page: ${url}`);
  const { title, callbackUrl } = options ?? {};
  if (callbackUrl !== undefined && (typeof callbackUrl !== 'string' || !isAppUrl(callbackUrl))) {
    throw new Error(`not a callback of this app: ${callbackUrl}`);
  }
  closeGitHubWindow();

  return new Promise((resolve) => {
    const win = new BrowserWindow({
      parent: mainWindow ?? undefined,
      modal: mainWindow !== null,
      width: 520,
      height: 760,
      minimizable: false,
      backgroundColor: '#ffffff',
      title: typeof title === 'string' && title !== '' ? title.slice(0, MAX_GITHUB_WINDOW_TITLE_LENGTH) : 'Sign in to GitHub',
      webPreferences: {
        partition: GITHUB_WINDOW_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    gitHubWindow = win;
    win.removeMenu();
    // Our title, not GitHub's: during the code sign-in it carries the code.
    win.on('page-title-updated', (event) => event.preventDefault());

    let answer = null;
    const catchCallback = (event, target) => {
      if (callbackUrl === undefined || target.split(/[?#]/)[0] !== callbackUrl) return;
      event.preventDefault();
      const query = new URL(target).searchParams;
      answer = { code: query.get('code'), state: query.get('state'), error: query.get('error') };
      win.close();
    };
    win.webContents.on('will-redirect', catchCallback);
    win.webContents.on('will-navigate', catchCallback);
    // GitHub's links that open a new window (help, terms) go to the user's browser.
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      openInBrowser(target);
      return { action: 'deny' };
    });

    win.on('closed', () => {
      if (gitHubWindow === win) gitHubWindow = null;
      resolve(answer);
    });
    // Rejects with ERR_ABORTED when the callback is caught; the answer is already set.
    win.loadURL(url).catch(() => {});
  });
}

function closeGitHubWindow() {
  if (gitHubWindow && !gitHubWindow.isDestroyed()) gitHubWindow.close();
  gitHubWindow = null;
  return true;
}

function registerGitHubTokenIpc() {
  ipcMain.handle('hdlboard:load-github-token', (event) => {
    fromApp(event);
    return loadGitHubToken();
  });
  ipcMain.handle('hdlboard:save-github-token', (event, token) => {
    fromApp(event);
    return saveGitHubToken(token);
  });
  ipcMain.handle('hdlboard:forget-github-token', (event) => {
    fromApp(event);
    return forgetGitHubToken();
  });
  ipcMain.handle('hdlboard:open-github-window', (event, url, options) => {
    fromApp(event);
    return openGitHubWindow(url, options);
  });
  ipcMain.handle('hdlboard:close-github-window', (event) => {
    fromApp(event);
    return closeGitHubWindow();
  });
}

/**
 * window.confirm, shown from here. Electron's own confirm box, on Windows,
 * leaves the page without keyboard focus once it closes: the editors
 * look fine but take no typing until the window is left and re-entered.
 * A box shown by the main process, modal to the window, does not do that.
 */
function registerConfirmIpc() {
  // A synchronous IPC must always get a reply, or the page stays frozen:
  // on any failure the answer is Cancel, and the failure goes to the log.
  ipcMain.on('hdlboard:confirm', (event, message) => {
    try {
      fromApp(event);
      event.returnValue = askOkCancel(BrowserWindow.fromWebContents(event.sender), String(message));
    } catch (err) {
      console.error(`confirm failed: ${err && err.stack ? err.stack : String(err)}`);
      event.returnValue = false;
    }
  });
}

const OK_BUTTON = 0;
const CANCEL_BUTTON = 1;

/** The OK/Cancel box, modal to `win`; true for OK. */
function askOkCancel(win, message) {
  const choice = dialog.showMessageBoxSync(win ?? undefined, {
    type: 'question',
    title: 'HDLBoard',
    message,
    buttons: ['OK', 'Cancel'],
    defaultId: OK_BUTTON,
    cancelId: CANCEL_BUTTON,
    noLink: true,
  });
  return choice === OK_BUTTON;
}

function registerIpc(persistProjects) {
  registerConfirmIpc();
  registerLocalFileIpc();
  registerProjectsFolderIpc();
  registerGitHubTokenIpc();

  ipcMain.handle('hdlboard:set-enabled', (event, value) => {
    fromApp(event);
    const file = userSettingsPath();
    const settings = readJson(file);
    settings.persistProjects = value === true;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    console.log(`persistProjects set to ${settings.persistProjects} (applies after restart)`);
    return settings.persistProjects;
  });

  // Off means no handlers at all, matching the preload exposing no methods.
  if (!persistProjects) return;

  ipcMain.handle('hdlboard:save-workspace', (event, json) => {
    fromApp(event);
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_WORKSPACE_BYTES) {
      throw new Error('workspace rejected: not a string, or too large');
    }
    JSON.parse(json); // refuse to store anything that would not load back
    const file = projectFile(WORKSPACE_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write-then-rename, so a crash mid-save leaves the previous copy intact.
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, json, 'utf8');
    fs.renameSync(tmp, file);
    return true;
  });

  ipcMain.handle('hdlboard:load-workspace', (event) => {
    fromApp(event);
    try {
      return fs.readFileSync(projectFile(WORKSPACE_FILE), 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return null;
      throw err;
    }
  });
}

/** Links that leave HDLBoard belong in the user's own browser. */
function openInBrowser(url) {
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
}

function showNoFreePortDialog() {
  const first = BACKEND_PORTS[0];
  const last = BACKEND_PORTS[BACKEND_PORTS.length - 1];
  const causes = [
    `${BACKEND_PORTS.length} copies of this app are already running — look for them in the ${process.platform === 'darwin' ? 'Dock' : 'taskbar'}`,
    'development servers (scripts/start.sh, or "node server/dist/server.js") are running',
    ...(process.platform === 'win32' ? ['Windows has reserved the ports (for Hyper-V or WSL)'] : []),
  ];
  dialog.showErrorBox(
    `No free port for HDLBoard (${first}–${last})`,
    `HDLBoard needs one of the ports ${first}–${last}, but none of them is free.\n\n` +
      'The usual causes are:\n' +
      causes.map((cause, i) => `  • ${cause}${i === causes.length - 1 ? '.' : ';'}\n`).join('') +
      '\nClose a copy or a server and start the app again.',
  );
}

/**
 * The renderer's own About dialog (AboutDialog.tsx), the one its header button
 * opens: the menu only asks it to show. The event name is ABOUT_EVENT in src/.../project.ts.
 */
function showAboutDialog() {
  if (mainWindow) {
    mainWindow.webContents
      .executeJavaScript("window.dispatchEvent(new CustomEvent('hdl-board:show-about'))")
      .catch(() => {});
  }
}

/**
 * macOS puts the first menu under the app's name, and that is where a Mac user
 * looks for About, Hide and Quit (⌘Q). Without it the File menu would take that
 * place, and the app would have no Quit at all.
 */
function macAppMenu() {
  return {
    label: 'HDLBoard',
    submenu: [
      { label: 'About HDLBoard', click: showAboutDialog },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  };
}

function buildMenu(logPath) {
  const mac = process.platform === 'darwin';
  const template = [
    ...(mac ? [macAppMenu()] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open Logs Folder',
          click: () => shell.showItemInFolder(logPath),
        },
        // On a Mac, About is in the app menu above.
        ...(mac ? [] : [{ label: 'About', click: showAboutDialog }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function startBackendOrDie(paths) {
  // The backend is ESM (and so is its esbuild bundle), while this main
  // process is CommonJS — hence dynamic import, and `pathToFileURL`
  // because a bare Windows path like `C:\…` is not a valid module
  // specifier.
  const mod = await import(pathToFileURL(paths.backend).href);
  applyToolArgs(paths, mod.parseToolArgs);
  console.log(`ghdl:     ${paths.ghdlDir ?? paths.ghdlExe ?? '(dev: GHDL_DIR / GHDL_EXE / PATH)'}`);
  console.log(`iverilog: ${paths.iverilogDir ?? '(dev: IVERILOG_DIR / PATH)'}`);
  // A second copy of the app finds 9010 taken and moves on to 9011, and so on.
  const handle = await startOnFirstFreePort((port) =>
    mod.startBackend({
      port,
      serveDir: paths.frontend,
      ghdlDir: paths.ghdlDir,
      ghdlExe: paths.ghdlExe,
      iverilogDir: paths.iverilogDir,
      // One window, one user, one machine: the multi-student bound that
      // matters on a shared LAN server is irrelevant here.
      maxSessions: 4,
      // Settings › Simulation › Waveforms has a slider up to 128 MiB here: on the
      // student's own machine a larger waveform costs only their own disk and memory
      // (docs/impl_wave_limit_slider.md). The hosted server sets no ceiling.
      maxWaveRequestBytes: 128 * 1024 * 1024,
    }),
  );
  console.log(`backend port: ${handle.port}`);
  return handle;
}

app.whenReady().then(async () => {
  const logPath = initLogging();
  if (process.platform === 'linux') logLinuxSandbox();
  const paths = resolvePaths();
  console.log(`frontend: ${paths.frontend}`);
  console.log(`backend:  ${paths.backend}`);

  const persistProjects = resolvePersistProjects();
  console.log(`persistProjects: ${persistProjects}`);
  registerIpc(persistProjects);

  buildMenu(logPath);

  try {
    backend = await startBackendOrDie(paths);
    appOrigin = `http://127.0.0.1:${backend.port}/`;
  } catch (err) {
    console.error(`backend failed to start: ${err && err.stack ? err.stack : String(err)}`);
    if (isPortUnavailable(err)) showNoFreePortDialog();
    else dialog.showErrorBox('HDLBoard could not start', `${String(err)}\n\nLog: ${logPath}`);
    app.quit();
    return;
  }

  const windowState = loadWindowState();
  mainWindow = new BrowserWindow({
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#1e1e1e',
    title: 'HDLBoard — Write VHDL or Verilog and watch it run',
    show: false,
    webPreferences: {
      // The renderer is a plain web app talking over a WebSocket; it has
      // no need for Node, and giving it none keeps that true.
      nodeIntegration: false,
      contextIsolation: true,
      // window.hdlboard — see preload.js. The switches tell the preload
      // whether project storage is on this launch, and which port this
      // copy's backend got.
      preload: paths.preload,
      additionalArguments: [
        `--hdlboard-backend-port=${backend.port}`,
        ...(persistProjects ? ['--hdlboard-persist'] : []),
        ...updatesManagedByArgument(),
      ],
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (windowState.maximized) mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.on('close', () => saveWindowState(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Links in the app (the About and Settings dialogs point at GitHub)
  // belong in the user's own browser. Left alone, Electron would open them
  // in a second app window — or navigate this one away from HDLBoard.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      openInBrowser(url);
    }
  });

  await mainWindow.loadURL(appOrigin);
  console.log('window loaded');

  if (process.platform !== 'win32' && app.isPackaged) {
    checkBundledSimulators(paths, logPath).catch((err) => console.error(`simulator check failed: ${err && err.stack ? err.stack : err}`));
  }
});

/**
 * The AppImage's AppRun (linuxAppImage/AppRun) adds --no-sandbox only where
 * user namespaces are unavailable, as on a default Ubuntu 24.04 desktop.
 * Logged so a bug report shows which way this launch went.
 */
function logLinuxSandbox() {
  const off = app.commandLine.hasSwitch('no-sandbox');
  const reason = process.env.HDLBOARD_SANDBOX_REASON;
  console.log(`chromium sandbox: ${off ? 'off (--no-sandbox)' : 'on'}${reason ? ` - ${reason}` : ''}`);
}

/** Runs `exe args`; resolves to null when it exits 0, else to what went wrong. */
function failureOf(exe, args) {
  return new Promise((resolve) => {
    execFile(exe, args, { timeout: 15000 }, (err, stdout, stderr) => {
      if (!err) return resolve(null);
      const detail = String(stderr || stdout).trim().split('\n').slice(0, 3).join('\n');
      resolve(`${exe} ${args.join(' ')}: ${err.code ?? err.signal ?? err.message}${detail ? `\n${detail}` : ''}`);
    });
  });
}

/**
 * Starts each bundled simulator once (`--version`) after the window is up,
 * and names the one that cannot run: a tree that lost its execute bits, a
 * library missing on this Linux distribution, or, on macOS, a simulator that
 * Gatekeeper or a broken signature stops, would otherwise only show as an
 * obscure failure on the first RUN. Never falls back to a system copy.
 * `vvp` stands in for Icarus: `iverilog -V` runs its compiler through `sh`
 * and needs the backend's own handling of an awkward install path.
 */
async function checkBundledSimulators(paths, logPath) {
  // What the backend will run: the bundled trees, unless --ghdl-exe / --iverilog-dir said otherwise.
  const ghdl = paths.ghdlDir ? path.join(paths.ghdlDir, 'bin', 'ghdl') : paths.ghdlExe;
  const vvp = paths.iverilogDir ? path.join(paths.iverilogDir, 'vvp') : undefined;
  const checks = [
    { name: 'GHDL', language: 'VHDL', exe: ghdl, args: ['--version'] },
    { name: 'Icarus Verilog', language: 'Verilog', exe: vvp, args: ['-V'] },
  ].filter((check) => check.exe);
  for (const check of checks) {
    const failure = await failureOf(check.exe, check.args);
    if (failure === null) continue;
    console.error(`${check.name} cannot start: ${failure}`);
    if (!mainWindow) return;
    await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'HDLBoard',
      message: `${check.name} could not be started, so ${check.language} designs will not simulate.`,
      detail: `${failure}\n\nLog: ${logPath}`,
      noLink: true,
    });
  }
}

// On macOS too, although Mac apps often stay open without a window: the backend
// and its simulators live with this one window, so closing it ends HDLBoard.
app.on('window-all-closed', () => app.quit());

/**
 * The backend's GHDL children are the reason this matters: the persistent
 * simulation loops forever by design (§ 5), so nothing ends it on its own
 * and a missed teardown leaves `ghdl.exe` spinning at 100 % CPU after the
 * window is gone. On Linux, Chromium's own handler turns SIGTERM, SIGINT
 * and SIGHUP (logout, a closed terminal, Ctrl+C) into a normal quit, so
 * those reach this too (linuxAppImage/smoke-test.sh checks it).
 */
app.on('before-quit', () => {
  if (backend) {
    console.log('stopping backend');
    backend.stop();
    backend = null;
  }
  if (logStream) logStream.end();
});
