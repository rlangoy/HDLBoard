// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/* ------------------------------------------------------------------ *
 * The desktop app's bridge, `window.hdlboard` (winInstaller/electron/
 * preload.js). In a browser it does not exist and nothing here does
 * anything. The storage itself lives entirely in the Electron main
 * process; the renderer only feature-detects it and hands over JSON.
 * ------------------------------------------------------------------ */

import { browserTokenStore, desktopTokenStore, type TokenStore } from '../../github/tokenStore';
import type { AuthorizationCallback } from '../../github/webFlow';
import { FOLDER_ORDER, filesInFolderOrder, isMemoryFile } from './fileKinds';
import type { VhdlFile } from './files';
import { parseStoredProject, type OpenProject } from './projectFile';
import { parseSimModels } from './simOnly/simModels';
import type { TestbenchOverrides, UnitRole } from './tbDetect/types';

/** What the Windows app found in the projects folder. */
export interface LocalProjectsListing {
  folder: string;
  projects: { path: string; text: string; modifiedMs: number }[];
  skipped: { path: string; reason: string }[];
  /** More project files than the limit: the rest were left out. */
  truncated: boolean;
}

export interface HdlBoardBridge {
  /** Whether project storage is on for this launch. */
  readonly enabled: boolean;
  /**
   * The port this copy of the Windows app's backend listens on: 9010, or the next free
   * one when another copy already has it (winInstaller/electron/backendPort.js).
   */
  readonly backendPort?: number;
  /**
   * Who installs new versions of this copy, when it is not the user: 'snap' in the
   * snap, which snapd keeps up to date (main.js updatesManagedByArgument).
   */
  readonly updatesManagedBy?: string;
  /** Takes effect after a restart. */
  setEnabled(enabled: boolean): Promise<boolean>;
  /** Present only while storage is enabled — feature-detect on these. */
  saveWorkspace?(json: string): Promise<boolean>;
  loadWorkspace?(): Promise<string | null>;
  /** Reads a project file, or a source file next to it, by its full path (Open Project, docs/PROJECTS.md). */
  readLocalFile?(path: string): Promise<string>;
  /** Writes one, by its full path (Save project into the folder a project was opened from). */
  writeLocalFile?(path: string, text: string): Promise<boolean>;
  /**
   * Save project's folder layout (docs/impl_project_structure.md § 6.6): `base` is the project
   * file's folder, `relative` a path in it with `/`. The app refuses one that leaves `base`.
   * listFolderFiles: the file names directly in the folder ('' is `base` itself), none when it is missing.
   */
  listFolderFiles?(base: string, relative: string): Promise<string[]>;
  deleteLocalFile?(base: string, relative: string): Promise<boolean>;
  folderIsEmpty?(base: string, relative: string): Promise<boolean>;
  removeEmptyFolder?(base: string, relative: string): Promise<boolean>;
  /** Where a chosen or dropped file is on disk; '' when it has no path (a file from a .zip). */
  pathForFile?(file: File): string;
  /** The projects folder (created if missing) and the project files in it, one folder level down too (Projects page). */
  listLocalProjects?(): Promise<LocalProjectsListing>;
  /** Shows the system folder picker; the folder chosen becomes the projects folder. null when cancelled. */
  chooseProjectsFolder?(): Promise<string | null>;
  /** Opens Explorer with the project file selected. */
  showInFolder?(path: string): Promise<boolean>;
  /** The GitHub sign-in, kept encrypted for this Windows user (src/github/tokenStore.ts). */
  loadGitHubToken?(): Promise<string | null>;
  saveGitHubToken?(accessToken: string): Promise<boolean>;
  forgetGitHubToken?(): Promise<boolean>;
  /**
   * Shows a GitHub page in a dialog over the app (gitHubWindow.ts). With `callbackUrl`,
   * answers GitHub's redirect there; null once the window is closed without one.
   */
  openGitHubWindow?(url: string, options?: { title?: string; callbackUrl?: string }): Promise<AuthorizationCallback | null>;
  closeGitHubWindow?(): Promise<boolean>;
  /** window.confirm, answered by the app itself (see confirmDialog). */
  confirm?(message: string): boolean;
}

declare global {
  interface Window {
    hdlboard?: HdlBoardBridge;
  }
}

export function desktopBridge(): HdlBoardBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.hdlboard;
}

/** The backend's port: the one the Windows app's backend got, else `builtInPort` (the page's build setting). */
export function backendPort(builtInPort: number): number {
  const port = desktopBridge()?.backendPort;
  return typeof port === 'number' && Number.isInteger(port) ? port : builtInPort;
}

/**
 * Asks OK/Cancel. Use this, not window.confirm: on Windows, Electron's own
 * confirm box leaves the page without keyboard focus once it closes, so the
 * editors take no typing. The Windows app shows the box from its main
 * process instead, which keeps the focus.
 */
export function confirmDialog(message: string): boolean {
  const appConfirm = desktopBridge()?.confirm;
  return appConfirm ? appConfirm(message) : window.confirm(message);
}

/** Where the GitHub sign-in is kept: encrypted by the Windows app, else for this browser tab only. */
export function gitHubTokenStore(): TokenStore {
  const bridge = desktopBridge();
  const { loadGitHubToken, saveGitHubToken, forgetGitHubToken } = bridge ?? {};
  if (!loadGitHubToken || !saveGitHubToken || !forgetGitHubToken) return browserTokenStore();
  return desktopTokenStore({ loadGitHubToken, saveGitHubToken, forgetGitHubToken });
}

/** What is stored: the project's files and which one is shown, nothing else. */
export interface Workspace {
  files: VhdlFile[];
  /** The file in the editor's focused pane (docs/cleanup_file_tabs.md D10). */
  activeFileId: string | null;
  topFileId: string | null;
  /** The top file's unit a pane's Play chose (`RUN <file> @<unit>`); kept only with `topFileId`. */
  topUnit?: string | null;
  /** Role and pair overrides (docs/impl_split_screen.md § 6.7); missing reads as none. */
  testbench?: TestbenchOverrides;
  /** The open project file (projectFile.ts); missing or null reads as none. */
  project?: OpenProject | null;
}

const WORKSPACE_VERSION = 1;

export function serializeWorkspace(ws: Workspace): string {
  return JSON.stringify({ version: WORKSPACE_VERSION, ...ws });
}

function isFile(value: unknown): value is VhdlFile {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return (
    typeof f.id === 'string' &&
    typeof f.name === 'string' &&
    typeof f.content === 'string' &&
    FOLDER_ORDER.includes(f.folder as VhdlFile['folder'])
  );
}

/**
 * Anything that does not look like a workspace we wrote comes back as
 * `undefined`, so the caller falls back to the starter project instead of
 * opening a broken one. Shown-file and top-file references to files that are not
 * there are dropped rather than trusted.
 */
export function parseWorkspace(json: string | null | undefined): Workspace | undefined {
  if (!json) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (r.version !== WORKSPACE_VERSION || !Array.isArray(r.files)) return undefined;

  const seen = new Set<string>();
  const files = r.files.filter(isFile).filter((f) => !seen.has(f.id) && seen.add(f.id));
  const ids = new Set(files.map((f) => f.id));
  const known = (id: unknown): id is string => typeof id === 'string' && ids.has(id);

  // Up to 1.3.0 the shown file was the active tab, `activeTabId`; the tabs, `openTabs`, are gone.
  const activeFileId = [r.activeFileId, r.activeTabId].find(known) ?? filesInFolderOrder(files)[0]?.id ?? null;
  const topFileId = known(r.topFileId) && !files.some((f) => f.id === r.topFileId && isMemoryFile(f)) ? r.topFileId : null;
  const topUnit = topFileId !== null && typeof r.topUnit === 'string' ? r.topUnit : null;
  return {
    files: files.map(({ id, name, folder, content }) => ({ id, name, folder, content })),
    activeFileId,
    topFileId,
    topUnit,
    testbench: parseOverrides(r.testbench, known),
    project: parseStoredProject(r.project),
  };
}

const ROLES: readonly UnitRole[] = ['tb', 'rtl'];

/** Overrides naming files that are not there are dropped, like a missing shown file is. */
function parseOverrides(raw: unknown, known: (id: unknown) => id is string): TestbenchOverrides {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const entries = (value: unknown) => (value && typeof value === 'object' ? Object.entries(value) : []);
  const roles = entries(r.roles).filter(([id, role]) => known(id) && ROLES.includes(role as UnitRole));
  const pairs = entries(r.pairs).filter(([design, tb]) => known(design) && known(tb));
  return { roles: Object.fromEntries(roles), pairs: Object.fromEntries(pairs), ...parseSimModels(r.simModels, known) };
}

/** The names of the updaters the bridge can report, as the Updates settings show them. */
const UPDATERS: Readonly<Record<string, string>> = { snap: 'the Snap Store' };

/** Who keeps this copy up to date ('the Snap Store'), or null when the user does. */
export function updatesManagedBy(): string | null {
  const updater = desktopBridge()?.updatesManagedBy;
  return (updater !== undefined && UPDATERS[updater]) || null;
}
