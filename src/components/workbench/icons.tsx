// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import type { SVGProps } from 'react';

/*
 * Material Symbols Outlined — "edit", "delete", "download", "upload", "folder_zip",
 * "menu_book", "search", "close", "folder_open" and "info", wght 400 / GRAD 0 /
 * opsz 24 / FILL 0 (Google's default web variant), inlined as plain SVG
 * rather than pulled in as an icon font: this project runs fully local,
 * with no runtime dependency beyond React (see README "Prerequisites").
 * `fill="currentColor"` so each icon takes the color of the button/text
 * it sits in, same as every CSS-drawn icon elsewhere in this file.
 */

export function EditIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M200-200h57l391-391-57-57-391 391v57Zm-80 80v-170l528-527q12-11 26.5-17t30.5-6q16 0 31 6t26 18l55 56q12 11 17.5 26t5.5 30q0 16-5.5 30.5T817-647L290-120H120Zm640-584-56-56 56 56Zm-141 85-28-29 57 57-29-28Z" />
    </svg>
  );
}

export function DeleteIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M280-120q-33 0-56.5-23.5T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.5 56.5T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z" />
    </svg>
  );
}

/** A memory chip with its legs to the sides: the SPI memory. */
export function MemoryChipIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="7" y="4" width="10" height="16" rx="1.5" />
      <path d="M7 8H3M7 12H3M7 16H3M21 8h-4M21 12h-4M21 16h-4" />
    </svg>
  );
}

export function DownloadIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M480-320 280-520l56-58 104 104v-326h80v326l104-104 56 58-200 200ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z" />
    </svg>
  );
}

export function FilesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M320-240h320v-80H320v80Zm0-160h320v-80H320v80ZM240-80q-33 0-56.5-23.5T160-160v-640q0-33 23.5-56.5T240-880h320l240 240v480q0 33-23.5 56.5T720-80H240Zm280-520v-200H240v640h480v-440H520ZM240-800v200-200 640-640Z" />
    </svg>
  );
}

/** Material Symbols "upload": the Files panel's Upload File button. */
export function UploadIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M440-320v-326L336-542l-56-58 200-200 200 200-56 58-104-104v326h-80ZM240-160q-33 0-56.5-23.5T160-240v-120h80v120h480v-120h80v120q0 33-23.5 56.5T720-160H240Z" />
    </svg>
  );
}

/** Material Symbols "folder_zip": Download All, which saves the project as one .zip. */
export function FolderZipIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M640-480v-80h80v80h-80Zm0 80h-80v-80h80v80Zm0 80v-80h80v80h-80ZM447-640l-80-80H160v480h400v-80h80v80h160v-400H640v80h-80v-80H447ZM160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640v400q0 33-23.5 56.5T800-160H160Zm0-80v-480 480Z" />
    </svg>
  );
}

/** Material Symbols "menu_book": an open book — the Examples button and pane. */
export function BookIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M260-320q47 0 91.5 10.5T440-278v-394q-41-24-87-36t-93-12q-36 0-71.5 7T120-692v396q35-12 69.5-18t70.5-6Zm260 42q44-21 88.5-31.5T700-320q36 0 70.5 6t69.5 18v-396q-33-14-68.5-21t-71.5-7q-47 0-93 12t-87 36v394Zm-40 118q-48-38-104-59t-116-21q-42 0-82.5 11T100-198q-21 11-40.5-1T40-234v-482q0-11 5.5-21T62-752q46-24 96-36t102-12q58 0 113.5 15T480-740q51-30 106.5-45T700-800q52 0 102 12t96 36q11 5 16.5 15t5.5 21v482q0 23-19.5 35t-40.5 1q-37-20-77.5-31T700-240q-60 0-116 21t-104 59ZM280-494Z" />
    </svg>
  );
}

export function SearchIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z" />
    </svg>
  );
}

export function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z" />
    </svg>
  );
}

export function FolderOpenIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640H447l-80-80H160v480l96-320h684L837-217q-8 26-29.5 41.5T760-160H160Zm84-80h516l72-240H316l-72 240Zm0 0 72-240-72 240Zm-84-400v-80 80Z" />
    </svg>
  );
}

export function InfoIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M440-280h80v-240h-80v240Zm40-320q17 0 28.5-11.5T520-640q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640q0 17 11.5 28.5T480-600Zm0 520q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z" />
    </svg>
  );
}

/** A page with a folded corner — each source file's row in the Files panel. */
export function FileIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
      // A style, not the stroke attribute: SVG presentation attributes do not resolve var().
      style={{ stroke: 'var(--wb-icon-muted)', ...props.style }}
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

/** A gear, shared by the header's Settings button and the Settings dialog's badge. */
export function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l1.9-1.5-2-3.4-2.3.9a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5a7.6 7.6 0 0 0-2.6 1.5l-2.3-.9-2 3.4 1.9 1.5a7.6 7.6 0 0 0 0 3l-1.9 1.5 2 3.4 2.3-.9a7.6 7.6 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.6 7.6 0 0 0 2.6-1.5l2.3.9 2-3.4z" />
    </svg>
  );
}

/*
 * The side-bar chrome (ActivityBar, SidePanel): line icons drawn on the same
 * 24-unit grid and stroke as GearIcon, in `currentColor` so the rail's
 * muted/active/hover colours carry through.
 */
const lineIconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

// The arrow inside PanelToggleIcon, for a side bar on each edge: pointing
// towards that edge pushes the bar shut, and the same arrow mirrored pulls it
// back open.
const PANEL_ARROW = {
  left: { close: '15.5 9.5 13 12 15.5 14.5', open: '13 9.5 15.5 12 13 14.5' },
  right: { close: '8.5 9.5 11 12 8.5 14.5', open: '11 9.5 8.5 12 11 14.5' },
} as const;

/**
 * A window with its side bar ruled off on `side`, and an arrow: pushing the
 * bar shut (the pane's Hide button), or — `open` — the same arrow mirrored,
 * pulling it back out (the Show button on the rail left by a shut pane).
 */
export function PanelToggleIcon({
  side,
  open = false,
  ...props
}: SVGProps<SVGSVGElement> & { side: 'left' | 'right'; open?: boolean }) {
  return (
    <svg {...lineIconProps} {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d={side === 'left' ? 'M9 4v16' : 'M15 4v16'} />
      <polyline points={PANEL_ARROW[side][open ? 'open' : 'close']} />
    </svg>
  );
}

/** An outlined teal triangle — starts a simulation (SimToggle). */
export function PlayIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" {...props}>
      <path d="M5.5 3.5L12.5 8L5.5 12.5V3.5Z" style={{ stroke: 'var(--wb-icon-run)' }} strokeWidth="1.5" strokeLinejoin="round" fill="none" />
    </svg>
  );
}

/** An outlined red rounded square — stops the running simulation (SimToggle). */
export function StopIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" {...props}>
      <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.25" style={{ stroke: 'var(--wb-icon-stop)' }} strokeWidth="1.5" fill="none" />
    </svg>
  );
}

/*
 * The testbench split view's role icons (docs/impl_split_screen.md § 4.13): 16×16,
 * stroke 1.5, round caps, in `currentColor` so a badge's ink colours them.
 */
const roleIconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** A chip with pins — design (RTL) code. */
export function ChipIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} {...props}>
      <rect x="4" y="4" width="8" height="8" rx="1" />
      <path d="M6.5 1.75v2.25M9.5 1.75v2.25M6.5 12v2.25M9.5 12v2.25M1.75 6.5h2.25M1.75 9.5h2.25M12 6.5h2.25M12 9.5h2.25" />
    </svg>
  );
}

/** A chip with a wave across it — a design that only works in simulation (docs/impl_sim_only_warnings.md § 2.1). */
export function SimOnlyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} {...props}>
      <rect x="4" y="4" width="8" height="8" rx="1" />
      <path d="M6.5 1.75v2.25M9.5 1.75v2.25M6.5 12v2.25M9.5 12v2.25M1.75 6.5h2.25M1.75 9.5h2.25M12 6.5h2.25M12 9.5h2.25" />
      <path d="M5.4 8.6c.7-1.6 1.4-1.6 2.1 0s1.4 1.6 2.1 0" />
    </svg>
  );
}

/** A lab flask — testbench (simulation-only) code. */
export function FlaskIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} {...props}>
      <path d="M6 1.75h4M6.75 1.75v4.5L2.6 12.9a.9.9 0 0 0 .77 1.35h9.26a.9.9 0 0 0 .77-1.35L9.25 6.25v-4.5" />
      <path d="M4.4 10h7.2" />
    </svg>
  );
}

/** Two panes side by side — the view switch's Both. */
export function SplitViewIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} {...props}>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
      <path d="M8 2.75v10.5" />
    </svg>
  );
}

/** A small downward chevron — the pane header's file name opens a menu. */
export function ChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} strokeWidth={1.6} {...props}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

/** A small upward chevron — the Find bar's previous match. */
export function ChevronUpIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...roleIconProps} strokeWidth={1.6} {...props}>
      <path d="M4 10l4-4 4 4" />
    </svg>
  );
}

/** Two overlapping pages (Material Symbols "content_copy") — a pane header's Copy the code. */
export function CopyIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M361.54-280q-25.94 0-43.74-17.8T300-341.54v-430.77q0-25.94 17.8-43.74t43.74-17.8h310.77q25.94 0 43.74 17.8t17.8 43.74v430.77q0 25.94-17.8 43.74T672.31-280H361.54Zm0-36.92h310.77q9.23 0 16.92-7.7 7.69-7.69 7.69-16.92v-430.77q0-9.23-7.69-16.92-7.69-7.69-16.92-7.69H361.54q-9.23 0-16.92 7.69-7.7 7.69-7.7 16.92v430.77q0 9.23 7.7 16.92 7.69 7.7 16.92 7.7ZM247.69-166.15q-25.94 0-43.74-17.8t-17.8-43.74v-467.69h36.93v467.69q0 9.23 7.69 16.92 7.69 7.69 16.92 7.69h347.69v36.93H247.69Zm89.23-150.77v-480 480Z" />
    </svg>
  );
}

/** A tick (Material Symbols "check") — confirms a copy. */
export function CheckIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z" />
    </svg>
  );
}

/** A 24px outline icon drawn in the text colour: the project settings' own icons below. */
function OutlineIcon({ paths, ...props }: SVGProps<SVGSVGElement> & { paths: readonly string[] }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Curly braces: a project file (.hdlboard.json). */
export function ProjectIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={[
        'M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1',
        'M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1',
      ]}
      {...props}
    />
  );
}

/** A chain link: a file stored at a URL. */
export function LinkIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={[
        'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
        'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
      ]}
      {...props}
    />
  );
}

/** A warning triangle. */
export function AlertIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01']} {...props} />;
}

/** An arrow turning back to the left. */
export function UndoIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11']} {...props} />;
}

/** An arrow turning on to the right. */
export function RedoIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13']} {...props} />;
}

/** Two arrows in a circle: download a file again from its URL. */
export function RefreshIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={[
        'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
        'M21 3v5h-5',
        'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
        'M8 16H3v5',
      ]}
      {...props}
    />
  );
}

/** A floppy disk: save the project file. */
export function SaveIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={[
        'M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
        'M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7',
        'M7 3v4a1 1 0 0 0 1 1h7',
      ]}
      {...props}
    />
  );
}

/** A box with an arrow out of it: show a file in the editor. */
export function OpenInIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6']} {...props} />;
}

/** GitHub's mark (Octicons "mark-github"): the GitHub button and dialog. */
export function GitHubIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 16 16" fill="currentColor" {...props}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** A cloud with an arrow up: save to GitHub. */
export function CloudUploadIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 13v8', 'm8 17 4-4 4 4', 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242']} {...props} />;
}

/** A cloud with an arrow down: get the version on GitHub. */
export function CloudDownloadIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 13v8l-4-4', 'm12 21 4-4', 'M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284']} {...props} />;
}

/** A door with an arrow out: sign out. */
export function SignOutIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9']} {...props} />;
}

/** A plus: add a file to the project. */
export function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M5 12h14', 'M12 5v14']} {...props} />;
}

/** A page with a plus at its corner: Create new file, on the Projects page. */
export function FilePlusIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h5', 'M14 2v6h6l-6-6', 'M20 8v4', 'M18 15v6', 'M15 18h6']} {...props} />;
}

/** A minus: take a file out of the project. */
export function MinusIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M5 12h14']} {...props} />;
}

/** `</>`: a project's tile on the Projects page. */
export function CodeIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['m16 18 6-6-6-6', 'm8 6-6 6 6 6']} {...props} />;
}

/** A laptop: a project stored on this computer. */
export function LaptopIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={['M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16']}
      {...props}
    />
  );
}

/** Three lines with dots: the Projects page's Details view. */
export function ListIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M3 6h.01', 'M3 12h.01', 'M3 18h.01', 'M8 6h13', 'M8 12h13', 'M8 18h13']} {...props} />;
}

/** Four squares: the Projects page's Small icons view. */
export function GridIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <OutlineIcon
      paths={[
        'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
        'M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
        'M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z',
        'M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z',
      ]}
      {...props}
    />
  );
}


/** Three vertical dots: a row's menu. */
export function MoreIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M11 5a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0', 'M11 19a1 1 0 1 0 2 0 1 1 0 1 0-2 0']} {...props} />;
}

/** An arrow down: the column a table is sorted by. */
export function ArrowDownIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 5v14', 'm19 12-7 7-7-7']} {...props} />;
}

/** A clock: when a project was last saved. */
export function ClockIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'M12 6v6l4 2']} {...props} />;
}

/** A person: whose project it is. */
export function PersonIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z']} {...props} />;
}

/** Material Symbols "lightbulb": the Quick Fix, as in VS Code. */
export function LightbulbIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M480-80q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80ZM320-200v-80h320v80H320Zm10-120q-69-41-109.5-110T180-580q0-125 87.5-212.5T480-880q125 0 212.5 87.5T780-580q0 81-40.5 150T630-320H330Zm24-80h252q45-32 69.5-79T700-580q0-92-64-156t-156-64q-92 0-156 64t-64 156q0 54 24.5 101t69.5 79Zm126 0Z" />
    </svg>
  );
}

/** Material Symbols "notifications": the header's bell, shown while an update is available. */
export function BellIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24" fill="currentColor" {...props}>
      <path d="M160-200v-80h80v-280q0-83 50-147.5T420-792v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v28q80 20 130 84.5T720-560v280h80v80H160Zm320-300Zm0 420q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80ZM320-280h320v-280q0-66-47-113t-113-47q-66 0-113 47t-47 113v280Z" />
    </svg>
  );
}

/** A question mark in a circle: Settings › Help & feedback. */
export function HelpCircleIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01']} {...props} />;
}

/** An arrow pointing left: Settings › Back to workspace. */
export function ArrowLeftIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M19 12H5', 'm12 19-7-7 7-7']} {...props} />;
}

/** Three stacked layers: Projects › All projects. */
export function StackIcon(props: SVGProps<SVGSVGElement>) {
  return <OutlineIcon paths={['M12 3 3 7.5 12 12l9-4.5L12 3Z', 'm3 12 9 4.5 9-4.5', 'm3 16.5 9 4.5 9-4.5']} {...props} />;
}
