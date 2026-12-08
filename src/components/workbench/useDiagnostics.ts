// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useCallback, useRef, useState } from 'react';
import { adviseDiagnostics, adviseLogDiagnostics, type AdvisedDiagnostic } from './diagnosticAdvice';
import { DiagnosticParser, parseDiagnostics, type Diagnostic } from './diagnostics';
import { lineEdit, nearestLineAfterEdits, type LineEdit } from './diagnosticEdits';
import { locateDiagnostics, locateLink, type LocatedDiagnostic, type RunSnapshot } from './diagnosticLocation';
import {
  addToFiles,
  NO_DIAGNOSTICS,
  withFileDismissed,
  withFileEdited,
  withFileShown,
  withLineShown,
  withoutFile,
  withStoredMessage,
  type DiagnosticsByFile,
} from './diagnosticStore';

export interface DiagnosticsApi {
  readonly byFile: DiagnosticsByFile;
  /** Clears everything and remembers what this run compiles. */
  startRun(snapshot: RunSnapshot): void;
  /**
   * Parses simulator text (a LOG line), keeps what locates, and returns it. Only
   * known Icarus compiler messages and GHDL's failed range checks get advice here.
   * Streamed Icarus notes enrich the preceding warning; a GHDL error whose place
   * comes on a later line is carried over to it.
   */
  record(text: string, currentFiles: RunSnapshot['files']): readonly AdvisedDiagnostic[];
  /**
   * The same for the body of an ERROR frame — compiler output — plus the advice of
   * docs/editor_diagnostics_improvement_plan.md, and of rangeAdvice.ts for a run that dies.
   */
  recordError(text: string, currentFiles: RunSnapshot['files']): readonly AdvisedDiagnostic[];
  /**
   * Markers HDLBoard places itself, already located by file id, with no console line:
   * the design-side "!" of a driven output (docs/impl_testbench_run_fixes.md § 7c).
   */
  recordRelated(located: readonly LocatedDiagnostic[]): void;
  /** The file is gone: its markers go too. */
  dismissFile(fileId: string): void;
  /** A click in the editor: the messages' text goes, their markers and tooltips stay. */
  quietFile(fileId: string): void;
  /** A click on a line number or its marker: that line's messages show again. */
  showLine(fileId: string, line: number): void;
  /** The student edited the file: the edited lines lose their markers, the others move with the text. */
  followEdit(fileId: string, content: string): void;
  /**
   * A console link: the file's messages show again, and this one is added while the
   * file is as it ran. After an edit the stored markers are those still true; one an
   * edit removed does not come back.
   */
  show(diagnostic: LocatedDiagnostic): void;
  /** The place a console line names, still after the file was edited (console links). */
  locateText(line: string, currentFiles: RunSnapshot['files']): LocatedDiagnostic | undefined;
}

const NO_RUN: RunSnapshot = { files: [] };

/**
 * The boundary between the pure code and the client handlers: a parser bug may
 * lose markers, but never the simulator's output or the run.
 */
function guarded<T>(work: () => readonly T[]): readonly T[] {
  try {
    return work();
  } catch (err) {
    console.error('Diagnostics:', err);
    return [];
  }
}

/** Advice recorded during a run names spans in the text that ran; it fits only while that text is unchanged. */
function unchangedSinceRun(fileId: string, snapshot: RunSnapshot, currentFiles: RunSnapshot['files']): boolean {
  const ran = snapshot.files.find((file) => file.id === fileId);
  const current = currentFiles.find((file) => file.id === fileId);
  return ran !== undefined && ran.content === current?.content;
}

/** Per file: the text its markers' line numbers count in, and the edits since the run. */
interface MarkedText {
  readonly content: string;
  readonly edits: readonly LineEdit[];
}

function textsOf(snapshot: RunSnapshot): Map<string, MarkedText> {
  return new Map(snapshot.files.map((file) => [file.id, { content: file.content, edits: [] }]));
}

/**
 * The one stateful piece of the error markers
 * (docs/editor_diagnostics_implementation_plan.md § 4.10). Every method is
 * stable: they are called from the HdlClient handlers, which are created once.
 */
export function useDiagnostics(): DiagnosticsApi {
  const [byFile, setByFile] = useState<DiagnosticsByFile>(NO_DIAGNOSTICS);
  const snapshotRef = useRef<RunSnapshot>(NO_RUN);
  const logParserRef = useRef(new DiagnosticParser());
  const recordedRef = useRef<DiagnosticsByFile>(NO_DIAGNOSTICS);
  const textsRef = useRef(new Map<string, MarkedText>());

  const startRun = useCallback((snapshot: RunSnapshot) => {
    snapshotRef.current = snapshot;
    logParserRef.current = new DiagnosticParser();
    recordedRef.current = NO_DIAGNOSTICS;
    textsRef.current = textsOf(snapshot);
    setByFile(NO_DIAGNOSTICS);
  }, []);

  const keep = useCallback(<T extends AdvisedDiagnostic>(diagnostics: readonly T[]): readonly T[] => {
    recordedRef.current = addToFiles(recordedRef.current, diagnostics);
    if (diagnostics.length > 0) setByFile((prev) => addToFiles(prev, diagnostics));
    return diagnostics;
  }, []);

  const locate = useCallback(
    (parsed: readonly Diagnostic[], currentFiles: RunSnapshot['files']) =>
      locateDiagnostics(parsed, snapshotRef.current, currentFiles),
    [],
  );

  const record = useCallback(
    (text: string, currentFiles: RunSnapshot['files']) =>
      guarded(() => keep(adviseLogDiagnostics(locate(logParserRef.current.parse(text), currentFiles), snapshotRef.current))),
    [keep, locate],
  );

  const recordError = useCallback(
    (text: string, currentFiles: RunSnapshot['files']) =>
      guarded(() => {
        // The run ended: a library check whose `instance:` line never came is kept without one.
        const waiting = keep(adviseLogDiagnostics(locate(logParserRef.current.finish(), currentFiles), snapshotRef.current));
        return [...waiting, ...keep(adviseDiagnostics(locate(parseDiagnostics(text), currentFiles), snapshotRef.current))];
      }),
    [keep, locate],
  );

  const recordRelated = useCallback(
    (located: readonly LocatedDiagnostic[]) => {
      guarded(() => keep(located));
    },
    [keep],
  );

  const dismissFile = useCallback((fileId: string) => {
    textsRef.current.delete(fileId);
    setByFile((prev) => withoutFile(prev, fileId));
  }, []);

  const quietFile = useCallback((fileId: string) => {
    setByFile((prev) => withFileDismissed(prev, fileId));
  }, []);

  const showLine = useCallback((fileId: string, line: number) => {
    setByFile((prev) => withLineShown(prev, { fileId, line }));
  }, []);

  const followEdit = useCallback((fileId: string, content: string) => {
    const marked = textsRef.current.get(fileId);
    if (marked === undefined || marked.content === content) return;
    const edit = lineEdit(marked.content, content);
    textsRef.current.set(fileId, { content, edits: [...marked.edits, edit] });
    setByFile((prev) => withFileEdited(prev, fileId, edit));
  }, []);

  const show = useCallback((diagnostic: LocatedDiagnostic) => {
    const isEdited = (textsRef.current.get(diagnostic.fileId)?.edits.length ?? 0) > 0;
    setByFile((prev) => {
      const shown = withFileShown(prev, diagnostic.fileId);
      return isEdited ? shown : addToFiles(shown, [diagnostic]);
    });
  }, []);

  /** Where a line of the text that ran is now; an edited one is where its edit began, near enough for a jump. */
  const lineNow = useCallback((fileId: string, line: number) => {
    const edits = textsRef.current.get(fileId)?.edits ?? [];
    return nearestLineAfterEdits(line, edits);
  }, []);

  const locateText = useCallback(
    (line: string, currentFiles: RunSnapshot['files']) => {
      const diagnostic = locateLink(parseDiagnostics(line), snapshotRef.current, currentFiles, lineNow);
      if (!diagnostic) return undefined;
      const recordedAdviceFits = unchangedSinceRun(diagnostic.fileId, snapshotRef.current, currentFiles);
      return recordedAdviceFits ? withStoredMessage(recordedRef.current, diagnostic) : diagnostic;
    },
    [lineNow],
  );

  return { byFile, startRun, record, recordError, recordRelated, dismissFile, quietFile, showLine, followEdit, show, locateText };
}
