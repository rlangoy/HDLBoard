# Workbench

`<Workbench>` is a self-contained HDL "IDE" component: a file tree, a tabbed
syntax-highlighted editor, Start/Stop simulation controls, a simulator
console, and the DE1-SoC board from [`components/board`](../board), driven
by a real GHDL or Icarus Verilog simulation over WebSocket
([`hdlClient.ts`](#hdlclientts); the backend and wire protocol are in
[`ghdl_implementation_plan.md`](../../../docs/ghdl_implementation_plan.md)).
Its building blocks (`<FileExplorer>`, `<CodeEditor>`, `<SimulationCard>`,
`<ConsoleOutput>`, `<Header>` and the dialogs) are exported too and can be
used on their own.

## Using the component

```tsx
import { Workbench } from './components/workbench';

export default function Page() {
  return <Workbench />;
}
```

`<Workbench>` takes no props and owns all of its state (see
[`<Workbench>`](#workbench-1)). What the host has to provide:

- **A backend.** Start does nothing useful without the simulation server
  (`server/`) running. The client connects to
  `ws://<page host>:<port>/hdlsim` — the host is always the one the page was
  loaded from, never a hardcoded `localhost`, and the port defaults to `9010`,
  overridable at build time with `VITE_HDL_WS_PORT`. Without a backend,
  Start fails fast with a red console line
  (`ERROR internal, "Could not reach the simulation backend at …"`), not a hang.
- **The whole viewport.** The root `.wb` is `height: 100vh` with its own
  header / body / console grid, so mount it as the page, not inside a
  scrolling container.
- **`__APP_VERSION__`.** The About dialog shows a version string the bundler
  must define (`vite.config.ts` injects it from `package.json`; it is
  declared in `src/vite-env.d.ts`).
- **Optionally, a host bridge.** If `window.hdlboard` exists
  ([`desktop.ts`](#desktopts)), the Settings page offers project storage and
  the workspace is loaded on mount and auto-saved. In a plain browser it is
  absent and nothing is stored. Dispatching `ABOUT_EVENT` on `window` opens
  the About dialog from outside React (a native menu, for instance).

The barrel (`index.ts`) exports `Workbench`, `Header`, `AboutDialog`,
`SettingsPage`, `HelpDialog`, `FileExplorer`, `ExamplesPane`, `CodeEditor`,
`SimulationCard`, `SimToggle`, `ConsoleOutput` and their prop types, plus `REPO_URL`,
`ISSUES_URL`, `EXAMPLES`, `copyExample`, `filterExamples`, `Example`, `ExampleLanguage`,
`EXAMPLE_FILES`, `STARTER_FILES`, `DEFAULT_SHOWN_FILE`, `TOP_LEVEL_ENTITY`, `VhdlFile`,
`EditorTab`, `SimStatus`, `ConsoleLine`, `tokenizeVhdlLine`,
`Token` and `TokenType`.

---

## Contents

- [Using the component](#using-the-component)
- [Layout](#layout)
- [Components](#components)
  - [`<Workbench>`](#workbench-1)
  - [`<Header>`](#header)
  - [`<AboutDialog>` and `<HelpDialog>`](#aboutdialog-and-helpdialog)
  - [`<SettingsPage>`](#settingspage)
  - [`<FileExplorer>`](#fileexplorer)
  - [`<CodeEditor>`](#codeeditor)
  - [`<SimulationCard>`](#simulationcard)
  - [`<SimToggle>`](#simtoggle)
  - [`<ActivityBar>` and `<SidePanel>`](#activitybar-and-sidepanel)
  - [`<ConsoleOutput>`](#consoleoutput)
- [Supporting modules](#supporting-modules)
  - [`vhdlHighlight.ts`](#vhdlhighlightts)
  - [`verilogHighlight.ts` and `highlight.ts`](#veriloghighlightts-and-highlightts)
  - [`files.ts`](#filests)
  - [`fileKinds.ts`, `fileRows.ts`, `consoleLines.ts` and `paneRun.ts`](#filekindsts-filerowsts-consolelinests-and-panerunts)
  - [`Dialog.tsx` and `project.ts`](#dialogtsx-and-projectts)
  - [`helpResources.ts`](#helpresourcests)
  - [`icons.tsx`](#iconstsx)
  - [`desktop.ts`](#desktopts)
  - [`hdlClient.ts`](#hdlclientts)
- [How the simulation runs](#how-the-simulation-runs)
- [How the editor overlay works](#how-the-editor-overlay-works)
- [Error markers](#error-markers)
  - [Advice on GHDL errors](#advice-on-ghdl-errors)
- [Styling](#styling)
- [Known limitations](#known-limitations)

---

## Layout

```
Workbench                              (CSS grid: header / body / divider / console rows,
│                                       rail / panes / rail columns)
├─ Header                              (grid row 1, full width)
├─ ActivityBar side="left"             (row 2, column 1 — only while the Explorer is shut:
│                                       Show Explorer, Start/Stop)
├─ .wb-body                            (row 2, column 2, flex row)
│  ├─ SidePanel .wb-sidebar "Explorer" (draggable width, collapsible, tinted strip)
│  │  └─ .wb-sidebar__content          (scrolls as one)
│  │     ├─ SimulationCard             (card: Start/Stop + status)
│  │     └─ FileExplorer               (card: title + Examples pill, Upload/New File/Download All
│  │                                     on one row, then the vhdl/verilog/work tree)
│  ├─ .wb-resizer                      (drag handle — resizes or collapses .wb-sidebar)
│  │  CodeEditor: SplitEditor — one pane, or TB pane | .wb-split__divider |
│  │  RTL pane — each a header (PlainPaneHeader, RolePaneHeader or
│  │  EmptyPaneHeader; the rightmost ends with the suggestion chip and the
│  │  ViewSwitch) over an EditorSurface or an empty state; EmptyProject when
│  │  there are no files
│  ├─ .wb-center                       (flex: 1 — takes the remaining width)
│  │  ├─ CodeEditor
│  │  ├─ SettingsPage, ProjectsPage    (only while open: a page with a sidebar, page/; Projects folds Explorer and Board I/O)
│  │  └─ ExamplesPane                  (only while open: covers the editor, which stays mounted)
│  ├─ .wb-resizer                      (drag handle — resizes or collapses .wb-right)
│  └─ SidePanel .wb-right              (draggable width, collapsible, "Board I/O")
│     └─ Board                         (LEDs + HEX on top, SW + KEY underneath)
├─ ActivityBar side="right"            (row 2, column 3 — only while Board I/O is shut:
│                                       Show Board I/O)
├─ .wb-resizer--row                    (row 3, full width, drag handle — resizes the console)
└─ ConsoleOutput                       (row 4, full width, draggable height)
```

The two side panes behave like an IDE's side bars: each can be shut from the
hide button in its own title strip, with a shortcut (Ctrl+B for the
Explorer, Ctrl+Alt+B for Board I/O — Cmd on a Mac), or by dragging its
divider — see [Resizing](#resizing). A shut pane leaves an activity bar
on its edge in its place, with the button that opens it again; the left one
also carries the Simulation card's Start/Stop, which keeps a run in reach
while the Explorer is shut. An open pane has no activity bar beside it.

`SimulationCard` and `FileExplorer` are two independent white, rounded,
drop-shadowed cards stacked inside `.wb-sidebar`'s tinted background — not
one merged panel. Each owns its own border/radius/shadow (`.wb-simcard`,
`.wb-files`); the sidebar only owns their shared width, background tint and
outer scrolling (on `.wb-sidebar__content`, under the title strip).

All state lives in `Workbench.tsx` — the pane geometry (widths, which side
panes are shut, the console's height, the dividers and the shortcuts) in its
[`usePaneLayout`](./usePaneLayout.ts) hook — and every other component here
is a plain, props-driven function component. This mirrors the board layer's own rule
(`Design_Description.md` § 1.1): a component holds only its own UI state,
the caller owns the data.

`workbench/` has no hardware to measure geometry from — it is UI chrome,
not a board part — so it does not follow `Design_Description.md` § 1.2 (the
reference-PNG / physical-state rules) or § 4 (measured ratios). It does
follow § 1.1 (TypeScript + React + plain CSS, no exceptions) and § 1.3
(Clean Code: meaningful names, single responsibility, no magic numbers, no
dead code).

## Components

### `<Workbench>`

The composed component. Owns:

- `files: VhdlFile[]` — every file that exists (the starter project, or the
  stored workspace when a host bridge provides one, plus anything uploaded
  or created since).
- `activeFileId: string | null` — the file in the editor's focused pane (the
  Files highlight, what Ctrl+S saves, the file the split pairs from). There
  are no tabs: every file is always loaded, and the Files panel is the one
  file list (docs/cleanup_file_tabs.md).
- `topFileId: string | null` — the design file a run starts from.
- `topUnit: string | null` — the unit of the top file a pane's Play chose
  (`RUN <file> @<unit>`); null lets the backend choose, as before.
- The testbench split (`useTestbenchSplit`, docs/impl_split_screen.md): the
  shown pair, its view and focused pane, pins, role and pair overrides. Every
  pair change goes through its `showFile`; typing never changes the layout.
- `status: SimStatus` — `'stopped' | 'compiling' | 'running'`.
- `elapsedSeconds: number` — ticks up once a second while `status` is
  `'running'`; reset to `0` on the next Start.
- `logLines: ConsoleLine[]` — the console's content.
- `sw`, `key` — the same `BitVector` state a board demo would hold, passed
  straight to `<Switches>`, `<Leds>`, `<Pushbuttons>` and
  `<SevenSegmentDisplays>`.

It takes no props, so there is no API beyond mounting it. Read the source
for the handlers (`handleOpenFile`, `handlePickFile`, `handleNewFile`,
`handleUploadClick`, `handleFilesChosen`, `handleContentChange`,
`handleStart`, `handleStop`, `handleClearConsole`); each is small and named
for exactly what it does.

### `<Header>`

Chrome: logo, title, tagline, and the Settings, Help and About buttons. It
owns no state; `<Workbench>` passes `onSettings`, `onHelp` and `onAbout` (all
optional), which open the Settings page and the two dialogs below; `settingsOpen`
shows the Settings button as pressed while the page is open.

### `<AboutDialog>` and `<HelpDialog>`

Modal dialogs, both `{ open, onClose }` and both built on the shared
`<Dialog>` shell (see [`Dialog.tsx` and `project.ts`](#dialogtsx-and-projectts)).
`<Workbench>` keeps a single `dialog` state, so at most one is open.

- **About** — the project's public face: the GitHub repository address
  (`REPO_URL`), the copyright notice (`Copyright © 2026–2027 Rune Langøy`), the
  licence (free software, GPL-2.0), the version (`__APP_VERSION__`), credit
  to GHDL, the statement that it was developed at USN – University of
  South-Eastern Norway for use in its entry course on VHDL programming, and
  the **"ABSOLUTELY NO WARRANTY — use it at your own risk"** notice. Opened
  from the header's About button, or by dispatching `ABOUT_EVENT` on
  `window`, which `<Workbench>` listens for.
- **Help** — a wide dialog in two parts. First, *the board's signal names*:
  a table of the `DE1_SoC` entity's ports (`CLOCK_50`, `CLOCK_500Hz`, `SW`,
  `KEY_N`, `LEDR`, `HEXn_N`) with direction, the panel each is shown as and
  what it means, then a plain-language guide to the naming (`_N` = active low,
  the `n` in `HEXn_N`, `[3:0]` bit ranges), a small figure of the board's
  segment numbering with a worked `"1111001"` example, and a note on what to
  change before taking a design to the real board (drop `_N`, remove
  `CLOCK_500Hz`). Second, *Learn VHDL*: one cheat sheet, up to five guides and
  courses ranked best first (numbered), and two references (the DE1-SoC manual
  and GHDL). The port table and segment figure are in `HelpDialog.tsx` and
  must be kept in step with `DE1_SoC.vhdl` (`files.ts`) and
  `SevenSegment/segments.ts`; the links are data in `helpResources.ts`.

### The page frame (`page/`)

Settings and Projects share one frame: `Page` (the section in the editor's place, Esc
closes it, it takes the focus as it opens), `PageSidebar` (*Back to workspace*, then the
sections in groups ruled off from each other), `PageHeader` (badge, title, subtitle, and
what the page adds before its close button) and `PageCard` / `FoldingPageCard` (a titled
card; the folding one starts open). The styles are `page/Page.css`; their colours are the
`--wb-page-*` tokens.

### `<ProjectsPage>`

The Projects page (`projects/`, issue #44). Its sidebar has *All projects*, *On this
computer*, *On GitHub* and *New project*, then, ruled off below them, *Active project*, with an orange dot
on its icon while the project has unsaved changes. Its card's *Project details*, and the
project in the Explorer, open it too (`useProjectsPage`). The Explorer and Board I/O fold away
while it is shown and come back after if they were open (`paneFolds.ts`).

The active project's inline submenu (`ActiveProjectNav`) has *Overview*, *Files*, and
*Add file*. Overview returns to the top of the active page; Files scrolls to its existing
file section. Both keep the same page mounted, preserving edits and folded cards.
Only the selected child is highlighted. Add file goes the same way: it scrolls to *Add
existing files*, in the *Add files* card under *Project files* (`AddFilesCard`). That card
has *Create new file*, with a compact VHDL and Verilog button side by side (they wrap on a
narrow page); either one puts the inline `NewFileForm` in their place, with the language
fixed (Cancel, then the other button, changes it), a focused *File name*, a hint that names
the file it makes, and *Cancel* and *Create file*. The name is checked as New File checks it
(`newFile.ts`); a name that cannot be used says why under the field and the form stays. A
file created brings the two buttons back. *Add existing files* is a
dashed drop area with *Browse files*; dragging files over it highlights it (`useFileDrop`,
shared with the Explorer). Importing does not open project files (a `.json` is refused with
its own reason, in the refused-files dialog, with any other file that could not be added),
and the page stays open, so new files show in the list and its count. The submenu is absent when no active project
actions are supplied. The workspace always supplies them, including for its Default project.

On top of Active project, `CurrentProjectCard` shows the open project: its name, *Unsaved
changes* while the place it saves to does not hold it, *Saves to this computer: …* or
*Saves to GitHub* (`openProject.ts`: a project with a gist saves there, any other on this
computer), Save, *Open in workspace* back to the editor, and a ⋮ menu with *New project*,
*Open from a URL or path…* and *Close project*. The lists have no such card (the open
project is their first row); their header has a ⋮ menu with *New project* and *Open from a
URL or path…*.

*New project* (`NewProjectSection`) is one form: the project name, the board (its description
beneath), the first file's name, and VHDL or Verilog as native radio buttons in cards. The
board follows the open project's until another is chosen, and the file name follows the
project name until it is typed. The line beneath the file name, and every name in it, comes
from `newProjectForm.ts`, which asks the same `starterTopFileName` that creates the file.
When keeping the files now in Files would name it otherwise (a file of that name is there,
so `_2`; or the open project's board takes another name), a second sentence says so
(`keepFilesNote`), as Keep files in `RemoveFilesDialog` would name it.

The input is kept by the page while it is open (`useNewProjectFlow`): a stop in Active project
to name and save the open project first, or Cancel in the files question, keeps it, and its
Cancel still goes back to the section the new project was started from. A blank form starts
over from wherever New project is opened next. Create project goes through
`handleCreateProject`: the unsaved-changes question (`useLeaveOpenProject`), asked over the
New File dialog so its Cancel keeps that dialog's input; then, in the render current after
the answer, `RemoveFilesDialog` when Files has files; then the new top file opens in the editor.

A list section has its place's folder or GitHub account above a search and a sort
(`useProjectList`, `ListToolbar`); the sidebar is the only filter. Each row
(`projectRows.ts`, `ProjectTable`) shows the name with the description beneath it, where
the project is stored, when it was saved, *Open*, and a ⋮ menu for the rest (`rowMenu.tsx`).
The open project is one row even when it is stored in both places, each place with its own
*Saved* or *Unsaved changes*. An empty list from this computer says why: the browser waits
for permission to read the folder again (*Allow access*), no folder is chosen, or the
folder holds no projects (*Choose another folder…*).

*Active project* holds four cards, each open: *Project details* (name, board,
description), *Storage* (this computer and GitHub, each with its state and Save, and
*Save goes here* on the one Save writes to), *Project files* and *Advanced* (the format
version, the project file's name, Close project). A save of a project without a name of its
own shows its name field instead, asking for one.

Before another project replaces one with unsaved changes, `UnsavedChangesDialog` asks:
*Save* (where the project saves to; the other opens only if the save worked, and it asks
again if something was edited while it saved), *Discard changes* or *Cancel*.

### `<SettingsPage>`

Settings as a page in the editor's place (`settings/`, issue #42), like the board
settings: the Explorer folds to its icon rail while the page is open and comes back
after if it was open (`paneFolds.ts`, shared with the board settings, the Projects page
and the waveform view, so going from one of them to another keeps it folded), and Board I/O stays in view, narrowed (its board scaled down)
when the page needs the room (`PAGE_ROOM`, `setEditorRoom`), so a change to the
board layout shows there at once. A sidebar has *Back to workspace*
and one entry per section; `useSettingsPage` keeps which one is shown and puts the
focus back where it was on closing. Another page there simply takes its place. Back to
workspace and Esc close it. Every setting is saved the moment it changes, so there
is no Save and no Done; the header shows "Saved" for a moment after each change
(`useSavedNotice`).

| Section | Cards |
|---|---|
| General | Appearance (Light, Dark, System, each with a preview), Languages (the Examples pane opens with these ticked: `languagePrefs.ts`), and in the desktop app *Keep my project between sessions* (applies after restart; see [`desktop.ts`](#desktopts)) |
| Board & I/O | Board (`BoardSetting`, with *Manage boards*), Board simulator layout, Pushbuttons (*Offer bouncy pushbuttons*) |
| Editor | Testbench split view (`editorSplit.ts`) |
| Simulation | Waveforms (*Record waveforms for testbench runs*) |
| Updates | *Check for updates* at start-up, the version running and *Check now* |
| Help & feedback | "Report a bug" and "Suggest an improvement" open `ISSUES_URL/new` with a prefilled title; "Browse existing issues" opens the list |

Each section component takes its own props object, and each setting in it is a
`Setting<T>` (`{ value, onChange }`). Choosing a board shows the board-change
question over the page; *Manage boards* closes the page and opens the board settings.

### `<FileExplorer>`

```tsx
interface FileExplorerProps {
  rows: readonly FileRow[];   // every file in Files order, as fileRows.ts builds them
  onSelect: (id: string) => void;
  onUpload: () => void;
  onNewFile: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onDownload: (id: string) => void;
  onDownloadAll: () => void;
  onFilesDropped: (files: FileList) => void;
  onSetTopFile: (id: string) => void;
  topLocked?: boolean;   // a simulation is compiling/running: no new top
}
```

The project's one file list (docs/cleanup_file_tabs.md F1). Renders the
`vhdl/`, `verilog/` and `work/` folders from `rows` (`rowsByFolder`); a folder
with no files is not drawn, so `work/` only appears once a VHDL `tb_*` file has
been uploaded (the starter project has none; it has `vhdl/` and `verilog/`).
Folders are collapsible (own local `collapsed` state — purely a UI concern,
not lifted to the caller). Clicking a file calls `onSelect`; `Workbench` shows
it (with its testbench partner, by the split's rules).

Each row is a `FileRowLabel` (shared with the header's file menu): the role
icon — a quiet grey chip for a design, the violet flask for a testbench, the
plain file icon for a file with no code yet — the name, and a problem mark (a
red dot for errors, an amber ring for warnings only, the counts in its tooltip
and as screen-reader text). Every file shown in the editor, both files of a
split alike, gets the `is-shown` highlight; the top file is told apart by its
dot, never by the highlight. When what is shown changes, the first shown row
is scrolled into view. The panel never reads the analysis or the diagnostics
itself: `fileRows.ts` puts all of that in the rows. `onUpload` is wired to a hidden `<input type="file">`
in `Workbench`, not owned by this component — `FileExplorer` only asks for
the click.

**Drag-and-drop.** The whole panel (`<aside className="wb-files">`, not
just the tree) is a drop target — `onDragEnter`/`onDragOver`/`onDragLeave`/
`onDrop` all live on the root element, and a translucent
`.wb-files__drop-hint` overlay (`position: absolute; inset: 0`, needs the
root's `position: relative`) covers it while a file is dragged over.
`onDragOver` calling `e.preventDefault()` is not optional — a browser
treats a drop target as declining the drop, and never fires `onDrop` at
all, unless something in the drag sequence calls that. The highlight is a
ref-counted `dragDepth` (an integer, not a boolean): entering a child
element fires that child's `dragenter` and the parent's `dragleave` in the
same tick (before the child's own `dragenter` — the browser doesn't
guarantee an order that makes a boolean safe), so naively setting the
highlight false on any `dragleave` flickers it off and on as the pointer
crosses every row underneath it while still over the panel. `e.dataTransfer
.types.includes('Files')` gates all four handlers so dragging page text or
another element over the panel is inert.

`onFilesDropped` hands the raw `FileList` straight to the caller, which
owns file-reading (`Workbench`'s `readAndAddFiles`, shared with the `<input
type="file">` picker) — `FileExplorer` does no reading itself. This matters
beyond not repeating code: a native file picker's
`accept` (`UPLOAD_ACCEPT`: `.vhd,.vhdl,.v,.vh,.hex,.zip,.json`) only filters what the *dialog* shows, never
what a drop can deliver, so `readAndAddFiles` is where other files actually
get rejected (a red console line, `Skipped <name>: not a .vhd / .vhdl / .v /
.vh / .hex file.`), regardless of which path they arrived by. Which folder a file
lands in is `folderForUpload` in `fileKinds.ts` (see below), not this
component.

**The top file.** Every `vhdl/` and `verilog/` row (never `work/` — a
testbench isn't a candidate; `hasTopDot(folder)` decides) gets a small dot
before its name: a blue `.wb-files__top-dot.is-top` for whichever file's
`id` equals `topFileId`, a gray `.wb-files__top-dot` for every other. It's a
sibling of the file-select `<button>`, not nested inside it — an
interactive element can't nest inside another one, which is the same reason
the rename `<input>` replaces that button rather than sitting inside it.
The current top's dot is `disabled`: there's nothing a second click on it
would do; single-select is the caller owning one `topFileId`, not anything
enforced here. Clicking any other file's dot calls `onSetTopFile(id)`
directly — no need to first open/select that file. Each dot also carries a
native `title` tooltip — "Top-File" on the current one, "Set Top-File" on
every other — which a browser shows on hover regardless of `disabled`;
`aria-label` carries the fuller, file-named version of the same thing for
screen readers. While `topLocked`, every other file's dot is disabled and
faded (`.is-locked`, tooltip "Stop the simulation to change the Top-File"):
the top file of a running simulation can't change until it stops.

`Workbench` sends the top file's `name` as `RUN`'s optional inline arg
(`ghdl_implementation_plan.md` § 6.3) so the backend elaborates *that*
entity specifically, rather than guessing from board-port matches — with
two files declaring the same board ports, the dot decides which one runs.

**Rename and delete.** Each row reveals a download, an edit and a delete
button (`icons.tsx`) on hover/focus (`.wb-files__row-actions`, `max-width: 0`
until `:hover` / `:focus-within`, so the name has the whole row at rest and
ellipsizes before the buttons, never under them — kept mounted rather than
conditionally rendered or `display: none`, so Tab can still reach them
without a hover first). The edit
button, or a double-click on the file name, swaps the row's `<button>` for
an `<input>` — they can't nest, hence the row being a `<div>` wrapping
either one, not the button itself. Enter or blur commits via `onRename`;
Escape discards the draft without calling it. Delete confirms with
`window.confirm` (a plain browser dialog, so a destructive, unrecoverable
action gets a distinct kind of "are you sure" from anything else in here)
and then calls `onDelete`.

Only the *editing* state (`renamingId` / `draftName`) is local to
`FileExplorer`; the rename and delete themselves are owned by the caller
(`Workbench`'s `handleRenameFile`, `handleDeleteFile`), same as every other
file mutation. Deleting the shown file shows the next file in Files order
(the one before, if it was the last: `fileAfterDelete`); deleting the last
file leaves the empty project.

**Download.** Each row also has a download button (before rename), and the
actions column has **Download All**, which saves the whole project as one
`.zip` laid out like the tree (`vhdl/…`, `verilog/…`, `work/…`), named
`HDLBoard-project-YYYY-MM-DD.zip`. Ctrl+S / Cmd+S downloads the shown file
instead of the browser's "Save page as…". It is all client-side
(`download.ts`: a Blob plus an `<a download>` click; an Electron host shows
its native Save As dialog for the same click). The ZIP comes from `zip.ts`,
a ~140-line stored-only writer (CRC-32, UTF-8 names), not jszip, to keep
"no runtime deps beyond React". Duplicate names in one folder get ` (2)`,
` (3)` … so no file is lost on extraction. Tests: `zip.test.ts`.

**Upload a .zip.** Upload File and a drop also take a `.zip` (such as one
Download All saved). `zipUpload.ts` opens it with `readZip` (`zip.ts`:
stored entries, and deflated ones from Windows Explorer / Finder / 7-Zip via
the browser's `DecompressionStream`) and hands its files, by base name, to
the same path as single uploads: each lands in the folder its extension
picks, and one whose name already exists or starts with `tb_` is skipped and
listed in the refusal dialog. `__MACOSX/` and hidden files are ignored; an
unreadable archive is refused as a whole. Tests: `zipUpload.test.ts`.

Folder and file names are wrapped in `.wb-files__label-text`
(`overflow: hidden; text-overflow: ellipsis`), and every row/button it sits
in carries `min-width: 0` — without both, a long filename resists the flex
row's ability to shrink below its own text width, which visually fights
the sidebar's resize handle (see "Resizing" below) even though the
sidebar's own box did shrink underneath it.

### `<CodeEditor>`

```tsx
interface CodeEditorProps {
  onChange: (id: string, content: string) => void;
  onFilesDropped: (files: FileList) => void;
  diagnostics?: DiagnosticsByFile;
  onDismissDiagnostics?: (fileId: string) => void;
  split?: SplitEditorProps;   // the one or two panes, each under its header
  emptyProject?: ReactNode;   // shown instead while the project has no files
}
```

The editor column: a drop zone around `SplitEditor` (one pane, or the
testbench split), with no tab strip (docs/cleanup_file_tabs.md). Every pane has
one header row, 39 px like the side panes' title strips, so the three run on
as one line:

- **`PlainPaneHeader`** — one design file with no testbench: white, Play, a
  divider, an untinted RTL badge, then the file name, the header's main element.
- **`RolePaneHeader`** — a testbench or design pane of the split
  (docs/impl_split_screen.md § 4.4): role tint and accent, Play, the role badge
  (a menu), the name, the region navigator.
- **`EmptyPaneHeader`** — a pane with nothing to show: its role badge, whose menu closes the pane.

Every header with a file has Copy and then, after a divider, its **Search**
button (`find/SearchToggle.tsx`), which opens that pane's own Find bar
(`find/FindBar.tsx`) under the header — each pane searches only its own file,
case-insensitively, with Replace / Replace All once there are matches
(docs/impl_search.md). Ctrl+F / Ctrl+H open the bar of the pane with the text
cursor. The rightmost header ends with the suggestion chip. There is no view
switch: the role badge's menu starts with a View group (*Show only this file*,
*Show testbench / design beside*, *Use the setting*), and Alt+Shift+B toggles
the split for the pane with the cursor. The name is a `FileNameButton`
(`FileMenu.tsx`): it drops down every file, grouped by folder as in Files, the
shown file ticked, *New file…* at the bottom — the role badge's menu pattern
(`usePopover`, arrows, Home/End; Esc and Tab hand focus back to the name). A
pick shows the file as a click in Files does and puts the caret in its code.
Below 280 px a header drops its words, so only the name gives way.

Play in a header is a [`<SimToggle>`](#simtoggle) whose state comes from the
pure `paneRunFor` (`paneRun.ts`): Play where the file can run, Stop on the pane
whose unit runs, and Play greyed out — *Stop the simulation first* — on every
other pane while a run goes, so nothing in the header moves. See
["How the editor overlay works"](#how-the-editor-overlay-works) for the
textarea/`<pre>` mechanism. With no files, `emptyProject` (`EmptyProject.tsx`:
*No files yet* with Examples, New file and Upload) takes the panes' place; it is
a drop target too.

**Drag-and-drop.** Same mechanism and `onFilesDropped` contract as
`<FileExplorer>` (see its own entry above for the ref-counted `dragDepth`
reasoning) — dropped files are *imported into the project*, not inserted
as text. That second part needs active prevention: a plain `<textarea>`'s
default behavior for a dropped file is to insert its content (or, in some
browsers, its path) as text at the drop position, and `onDragOver`'s
`e.preventDefault()` is what suppresses that, same call that also makes
`onDrop` fire at all — dropping onto the textarea imports the file and
leaves the text being edited untouched. The whole `.wb-editor` root — the
headers, the code, and the empty project — is one drop target, so where
exactly the pointer lands doesn't matter.

### `<SimulationCard>`

```tsx
type SimStatus = 'stopped' | 'compiling' | 'running';

interface SimulationCardProps {
  status: SimStatus;
  elapsedSeconds: number;
  topFile: string;          // whichever design file has the blue dot right now
  onStart: () => void;
  onStop: () => void;
}
```

The card at the top of the sidebar: a circular play glyph (decoration
only) and "Simulation" heading, a status pill (dot + label) on the right, one full-width button
that is *either* Start (blue) or Stop (red) — never both — and a footer
line reading `🕒 HH:MM:SS | Top: <name>`, where `<name>` is the
`topFile` prop. The clock icon names the time; a screen reader hears
"Elapsed:" instead.

Purely presentational: the button is disabled while `compiling`, shows
Start when `stopped` or `compiling`, and Stop once `running`; the status
dot's colour and pulse follow `status` the same way. The caller decides
what `status` means and owns the elapsed-time interval — this component
only formats and renders the number it's given.

The title, status label and footer line all use the same
`.wb-simcard__label-text` truncation treatment as `FileExplorer`'s file
names, for the same reason — the "Top: <file>" line in particular can run
long enough to otherwise resist the sidebar shrinking.

### `<SimToggle>`

```tsx
interface SimToggleProps {
  running: boolean;        // Stop while true, Play otherwise
  disabled?: boolean;
  fileName: string;        // for the tooltip / aria-label
  blockedReason?: string;  // Play greyed out but focusable, with this as its tooltip
  onClick: () => void;     // start when showing Play, stop when showing Stop
  className?: string;
}
```

The outlined teal play triangle / red stop square in an editor pane's header.

### `<ActivityBar>` and `<SidePanel>`

The IDE chrome around the two side panes.

`<SidePanel id side title width collapsed onCollapse shortcut?>` is one
side pane: an `<aside>` with an uppercase title strip — the same height as
the editor's pane headers, so their bottom borders run on as one line — and a
hide button (`PanelToggleIcon`) on the pane's inner edge, beside the editor:
after the title on the left pane, before it on the right one. Collapsed,
the `<aside>` goes to width 0 but
stays mounted, so the pane keeps its state (scroll position, folded
folders, a rename in progress). Its inner column always keeps the open
width and the `<aside>` clips it, so the contents slide off towards the
window edge rather than reflowing on the way; the right pane's column is
anchored to its right edge (`justify-content: flex-end`) for the same
reason. Once shut, the column turns `visibility: hidden` — after the slide,
via a delayed `visibility` transition — which also takes its controls out of
the tab order.

`<ActivityBar side label hidden>` is a 44px rail, one per edge, in its own
grid column beside the panes' row (the console runs underneath at full
width). It stands in for a shut pane, so it shows only while that pane is
shut: `hidden` (the pane is open) takes it to width 0, which closes its
`auto`-sized grid column and gives `.wb-body` the room. It stays mounted, and
like `<SidePanel>` it clips an inner column that keeps the full rail width,
so it slides in and out with its pane. It holds:

- `<ActivityBarShow id label controls shortcut onShow icon>` — opens the
  shut pane again, with the pane's own Hide icon mirrored
  (`PanelToggleIcon` with `open`: the same side bar, the arrow pointing out).
- `<ActivityBarRun status topFile onStart onStop>` — the Simulation card's
  Start/Stop with `PlayIcon` / `StopIcon`, and a corner dot for the status
  (amber compiling, green running, the same pulse as the card's).
- `<ActivityBarSeparator>` — a short rule between groups.

Every button carries its action and shortcut as a tooltip, and the Show
buttons `aria-expanded` / `aria-controls` pointing at their pane. Keyboard
focus follows a toggle: from a pane's Hide button (`<id>-hide`) to its
rail's Show button (`<id>-show`) as the pane shuts, and back as it opens —
`togglePane` notes the target and an effect moves focus once the new button
has rendered.

### `<ConsoleOutput>`

```tsx
interface ConsoleLine {
  id: number;
  time: string;      // "HH:MM:SS", already formatted
  text: string;
  tone?: 'success' | 'error';
}

interface ConsoleOutputProps {
  lines: ConsoleLine[];
  onClear: () => void;
}
```

A scrolling, auto-scroll-to-bottom log. `tone` only changes text colour
(green/red); the line's timestamp is always dimmed. `onClear` asks the
caller to empty the log — the caller owns the array, this component never
mutates it.

A run of consecutive GHDL `report` / `assert` lines
(`file:line:col:@time:(report note): text`) is drawn as one table —
Time, Filename, Timestamp, Report Text — instead of one line each
(`ghdlReport.ts`: `parseGhdlReport`, `consoleBlocks`). Failed asserts are
rows of the same table, coloured by severity and labelled in words.

## Supporting modules

### `vhdlHighlight.ts`

```ts
function tokenizeVhdlLine(line: string): Token[]
// Token = { text: string; type: 'keyword' | 'type' | 'comment' | 'string'
//                        | 'number' | 'directive' | 'system' | 'identifier'
//                        | 'punctuation' | 'whitespace' }   // directive/system: Verilog only
function markRanges(tokens: readonly Token[], ranges: readonly CharRange[]): MarkedToken[]
```

`markRanges` splits the tokens where an underline starts and ends, so the
editor can wrap exactly those characters while each piece keeps its colour.

A single-regex, line-based tokenizer. Line-based is not a shortcut: VHDL has
no block comments and no multi-line strings, so no state needs to carry
across lines, and this stays simple on purpose. `KEYWORDS` and `TYPES` are
two `Set`s at the top of the file — add a word there, not in the regex, to
extend the highlighter.

### `verilogHighlight.ts` and `highlight.ts`

```ts
function tokenizeVerilog(lines: readonly string[]): Token[][]   // one Token[] per line
function tokenizeSource(language: Language | undefined, lines: readonly string[]): Token[][]
```

Verilog has `/* … */` comments that span lines, so `tokenizeVerilog` takes all the
lines of a file and carries a single "inside a block comment" flag from line to
line. `tokenizeSource` is what the editor calls: Verilog files (`languageOfName` in
`fileKinds.ts`) get `tokenizeVerilog`; everything else gets `tokenizeVhdlLine` per
line, exactly as before. The Verilog word lists are Icarus Verilog's own 1364-2005
keyword table, pinned by a test. Two extra token types exist for it, `directive`
and `system`.

### `files.ts`

`EXAMPLE_FILES: VhdlFile[]` — every built-in file: `DE1_SoC.vhdl`,
`blinkTest.vhdl`, `keyCouter2Led.vhdl`, `keyCounter7Seg.vhdl`, `and_gate.vhdl`,
`and_gate_tb.vhd`, `and_gate_truthtable_tb.vhd` under `vhdl/`, and their Verilog twins
`DE1_SoC.v`, `blinkTest.v`, `keyCouter2Led.v`, `keyCounter7Seg.v`, `and_gate.v`,
`and_gate_tb.v`, `and_gate_truthtable_tb.v` under `verilog/`. `and_gate_truthtable_tb`
tests the AND gate and prints its truth table (the Examples pane's AND Gate Truth Table
Testbench).
`keyCounterTwoClocks` (`.vhdl`, `.v`) is SIM-only on purpose: KEY0 counts up and KEY1 down with two clock edges
in one process, which runs in the simulator and no FPGA can build (the Examples card *Key Counter, Two Clocks
(SIM-only)*; docs/impl_sim_only_warnings.md § 3.4).
`keyCounter7Seg` counts KEY0 presses 00-99 in decimal on HEX1/HEX0 (KEY1 resets),
detecting a press as a falling edge of the key sampled on `CLOCK_50`. `STARTER_FILES` is what a first
start shows in the tree: only `DE1_SoC.vhdl` and `DE1_SoC.v`. The rest are
offered by the Examples pane (`examples.ts`, below). The files are copies of `tests/fixtures/{vhdl,verilog}/`, and
`files.fixtures.test.ts` fails if either side drifts. `blinkTest.vhdl` and
`keyCouter2Led.vhdl` are both standalone examples (their own
`blinkTest`/`keyCouter2Led` entities, not wired into `DE1_SoC.vhdl`) — mark
either top via its Files-panel dot to run it on its own. `blinkTest.vhdl`
demonstrates `CLOCK_500Hz` (§ 3.2/§ 5.7); `keyCouter2Led.vhdl` is a
`KEY_N`-driven up-counter (`KEY_N(0)` is its clock, `KEY_N(1)` an asynchronous reset: the register template synthesis builds)
displayed on `LEDR`.

`DEFAULT_SHOWN_FILE` is the file shown on first load (`DE1_SoC.vhdl`).
`TOP_LEVEL_ENTITY` (`"DE1_SoC.vhdl"`) is only the *initial* top file —
`Workbench`'s `topFileId` starts pointed at whichever starter file has this
name, then moves independently once a user clicks another design file's
dot (`<FileExplorer>`, above). `DE1_SoC.vhdl` declares the real DE1-SoC
top-level ports (`CLOCK_50`, `SW`, `KEY_N`, `LEDR`, `HEX0_N..HEX5_N` —
`ghdl_implementation_plan.md` § 3.2), not stand-ins for them —
`KEY_N`/`HEX0_N..HEX5_N` are this course's own naming convention rather
than the board's literal pin names (`KEY`/`HEX0..HEX5`), the one exception
to that otherwise-literal contract; see § 3.2's note. Every starter file
compiles and runs under GHDL (`--std=08`) or Icarus Verilog.

### `examples.ts` and `ExamplesPane`

The **Examples** pill beside the Files panel's title toggles `ExamplesPane`, which
covers the editor ("Available Examples": a search box, VHDL and Verilog checkboxes
(both ticked at first) choosing which languages' cards show, and one card per example and
language, with a VHDL/Verilog badge and a teal dot for a design, purple for a
testbench). `EXAMPLES` names each card's `EXAMPLE_FILES` ids, the opened file first;
the AND gate testbench brings `and_gate` along so it runs. `copyExample` (pure,
tested) copies them into the project under fresh `file-N` ids, but never a file
whose name the project already has (ignoring case): that one is kept as it is and
opened instead, so a student's edits are never overwritten. The opened file also
becomes the Top File, so Start runs it, unless a simulation is running (the top
file is locked until it stops, as for its dot in the Files panel). The console gets a line
per copied or kept file. Opening a file, adding one, or a jump to an error closes the
pane; so do its ✕ and Escape.

### `fileKinds.ts`, `fileRows.ts`, `consoleLines.ts` and `paneRun.ts`

Pure modules, so `Workbench` and `FileExplorer` never look at a file name
themselves, and covered by vitest (`npm test`):

- `folderForUpload(name)` — `.v`/`.vh` go to `verilog/`, `.vhd`/`.vhdl` to
  `vhdl/`, a VHDL `tb_*` to `work/`, a memory file (`.hex`, docs/impl_hex_editor.md) to `memory/`,
  anything else is refused. A Verilog
  testbench stays in `verilog/` because it is compiled with its design.
- `sourceFolderFor(top)` — which folder a run sends.
- `folderAfterRename(current, newName)` — a rename that changes the language
  moves the file to the new language's folder.
- `topAfterDelete(files, id)` — the deleted top's successor comes from the
  same folder, so a Verilog run stays a Verilog run.
- `hasTopDot(folder)`, `UPLOAD_ACCEPT`, `ACCEPTED_FILES_TEXT`.
- `FOLDER_ORDER`, `filesInFolderOrder(files)` — the order the Files panel and
  the file menu list files in.
- `fileRows(files, context)` (`fileRows.ts`) — each file as both lists draw
  it: role, shown, top, problem counts; `rowsByFolder(rows)`;
  `fileAfterDelete(files, id)` — the file shown after the shown one is deleted.
- `appendCapped(lines, line)` (`consoleLines.ts`) — the console keeps the
  newest 2000 lines.
- `paneRunFor(input)` (`paneRun.ts`) — Play, Stop, greyed-out Play or nothing,
  per pane header (see `<CodeEditor>`).

The extension rules mirror `server/src/engines/language.ts`; the two packages
share no code, so a change to one must be made in the other.

### `Dialog.tsx` and `project.ts`

`Dialog.tsx` is the modal shell all three dialogs share (`size="wide"` gives
the Help dialog its 760 px width instead of 560 px): a blue header band
(icon badge, title, subtitle, coloured from the header's `--wb-header-bg`),
a scrolling body, and a Close button. Escape or a click on the backdrop
closes it; focus starts on Close, Tab wraps inside the dialog, and focus
returns to the element that opened it. It carries `role="dialog"` /
`aria-modal` and is labelled by its title (and described by `describedBy`,
when given). Its styles live in `Dialog.css`, along with the shared callout
and link-button styles; each dialog adds its own small stylesheet.

`project.ts` holds the constants the dialogs and a host need to agree on:
`APP_NAME` (`HDLBoard`), `APP_TAGLINE` (`Write VHDL or Verilog and watch it
run`), `REPO_URL` (`https://github.com/rlangoy/HDLBoard`), `ISSUES_URL`,
`GHDL_URL`, and `ABOUT_EVENT` (`'hdl-board:show-about'` — a host that
dispatches it, such as `winInstaller/electron/main.js`, must use the same
string). Change the repository address in this one place.

### `codeCompletion/`, `componentCompletion/`, `portMapCompletion/` and `instanceCompletion/`

What the editor offers to write at the caret. `codeCompletion/` is the list itself
(`useCodeCompletion.ts`, `CompletionPopup.tsx`) and what the two languages share of a list of
connections (`valueForm.ts`, `valueOffer.ts`); `offerAt.ts` asks what there is to offer, and
`neighbourValueIn.ts` where Tab goes.

- `componentCompletion/` writes a VHDL component declaration
  ([`impl_component_completion.md`](../../../docs/impl_component_completion.md)).
- `portMapCompletion/` writes the maps of a VHDL instance with every value empty, lists what can be
  connected in a value, and gives Tab its way from one value to the next
  ([`impl_portmap_completion.md`](../../../docs/impl_portmap_completion.md)).
- `instanceCompletion/` does the same for a Verilog module instance, and tells what is wrong with a value
  that Icarus would run with ([`impl_verilog_instance_completion.md`](../../../docs/impl_verilog_instance_completion.md)).

All but the two named files of the list is pure.

### `testbenchTemplate/`

What *Create testbench* writes (docs/impl_split_screen.md § 4.6). It makes `<stem>_tb` at
once (`freeTestbenchFileName`), or `<unit>_tb` for a unit chosen in a file of several
designs (`testbenchCreation/`); New File asks for a name only when that one is taken or not
legal. `designUnitsOf` gives the units a testbench can be made for (design units, and others
with ports). `testbenchFor` tests the chosen unit (a choice the file no longer declares gives
the empty testbench naming it), else the file's first design unit, and reads its interface: `vhdlInterface.ts` (generics,
ports and the context clause before the entity) and `verilogInterface.ts` (parameters
and ports, ANSI or Verilog-1995 headers). Both read the detector's blanked source for
structure and a comment-free copy of the same length for default values, and give
`undefined` rather than a partial interface for anything the testbench could not
declare as it stands. `vhdlTestbench.ts` and `verilogTestbench.ts` write the file: a
signal per port, the generics or parameters as constants passed on, every port mapped,
and an empty stimulus block with comments on where the test goes. Otherwise, and when
the testbench is in the other language, the empty template of `newFile.ts`.

### `testbenchCreation/`

The *Create testbench* flow (docs/impl_testbench_unit_choice.md), out of `Workbench.tsx`.
`flow.ts` decides each step from the project as it reads then (ask, name in New File, write,
the design is gone); `useCreateTestbench` keeps the dialogs' state and carries the steps out.
It takes the design file and the unit its pane shows; when the file
declares two or more units to test (`unitChoice.ts` `unitQuestionFor`), `TestbenchUnitDialog`
asks which, preselecting the shown unit. It then writes the testbench through the
`testbenchTemplate/` functions, or keeps the request (`TestbenchRequest`) while New File names
it; a design file deleted meanwhile gets a console line, not a file. Reached from the empty TB
pane and from the design pane's RTL badge (*Create testbench…*), for a second testbench.

### `helpResources.ts`

The Help dialog's links, as typed data: `CHEAT_SHEET` (exactly one),
`GUIDES` (at most five, **ordered best first** — the dialog numbers them in
array order) and `REFERENCES` (the board manual and GHDL). Each entry has a
title, URL, source, kind and a one-sentence description written for this
dialog. All URLs were opened and checked when added; to change the list, edit
the arrays and keep the cheat sheet single and the guides to five. Use
`https:` links only — an Electron host opens those in the user's browser and
ignores other schemes.

### `icons.tsx`

`EditIcon`, `DeleteIcon`, `DownloadIcon`, `FilesIcon` and `GearIcon`. The one
deliberate exception to this folder's otherwise all-CSS icons (the upload
arrow, `+`, chevron, folder and file glyphs are all drawn from
`FileExplorer.css` pseudo-elements, same technique as the board parts):
these are real Material Symbols Outlined glyphs (wght 400 / GRAD 0 /
opsz 24 / FILL 0), inlined as plain SVG path data rather than approximated
in CSS shapes, because a hand-drawn trash can at this size reads worse than
the real icon. They are committed as source — not loaded from a font or
CDN at runtime, which would break the "no runtime deps beyond React" /
fully-local guarantee. `fill="currentColor"` on the `<svg>` is what lets
each icon inherit its button's colour, including the red hover state on
delete (`.wb-files__row-action--danger`), the same way every CSS-drawn icon
in this folder already does.

`PanelToggleIcon` is the side-bar chrome's one icon, a line drawing on
`GearIcon`'s 24-unit grid and stroke, in `currentColor`: a window with its
side bar ruled off, and an arrow pushing the bar shut — a pane's Hide button
— or, with `open`, the same arrow mirrored, pulling it back out: the Show
button on the rail a shut pane leaves.

`PlayIcon` and `StopIcon` (`<SimToggle>`'s teal triangle and red square) are
the exception to that: they carry their own fixed colours, since the
colour *is* the signal.

### `desktop.ts`

```ts
interface HdlBoardBridge {
  readonly enabled: boolean;                        // storage on for this launch
  setEnabled(enabled: boolean): Promise<boolean>;   // applies after restart
  saveWorkspace?(json: string): Promise<boolean>;   // present only while enabled
  loadWorkspace?(): Promise<string | null>;
  confirm?(message: string): boolean;               // window.confirm, shown by the app
}
// window.hdlboard?: HdlBoardBridge
```

Every OK/Cancel question goes through `confirmDialog(message)`, never
`window.confirm`: on Windows, Electron's own confirm box leaves the page
without keyboard focus once it closes, so the editors take no typing. With
the bridge's `confirm` the Windows app shows the box from its main process,
which keeps the focus; in a browser it is plain `window.confirm`.
`noNativeDialogs.test.ts` fails if `confirm`, `alert` or `prompt` is called
anywhere else.

The optional host bridge for project storage. `<Workbench>` feature-detects
`window.hdlboard`; when `loadWorkspace` is present it loads the stored
workspace on mount (holding auto-save back until that answers, so the
starter files never overwrite it), then saves, debounced, on every change
and on `pagehide`. What is stored is `serializeWorkspace` output — `files`,
`activeFileId`, `topFileId`, `topUnit`, the testbench overrides and a version
number; `parseWorkspace` rejects anything else, and reads the shown file of a
workspace from 1.3.0 or earlier from its `activeTabId` (its `openTabs` are
ignored). Where it is stored is up to the
host (the desktop build's implementation is in `winInstaller/electron/`).
Tests: `desktop.test.ts`.

### `hdlClient.ts`

```ts
export class HdlClient {
  constructor(url: string, handlers: HdlClientHandlers);
  run(files: VhdlFile[], topFileName: string | undefined, runTarget: string | null, recordWave: boolean, board: BoardPorts): void;
  stim(sw: BitVector, key: BitVector): void;
  reset(): void;
  stop(): void;
  close(): void;
}

export function hdlBackendUrl(port?: number): string; // ws[s]://<page host>[:<port>]/hdlsim, no port = page origin
```

The only file in this component that speaks WebSocket to the backend — full
wire protocol and backend design are in
[`ghdl_implementation_plan.md`](../../../docs/ghdl_implementation_plan.md) § 6.
`Workbench` calls this; nothing else touches `WebSocket` directly.

One `head-line`/`body` split (`text.indexOf('\n')`) is the entire parser —
there is no protocol library, matching the plan's design goal of a command
grammar simple enough to need none. Mirrors `server/src/protocol.ts`'s
grammar independently rather than importing it: this code runs in the
browser and cannot import a Node-side file.

Every `run` sends `WAVE`, then `BOARD` (the active board's port names), then `RUN`. A backend
older than the `BOARD` frame answers it with `ERROR protocol`; the client then calls
`onOldBackend` once and sends no more `BOARD` frames on that connection.

A run that stops on a runtime error is replayed on the server for its values (protocol 10,
[`impl_values_at_error.md`](../../../docs/impl_values_at_error.md)): `VALUES-PENDING` comes
before the `ERROR`, and the socket stays open until `VALUES` (handed to `onValues`),
`VALUES-NONE` or `VALUES_ANSWER_WAIT_MS`. `Workbench` puts the values in
`StoppedValuesContext`; `EditorSurface` adds `StoppedValueTip` beside the resting pointer
(`stoppedValues/valueTip.ts` finds and formats the hovered name's value). The tooltip takes
no pointer events, so the hover, the highlight and the problem card work as before.

### Boards: `useBoards`, `useBoardChange`, `BoardIoPanel`, `BoardChangeDialog`

The board's port names (docs/board_io_config_spec.md, and [`docs/BOARDS.md`](../../../docs/BOARDS.md)
for the file format). The pure work is in `src/boards/`: the board file's validator, the catalog,
the token-aware rename, the mismatch check and the `BOARD` frame. The workbench only holds state:

- `useBoards()` — the catalog: the built-in boards at once, `boards/boards.json` when it is fetched.
- The **active board** is `findBoard(catalog, project.board)`; a board that is not installed reads as
  Default, and its id is kept.
- `useBoardChange()` — Settings › Board, the Project page and the mismatch hint's Fix… all go through
  `requestBoardChange` / `requestRenameToBoard`; it plans the rename, shows `BoardChangeDialog` when
  files would change, applies all or nothing, and logs an Undo (a console line with a `link`).
- `BoardIoPanel` — the four board parts, headed with the active board's port names and labelled with
  its labels.
- `boardText.ts` — every word of the feature, for the tests; `helpSignals.ts` — Help's signal table.

Examples, the starter files and New File are written in the Default names and translated with
`translateFromDefault` when they are copied in.

## How the simulation runs

`Workbench` holds one `HdlClient` (`hdlClient.ts`), created lazily on
first Start rather than on mount — mounting the component never opens a
socket nobody asked for. Full wire protocol and backend design:
[`ghdl_implementation_plan.md`](../../../docs/ghdl_implementation_plan.md) § 6.

The socket lives for one run. When the run ends (`DONE`, or an `ERROR` of stage
`analyze`, `elaborate`, `runtime` or `internal`; a `protocol` one leaves the run
going) the client closes it, so a student who is reading the console or editing
holds no place on a shared server (`HDL_MAX_SESSIONS`, docs/HOSTING.md); the
next Start opens a fresh one, and every run sends its settings, so nothing is
lost. A run that offered a waveform (`WAVE-READY`) keeps it, because the
waveform is fetched from that session; the next run's end closes it. The server
numbers a session's waveforms from 1, so the client gives each its own number
(`waveRunNumbers.ts`) and the view never takes a new run's waveform for one it
shows; a `waveGet` for a run whose session is gone answers `onNone`.

`handleStart` (the card's Start button) shows the file with the blue dot
(Files panel highlight and pane header), then runs it; `handleRunPane` (Play in
a pane header) first makes that pane's file top, then does the same.

Before that, Start may ask a question (`useTopFileSuggestion.tsx`). If the unit on
screen looks like the Top-File and Start would run something else, `TopFileDialog`
asks *Make lab2.vhd the Top-File?* (`topFileSuggestion.ts`). The split's
`workingPane` decides what is on screen: the testbench pane while one is shown,
alone or beside its design, else the design pane. A testbench there is offered
unless Start runs it already. A design is offered when it has a port of the active
board and no other design, nor the current top's hierarchy, instantiates it. The
same offer shows earlier, as `TopFileChip` in that pane's header (the testbench
suggestion chip wins where both would sit). *Start lab1.vhd* and the chip's ×
leave the unit alone until the Top-File changes. The Waveform button is not
affected: it still runs the testbench on screen. Settings › General › *Suggest the Top-File* (`useTopFileHint.ts`,
`settings.json` key `topFileHint`) turns both off. Play never asks: it makes its
own file top.

Both go through `startRun`, which:

1. Resets `elapsedSeconds`, sets `status` to `'compiling'`, records the file
   as `runFileId` (the pane showing it shows Stop while it runs), blanks the
   board (`blankBoard()` — LEDs off, HEX blank; see
   `Design_Description.md` § 5 convention 11), and calls
   `client.run(files, topFileName)`, which sends the files of the top file's
   folder (`sourceFolderFor` in `fileKinds.ts`: `verilog/` for a Verilog top,
   `vhdl/` otherwise) as one `RUN` frame; the backend picks GHDL or Icarus
   from the top file's extension.
2. The backend's `LOG`/`ERROR` frames drive `appendLog` directly — the
   simulator's own output (or, on failure, its own error text with file:line)
   reaches the console verbatim.
3. On `READY`, `status` becomes `'running'`, the elapsed-time interval
   starts, and the client immediately sends one `STIM` of the *current*
   `SW`/`KEY` state — read from `swRef`/`keyRef`, not the `sw`/`key` state
   variables directly, because the client's handlers are captured once when
   it's constructed and would otherwise see a permanently stale closure —
   without it, switches flipped *before* Start would have no effect until
   touched again.
4. Every `STATE` frame updates `ledState`/`hexState` — the *only* place
   either is written once a session exists. `SW`/`KEY` changes
   (`handleSwChange`/`handleKeyChange`) send a fresh `STIM` on every
   change, passing the *next* value, never the `sw`/`key` state variable
   (React state isn't updated synchronously, so the stale value would
   leave the board permanently one flip behind).

`handleStop` sends `STOP` and nothing else — `status`/log/board-blanking
all happen when the backend's own `DONE` frame arrives (`onDone`), not
optimistically on click, so the backend stays the single source of truth
for whether a simulation is running. `onError` and `onClosed` blank the
board for the same reason: nothing is currently driving it.
`elapsedSeconds` is *not* reset on Stop — it holds the last run's duration
until the next Start zeroes it, the way a stopwatch would.

**Two ways a session can end on its own, not just via Stop.** `onDone`'s
`reason` distinguishes them: `'stopped'` (the user clicked it, either mode)
from `'completed'` — only reachable for a portless entity marked top
(`ghdl_implementation_plan.md` § 5.6's "batch mode"): no board ports at all
means no wrapper, no polling loop keeping the session alive, so it finishes
by itself once quiescent. A normal board design never produces
`'completed'`; its wrapper loops forever, which is correct for something
meant to keep reacting to switches until told to stop. `'completed'` gets
its own green console line ("Simulation complete.") rather than sharing
"Simulation stopped." with a user-initiated end.

Every `report`/`assert` the design's own process calls arrives as an
ordinary `LOG` line too, in both modes — real simulator output (GHDL's or
Icarus's), not summarized or filtered except by the server's flood limit
(200 lines a second, with a summary line for the rest).

## How the editor overlay works

`CodeEditor` uses the standard technique for an editable, syntax-highlighted
text box without a full editor library: a transparent `<textarea>` sits
exactly on top of a highlighted `<pre>`, both absolutely positioned with
identical font, padding and line-height.

- The `<textarea>` holds the real value, the real caret, and real selection
  — typing, cut/paste, undo, everything native.
- The `<pre>` underneath renders the same text run through
  `tokenizeVhdlLine`, coloured with CSS classes (`.wb-tok-keyword` etc. in
  `CodeEditor.css`). It is `aria-hidden` and `pointer-events: none` — purely
  visual.
- The textarea's text is `color: transparent`, so only the highlighted
  layer is ever visible; the caret stays visible via `caret-color`.
- Both layers scroll independently by default (they're two separate boxes),
  so `CodeEditor`'s `onScroll` copies the textarea's `scrollTop`/`scrollLeft`
  onto the `<pre>` (and the line-number gutter) on every scroll event. The
  `<pre>` has `overflow: hidden`, not `auto` — it is scrolled *only*
  programmatically, so it never grows its own draggable scrollbar sitting on
  top of the textarea's real one.

No third-party editor dependency, consistent with the "no runtime
dependencies beyond React" rule.

## Error markers

When a run fails to compile, the code pane shows where: the line is tinted
red (warnings amber), its line number carries a ✕ (or `!`) and a tooltip with
the compiler's message, the message is written at the end of the line, and
the file gets a problem mark in the Files panel, its pane header and the file
menu (a red dot for errors, an amber ring for warnings only). The file with the first error is opened and scrolled to
it. Console lines that name a marked place are links to it. There is no backend
or protocol change: everything is parsed in the browser from the `ERROR` and
`LOG` text the console already shows. Design:
[`editor_diagnostics_implementation_plan.md`](../../../docs/editor_diagnostics_implementation_plan.md).

| Module | Role |
|---|---|
| `diagnostics.ts` | Pure. A table of recognizers (`RECOGNIZERS`), one per message shape of GHDL and Icarus Verilog; `parseDiagnostics` turns text into `Diagnostic`s (notes and `(found: …)` continuations become `details`). |
| `diagnosticLocation.ts` | Pure. Matches a printed file name to the file that was sent at Start (`RunSnapshot`, from `filesForRun`), drops anything ambiguous, unknown, out of range or edited since; `firstRevealTarget`. |
| `diagnosticStore.ts` | Pure. `DiagnosticsByFile` with the dedup and caps (5 messages per line, 200 lines per file); returns the same object when nothing was added. Dismissing, showing again and following an edit (`withFileDismissed`, `withLineShown`, `withFileShown`, `withFileEdited`). |
| `diagnosticEdits.ts` | Pure. An edit as the lines it replaced (`lineEdit`), and where a line is after it (`lineAfterEdit`, `lineAfterEdits`). |
| `diagnosticText.ts` | Pure. All student-facing wording: tooltip, inline text, screen-reader summary. |
| `diagnosticAdvice.ts` | Pure. Advice on compile errors (below): the underline, the headline, and the muting of follow-on errors; `revealTarget`. Picks GHDL's or Icarus's rules by each file's extension. |
| `useDiagnostics.ts`, `useRevealLine.ts` | The only stateful pieces: the store plus the run snapshot and each file's edits since, and scroll-and-caret for a `RevealRequest`. |

When markers change:

| Event | Effect |
|---|---|
| Start pressed | all markers cleared; a new snapshot is taken; HDLBoard's own checks add a warning on each architecture whose entity and name an earlier one has (`duplicateArchitectures.ts`: GHDL warns only within one file, and the backend drops warnings when analysis succeeds), and on each read of an `out` port in its own design (`outputReads.ts`: VHDL-2008 allows it, so GHDL is silent, but VHDL-93 tools refuse it). GHDL's `port "SW" can't be assigned` gets advice (`portModeAdvice.ts`): `SW <= LEDR;` is told to swap its two sides |
| `ERROR` frame (`recordError`) | parse, locate, advise, add; a failed compile (`analyze`, `elaborate`) reveals the first error |
| `LOG` frame | parse, locate, add (advice only for Icarus's implicit-wire warning); never moves the view |
| click in the code text | the file's messages are dismissed: their text, tint, underline and Quick Fix go; the ✕ or `!` and its card stay |
| click on a line number or its marker | that line's messages show again |
| console link | the file's messages show again; while the file is as it ran, the linked message is added if it is not there |
| edit of a file | the edited lines lose their markers; the lines below move with the text |
| deleting a file | its markers are removed |
| console Clear, showing another file, Stop, rename | no effect |

A pasted architecture is checked before it goes in (`pastedArchitecture.ts`,
`usePastedArchitecture.ts`, `PasteArchitectureDialog.tsx`): when it is `of` an
entity no file declares, the Review pasted architecture dialog offers the file's own
entity (or the nearest name); when the project already has an architecture of
that entity with that name, it offers to replace it, in this file or another; when it has one under another name, it offers to delete that one (unticked: several architectures are fine).
This file changes in one edit, so Ctrl+Z undoes the paste. `vhdlUnits.ts` reads
the entity and architecture headers for this, the duplicate check and the
Unknown entity Quick Fix (`entityNameFix.ts`).

A new message shape is one new entry in `RECOGNIZERS` plus a test row in
`diagnostics.test.ts`; the real compiler output the tests use is in
`diagnostics.fixtures.ts`.

### Advice on GHDL errors

GHDL's *words* are often wrong for a beginner's mistake while its *column* is
reliable: a misspelled `range` gives `missing ";" at end of object declaration`,
with the caret right after the typo. So for VHDL compile errors (only `ERROR`
frames; runtime `LOG` lines get none) the editor also:

- underlines the word GHDL's column points at (Rule A);
- replaces the inline text with a headline when a rule is confident: a
  misspelled keyword near the caret (`rttange` → `range`, Rule B), "did you
  mean" for an undeclared name (Rule C), a missing word at the end of the
  previous code line (Rule D), `endif` written as one word (Rule E);
- greys out errors that cannot be independent — a later error on a line that
  already has one, and messages GHDL prints only while it has lost its place
  (Rule F) — so a 20-error cascade reads as 3;
- offers a Quick Fix when a value is assigned to another vector or bit type:
  `LEDR <= brytere;` → `to_stdlogicvector(brytere)`, `LEDR <= count;` →
  `std_logic_vector(count)` (`typeAdvice.ts`, `conversionFix.ts`). GHDL's misleading
  `no function declarations for operator "ror"` gets one too: the type of the whole
  value is worked out (`vhdlOperations.ts` parses it, `operationTypes.ts` types it), and
  `valueRewrite.ts` converts all of it (`to_stdlogicvector(test ror 1)`), the operands
  of another type (`SW and to_stdlogicvector(test)`), a calculation's vectors
  (`std_logic_vector(unsigned(SW) + 1)`), or the number of places of a shift
  (`"0001" rol to_integer(unsigned(SW))`), and type-checks the result. The same Quick
  Fix adds `use ieee.numeric_std.all;` when the conversion needs it. A calculation
  with fewer bits than its target is calculated in the target's bits
  (`std_logic_vector(resize(unsigned(SW(3 downto 0)), 10) + resize(unsigned(SW(7 downto 4)), 10))`).
  A shorter `std_logic_vector` into a longer one stops the run with `bound check
  failure`; its advice offers the round trip through an `integer`
  (`std_logic_vector(to_unsigned(to_integer(unsigned(SW(9 downto 3))), 10))`,
  `vectorFit.ts`).
  Only for an assignment whose value ends on its line, and not when the new value
  still has another number of bits than the target (the message then says so).
  Between vectors of other lengths that goes in two steps: `ABC <= SW;` gets
  `to_bitvector(SW)` whatever the widths, and when the run then stops,
  `vectorFit.ts` offers the low bits (`to_bitvector(SW(2 downto 0))`) or
  the value made as long as the target
  (`std_logic_vector(resize(unsigned(to_stdlogicvector(F)), 10))`). In a process, or
  for one of several values, both are done at once, as the next run may not get there.
  GHDL's warning `value constraints don't match target ones` gets the same advice.
  So does an argument with other bits than its parameter or port (`l3 <= f(l10);`,
  `argumentAdvice.ts`; `callArguments.ts` finds it, `formalLookup.ts` its parameter).
  One of another type (`l3 <= f(u3);`) gets the conversion: `argumentTypeAdvice.ts`, with
  `argumentErrors.ts` for GHDL's other lines about the same argument. `valueConversion.ts`
  chooses the conversion, for an assigned value too.
  `assignmentValue.ts` finds the value meant in `when … else` and `with … select`;
- names both types when the two sides of an operator differ, wherever it is (a
  condition, an index, a port map): `if antall = "111" then` gets *"`antall` is an
  `integer` but `"111"` is a bit string — `=` needs two values of the same type, so
  write `"111"` as an `integer`: `antall = 7`."* and a Quick Fix (`convertOperand`)
  that writes the right side as the left one's type, else the left as the right
  one's, only when that keeps its value (`operandAdvice.ts`). GHDL's `operator "="
  is overloaded` (with numeric_std) is read the same way, and its `possible
  interpretations are:` line is made quiet;
- explains a vector in a value of logical operators where a single bit is needed:
  `LEDR(0) <= NOT ( SW and SW(1) and SW(0) );` gets *"`SW` is a vector, so `NOT ( SW
  and SW(1) and SW(0) )` is one too, but `LEDR(0)` is a single bit — pick one bit of
  `SW`, for example `NOT ( SW(2) and SW(1) and SW(0) )`."*, with the vector underlined
  (`logicWidthAdvice.ts`). Also a single bit for a vector, `if SW = '1' then` and a
  logical vector as a condition; no Quick Fix;
- converts a calculation with vectors of bits with numeric_std, in code Quartus Prime
  Lite compiles (it has no numeric_std_unsigned): `SUM <= ('0' & A) + ('0' & B);` gets
  *"`A` and `B` are of type `std_ulogic_vector`, which has no `+` — calculate with
  `unsigned` from `numeric_std`: `std_ulogic_vector(('0' & unsigned(A)) + ('0' &
  unsigned(B)))`."*, the result cast to the target's own type, with a Quick Fix that
  writes it and adds `use ieee.numeric_std.all;` when the result has the target's bits
  (`vectorCalculationAdvice.ts`, docs/editor_diagnostics_range_and_type_advice.md
  § 1.14, § 1.15);
- marks a check that fails inside the IEEE library on the design's line:
  `SW(6 downto 0) and SW(9 downto 5)` stops the run in GHDL's own
  `std_logic_1164-body.vhdl`, and only the next line, `instance: /de1_soc/P0`, names
  the design. The parser pairs the two, `libraryCheck.ts` follows the path through
  the concurrent statements (`vhdlConcurrent.ts`) to the statement, and
  `operandLengthAdvice.ts` names both widths;
- tints the line Rules D and E name (a blue hint, no glyph), and reveals it
  when it is within 10 lines of GHDL's.

GHDL's own sentence is never replaced: the tooltip shows the headline, then
`GHDL: …`, and the console is unchanged. Design, measurements and the expected
result for every measured mistake:
[`editor_diagnostics_improvement_plan.md`](../../../docs/editor_diagnostics_improvement_plan.md).

| Module | Role |
|---|---|
| `vhdlWords.ts` | The VHDL-2008 reserved words, PSL-only words, library names and joined keywords (`endif`). |
| `editDistance.ts` | `osaDistance`: Levenshtein plus a swap of two neighbouring letters, with an early exit. |
| `ghdlColumn.ts` | `ghdlColumnToIndex`: GHDL counts a tab to the next multiple of 8 and UTF-8 bytes, not characters. |
| `declaredNames.ts` | The names a file declares, by pattern: Rule B leaves them alone, Rule C suggests them. |
| `diagnostics.corpus.ts` | Generated by `tools/ghdl-typo-corpus.mjs`: 39 measured mistakes and GHDL's complete output. |

To re-measure after a GHDL upgrade, capture with each GHDL and regenerate; the
golden test (`diagnosticAdvice.golden.test.ts`) then says what changed:

```bash
node tools/ghdl-typo-corpus.mjs capture --ghdl /path/to/ghdl > ghdl.json
node tools/ghdl-typo-corpus.mjs generate ghdl.json
```

### Advice on Icarus errors

Icarus prints no column and often reports a mistake one code line late (a
misspelled `begin` on line 31 is reported on 32). So the same rules work on
whole lines for `.v`/`.vh` files: the reported line, then the previous line of
code. The editor:

- names a misspelled keyword on either line (`alwyas` → `always`, `begn` on the
  line before → `begin`, Rule B), which Icarus calls an "Invalid module
  instantiation";
- suggests a declared name for one Icarus could not bind (`conter` → `counter`,
  Rule C);
- points at a missing `;` at the end of the previous code line (Rule D), and at
  `endif` or `elseif` (Rule E);
- warns about a misspelled name on the left of `assign`, which Verilog quietly
  turns into a new, unconnected wire (`LEDRR` → `LEDR`, Rule G — a warning on a
  successful compile, so it arrives as a `LOG` line);
- rewrites Icarus's own advice where it misleads a beginner: `assign` to a `reg`
  ("allowed when SystemVerilog is enabled"), a `wire` assigned in `always` (Rule H);
- greys out the cascade after a syntax error (Rule F), but not an "Invalid module
  item." that the line above explains, since a second, independent missing `;`
  is reported that way.

The tooltip shows the headline, then `Icarus: …`. Measurements, and what was
built: [`editor_diagnostics_verilog_research.md`](../../../docs/editor_diagnostics_verilog_research.md).

| Module | Role |
|---|---|
| `icarusAdvice.ts` | Pure. Rules B–H at line level; `adviseIcarusDiagnostics` (ERROR frames) and `adviseIcarusLog` (only Rule G). |
| `verilogWords.ts` | The reserved words (the highlighter's, which are Icarus's own table), config-only words never suggested, SystemVerilog words never corrected, joined keywords. |
| `verilogDeclaredNames.ts` | The names a Verilog file declares, by pattern (ports, nets, parameters, modules, instances, labels, macros). |
| `nearestWord.ts` | The "did you mean" search both advisors share: same first letter, one or two edits, no tie. |
| `diagnostics.verilog.corpus.ts` | Generated by `tools/iverilog-typo-corpus.mjs`: 34 measured mistakes and Icarus's complete output. |

Re-measuring works as for GHDL, and the Verilog golden test
(`diagnosticAdvice.verilog.golden.test.ts`) says what changed:

```bash
node tools/iverilog-typo-corpus.mjs capture --iverilog /path/to/iverilog [--bundled <tree>] > icarus.json
node tools/iverilog-typo-corpus.mjs generate icarus.json
```

## Styling

Plain CSS per component, imported by each component's own `.tsx` — no
CSS-in-JS, no Tailwind, nothing for the host to import separately.
`Workbench.css` defines one set of tokens, scoped to the `.wb` root class,
for the chrome that has no hardware reference to measure (colours, the
header/console/sidebar heights, spacing). This is a parallel structure to
`board/tokens.css`'s `.pb-ui` scope, not a reuse of it — the two token sets
serve different things (measured hardware geometry vs. ordinary UI values)
and are kept separate on purpose.

### Resizing

Every pane boundary is a divider: a 5px light gray `.wb-resizer` bar with
darker edges. The grab area reaches 4px past each side of the bar (its
`::before`), the cursor shows ↔ (`ew-resize`) on the vertical ones and ↕
(`ns-resize`) on the horizontal one, and the bar turns accent blue on hover
and for the whole of a drag (`.is-dragging`). During a drag, `.wb-is-resizing-x`
/ `-y` on `<body>` holds that cursor and blocks text selection everywhere,
and pointer capture keeps the drag on the handle, so the panes follow the
pointer continuously wherever it goes.

**The console** is resized from the horizontal divider on its top edge
(`onConsoleDividerPointerDown`). Its height goes into `--wb-console-h`
inline on `.wb`, clamped by `applyConsoleHeight` between `CONSOLE_MIN_H` and
whatever leaves the panes above `BODY_MIN_H`; a `ResizeObserver` on `.wb`
re-applies the clamp when the window height changes.

**Collapsing.** Dragging a side pane's divider until the pane would be
under half its own minimum width snaps the pane shut (`collapsesAt` in
`paneLayout.ts`), and dragging back past the same point opens it again —
within the one drag. A shut pane's divider stays in place (it keeps
`CHROME_W` honest) but drops its own bar until hovered
(`.is-beside-collapsed`), and a drag that starts on it starts from width 0,
so it pulls the pane back out. A pane snapped shut keeps the width it had
*before* the drag to reopen at, not the sliver it was dragged down to.
A collapsed pane takes no room in `fitSidePanes`, so the open one may grow
into the space it leaves.

A pane's activity bar comes and goes with it, which moves that pane's outer
edge — and changes `.wb-body`'s width — by `RAIL_W`. Two places allow for
it. A drag measures the pane from the edge as it stood when the drag began
and adds or takes `RAIL_W` once the pane has opened or shut on the way,
rather than re-measuring the edge, because the next pointer move can arrive
before React has rendered the rail's change; that keeps the divider under
the pointer, and gives the snap a `RAIL_W`-wide band of hysteresis. And
`togglePane` lays the panes out at once for the room `.wb-body` will have
after the slide, with the `ResizeObserver` ignoring the in-between widths
while `.is-sliding` is on, and fits them to the measured room at the end.

Opening or shutting from a button or a shortcut (`togglePane`) slides the
pane and its rail over `--wb-pane-slide`: `.is-sliding` goes on `.wb` for
the one slide only, so neither width animates during a drag or a window
resize, where it has to keep up with the pointer or the window.

Both side panels are draggable, each via its own `.wb-resizer` handle:
`.wb-sidebar` from the one between it and the editor
(`onSidebarDividerPointerDown`), `.wb-right` from the one on its own
left edge (`onBoardDividerPointerDown`). Neither width is applied
directly from the drag delta: every move of either handle, and every resize
of `.wb-body` itself (`ResizeObserver`), goes through `applyLayout` — a thin
wrapper over `fitSidePanes` in [`paneLayout.ts`](./paneLayout.ts), which is
pure and unit-tested — which

- clamps each panel's requested width between its own minimum and a
  *computed* ceiling — whatever the other two panes don't need,
  `room - otherPaneMin - EDITOR_MIN_W`, where `room` is the measured width
  less the two handles (`CHROME_W`) — then
- if both requested widths together don't leave the editor `EDITOR_MIN_W`,
  shrinks one or both panels via its `shrinkFirst` argument: during an
  active drag, whichever panel *isn't* the one being dragged gives way
  first (so the panel you're actively resizing tracks the pointer
  exactly), falling back to the dragged one too if that's still not
  enough; on a plain window resize (no active drag — the `ResizeObserver`
  callback passes no `shrinkFirst`, so it defaults to `'proportional'`),
  both panels give way together, split in proportion to how much each has
  left above its own minimum. Giving one panel strict priority on a window
  resize (rather than splitting proportionally) leaves the *other* one
  looking frozen — it won't shrink at all until the prioritized one has
  already been squeezed to its floor, which can be a wide range of window
  widths if that panel had been dragged wider than its default.

Each panel remembers the user's actual last-requested width in a ref
(`desiredWidth`) separately from its rendered,
possibly-clamped state — so dragging the sidebar wide, which shrinks the
board out of the way, doesn't forget the board's preferred width: drag the
sidebar back and the board grows back to it.

Those three requested sizes — both desired widths and the console height —
and whether each side pane is shut are also written to `localStorage` at the
end of every drag and every open or close
([`paneLayout.ts`](./paneLayout.ts)) and read back as the starting values on
mount, so the app reopens with its dividers where they were left. The
desktop app always serves the page from the same origin, so this survives a
restart there; it also restores its window's size, position and maximized
state (`window-state.json` in `userData`, `winInstaller/electron/main.js`),
without which the restored pixel widths would be re-clamped to a different
window.

This is what keeps either panel from ever being pushed outside the viewport
by the other — they shrink instead, in JS, rather than relying on flexbox
to shrink a `flex: none` panel (which it won't).

Three things here are load-bearing:

**No fixed maximum for either side panel.** The ceilings are computed, not
constants. A fixed cap silently breaks the divider: widen the window and the
capped panel stays put while the editor swallows all the new space, so the
divider can no longer be dragged back to the screen position it held before
— there is no width that puts it there. The panel also starts pinned against
its own cap if the default equals it, which makes dragging outwards look
dead. Bound a panel by what the *other* panes need, never by a number.

**`min-width: 0` on `.wb-body`.** It is a grid item, so it defaults to
`min-width: auto` — its min-content width — and since every pane inside is
`flex: none`, that min-content is the panes' full combined width. Without
the override the row will not shrink below that sum, so the width
`applyLayout` measures is a frozen number rather than the space actually
available, it concludes everything fits, and *no reconciliation happens at
all* on a window resize. `.wb`'s `overflow-x: hidden` then quietly clips the
board panel off the right edge, which looks enough like a moving divider to
hide the fault.

**The side panels are `border-box`.** `applyLayout` budgets in rendered
pixels, so the width it sets has to be the width on screen. With content-box
their padding (14px and 16px a side) would sit outside that number and,
with the two 5px handles, 70px of the row would go unbudgeted — enough to
squeeze the editor to 130px against a declared `EDITOR_MIN_W` of 200. The
`*_DEFAULT_W` constants include the padding for this reason; changing a
panel's padding means changing them to match.

### Fitting the board to its pane

The board pane never scrolls and the board inside it never reflows. The
parts keep one fixed 2×2 arrangement at one fixed internal size
(`size={24}`), and `.wb-board-fit__inner` is scaled with a CSS `transform`
to whatever the pane currently gives it, so the parts' positions relative
to each other are identical at every pane width — only the scale changes.

The scale is `min(paneW / naturalW, paneH / naturalH)`, recomputed by a
`ResizeObserver` on both the pane and the board (Workbench.tsx's board-fit
effect). Measuring can't feed back into the scale: `offsetWidth` /
`offsetHeight` and `ResizeObserver`'s `contentRect` all report the
*untransformed* layout box, which the `transform` never changes.

`transform` rather than shrinking `--pb-unit`, because a good deal of the
part chrome is hardcoded 1–2px borders and shadows
(`Switches/ToggleSwitch.css`, `Leds/Led.css`, `board/panel.css`). Those do
not scale with the unit, so a smaller unit would leave chunky borders on
shrunken parts; a transform scales every one of them uniformly.

`Board`'s own single-column fallback below a **900px viewport width**
(`components/board/Board.css`) is therefore overridden in here
(`.wb-board-fit .pb-board` in `Workbench.css`) — the scale handles a narrow
pane instead. Standalone `Board` users keep the stacking fallback.

## Known limitations

- **A backend is required.** Simulation runs server-side (`server/`), not in
  the browser — see [Using the component](#using-the-component) and
  "Install and run" in [`BUILDING.md`](../../../docs/BUILDING.md).
- **No persistence without a host bridge.** In a plain browser, files, the
  shown file and console output live in React state and are lost on reload; only a host
  that provides `window.hdlboard` ([`desktop.ts`](#desktopts)) keeps the
  workspace. The backend's per-session temp directory is deleted when the
  socket closes (`ghdl_implementation_plan.md` § 7.2).
- **No configuration from the host.** `<Workbench>` takes no props: the
  starter project, the backend path (`/hdlsim`) and the layout defaults are
  constants in its source, the port is a build-time variable, and it
  assumes it fills the viewport.
- **A clock-rate limit for board designs, not a bug.** A hardware-accurate
  50 MHz clock divider on a real `SW`/`LEDR`-style design needs millions of
  simulated cycles per visible change — impractical to run interactively
  regardless of tuning. See `ghdl_implementation_plan.md` § 5.5. This does
  *not* apply to a portless testbench (batch mode, § 5.6) — those run at
  native simulator speed, no board-clock wrapper in the way. A board design
  can sidestep it too: declare the optional `CLOCK_500Hz` port (§ 5.7/§ 3.2)
  and the testbench wires it to an already-divided, hardwired 500 Hz clock —
  genuinely sequential logic (a counter, a debouncer, a blinking LED)
  without hand-writing and then interactively simulating a 50 MHz divider.
  Not a real DE1-SoC pin, so a design using it needs its own divider
  swapped back in before it will synthesize on real hardware. Paced to
  real time (§ 5.9), so a design's `CLOCK_500Hz`-based timing predicts what
  it would look like on the board.
