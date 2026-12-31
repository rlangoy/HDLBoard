// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { findBoard } from '../../boards/boardCatalog';
import { starterTopFileName } from '../../boards/boardTop';
import type { BoardCatalog } from '../../boards/types';
import { Dialog } from './Dialog';
import { FileNameInput, NewFileHint } from './FileNameParts';
import { FilesIcon } from './icons';
import { parseSize } from './hexEditor/byteValue';
import { MAX_MEMORY_BYTES } from './hexEditor/hexText';
import {
  DEFAULT_MEMORY_BYTES, MEMORY_EXTENSION, memoryFileName, memoryFileNameError, newFileName, newFileNameError, suggestedMemoryName, type NewFileLanguage,
} from './newFile';
import { projectFileNameFor, projectNameError } from './projectFile';
import type { NewProjectChoice } from './projects/newProjectForm';
import './NewFileDialog.css';

export interface NewFileDialogProps {
  /** Pre-filled in the name field, selected so typing replaces it. */
  suggestedName: string;
  /** Every file name in the project, so a duplicate is caught before it is created. */
  existingNames: readonly string[];
  /** `board` is the id chosen in the dialog's board list; the active board's when there is no list. */
  onCreate: (name: string, language: NewFileLanguage, board: string) => void;
  onClose: () => void;
  /** The language selected at first; VHDL unless given. */
  initialLanguage?: NewFileLanguage;
  /** Replaces the "Choose a name and a language" subtitle. */
  subtitle?: string;
  /** What the new file starts as: a board design (default) or a testbench (testbenchTemplate/). */
  kind?: 'design' | 'testbench';
  /** Offers Memory beside the languages: a `.hex` file of `size` bytes. Not offered when this is not given. */
  onCreateMemory?: (name: string, size: number) => void;
  /**
   * Offers the Create project checkbox: a project file on the chosen board, with a top
   * file for that board in the chosen language. Not offered when this is not given.
   */
  onCreateProject?: (choice: NewProjectChoice) => void;
  /** The name of the project that is open now, which a new project replaces. */
  openProjectName?: string;
  /**
   * The boards to choose from: the board a new design declares the ports of, and a new
   * project's board. No list when left out (a testbench has no board ports).
   */
  boards?: BoardCatalog;
  /** The board chosen at first: the active one. */
  initialBoard: string;
}

/** What Create makes. A project comes with its top file. */
type Creating = 'file' | 'project' | 'memory';

/**
 * Asked by New File (the Files panel button and the editor's + tab): a name, VHDL or
 * Verilog, and the board. The extension follows the language, and the name has to be a
 * legal identifier of that language, since the file is created as a module or entity of
 * the same name (newFile.ts). With Create project ticked, the name is the project's and
 * its top file (and the entity or module in it) is named after the project.
 *
 * Mounted only while it is open, so every opening starts over with the suggested
 * name and VHDL.
 */
export function NewFileDialog(props: NewFileDialogProps) {
  const { suggestedName, existingNames, onCreate, onClose, initialLanguage = 'vhdl', subtitle, onCreateMemory, onCreateProject, boards, initialBoard } = props;
  const [name, setName] = useState(suggestedName);
  const [language, setLanguage] = useState<NewFileLanguage>(initialLanguage);
  const [creating, setCreating] = useState<Creating>('file');
  const [sizeText, setSizeText] = useState(String(DEFAULT_MEMORY_BYTES));
  const [board, setBoard] = useState(initialBoard);
  const formId = useId();

  const size = parseSize(sizeText);
  const asProject = creating === 'project';
  const asMemory = creating === 'memory';
  const nameErrors: Readonly<Record<Creating, () => string | undefined>> = {
    file: () => newFileNameError(name, language, existingNames),
    project: () => projectNameError(name),
    memory: () => memoryFileNameError(name, existingNames),
  };
  const error = nameErrors[creating]();
  const cannotCreate = error !== undefined || (asMemory && size === undefined);
  const chooseLanguage = (chosen: NewFileLanguage) => {
    setLanguage(chosen);
    if (asMemory) setCreating('file');
  };
  const chooseMemory = () => {
    setCreating('memory');
    setBoard(initialBoard);
    if (name === suggestedName) setName(suggestedMemoryName(suggestedName, existingNames));
  };
  const chooseProject = () => setCreating('project');
  const chooseFile = () => {
    setCreating('file');
    setBoard(initialBoard);
  };
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (cannotCreate) return;
    if (asMemory && size !== undefined) onCreateMemory?.(memoryFileName(name), size);
    // The top file, and the entity or module in it, is named after the project.
    else if (asProject) onCreateProject?.({ name: name.trim(), board, language, topName: name.trim() });
    else onCreate(newFileName(name, language), language, board);
  };

  const hint = asMemory ? (
    <MemoryHint name={name} size={size} error={error} />
  ) : (
    <Hint {...props} name={name} language={language} board={board} asProject={asProject} error={error} />
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={asProject ? 'New Project' : 'New File'}
      subtitle={subtitle ?? (asMemory ? 'Choose a name and a size' : 'Choose a name, a language and a board')}
      icon={<FilesIcon />}
      footer={<CreateButtons formId={formId} disabled={cannotCreate} onClose={onClose} />}
    >
      <form id={formId} className="wb-newfile" onSubmit={handleSubmit}>
        <NameField formId={formId} name={name} onName={setName} asProject={asProject} hint={hint} error={error} />
        <LanguageChoice formId={formId} language={asMemory ? 'memory' : language} onLanguage={chooseLanguage} onMemory={onCreateMemory && chooseMemory} />
        {onCreateProject && !asMemory && (
          <label className="wb-newfile__radio wb-newfile__project">
            <input type="checkbox" checked={asProject} onChange={asProject ? chooseFile : chooseProject} />
            Create project <span className="wb-newfile__ext">.hdlboard.json</span>
          </label>
        )}
        {asMemory && <SizeField formId={formId} text={sizeText} onText={setSizeText} isValid={size !== undefined} />}
        {boards !== undefined && !asMemory && <BoardChoice formId={formId} boards={boards} board={board} onBoard={setBoard} locked={onCreateProject !== undefined && !asProject} />}
      </form>
    </Dialog>
  );
}

function CreateButtons({ formId, disabled, onClose }: { formId: string; disabled: boolean; onClose: () => void }) {
  return (
    <div className="wb-dialog__actions">
      <button type="button" className="wb-dialog__secondary" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" form={formId} className="wb-dialog__close wb-newfile__create" disabled={disabled}>
        Create
      </button>
    </div>
  );
}

interface NameFieldProps {
  formId: string;
  name: string;
  onName: (name: string) => void;
  asProject: boolean;
  hint: ReactNode;
  error: string | undefined;
}

function NameField({ formId, name, onName, asProject, hint, error }: NameFieldProps) {
  const errorId = `${formId}-error`;
  const showError = error !== undefined && name.trim() !== '';
  return (
    <>
      <label className="wb-newfile__label" htmlFor={`${formId}-name`}>
        {asProject ? 'Project name' : 'File name'}
      </label>
      <FileNameInput id={`${formId}-name`} className="wb-newfile__name" value={name} onChange={onName} invalid={showError} describedBy={errorId} />
      <p id={errorId} className="wb-newfile__hint" role={showError ? 'alert' : undefined}>
        {hint}
      </p>
    </>
  );
}

type HintProps = NewFileDialogProps & { name: string; language: NewFileLanguage; board: string; asProject: boolean; error: string | undefined };

/** What Create will do, or why it cannot: an empty field is not worth a red line, the disabled Create says enough. */
function Hint({ name, language, board, asProject, error, kind = 'design', boards, existingNames, openProjectName }: HintProps) {
  const shownError = name.trim() === '' ? undefined : error;
  const chosen = boards === undefined ? undefined : findBoard(boards, board).board;
  if (!asProject || chosen === undefined) return <NewFileHint name={name} language={language} error={shownError} kind={kind} boardName={chosen?.name} />;
  if (name.trim() === '') return <>Enter a name for the new project.</>;
  if (shownError !== undefined) return <span className="wb-newfile__error">{shownError}</span>;
  return (
    <>
      Creates <strong>{projectFileNameFor(name)}</strong> with <strong>{starterTopFileName(chosen, language, { projectName: name })}</strong>, a top file
      for the {chosen.name} board, and opens it in the editor.{existingNames.length > 0 && ' You are asked what to do with your files.'}
      {openProjectName !== undefined && <> It replaces the open project, {openProjectName}.</>}
    </>
  );
}

/** What Create makes of a memory, or why it cannot. */
function MemoryHint({ name, size, error }: { name: string; size: number | undefined; error: string | undefined }) {
  if (name.trim() === '') return <>Enter a name for the new file.</>;
  if (error !== undefined) return <span className="wb-newfile__error">{error}</span>;
  return (
    <>
      Creates <strong>{memoryFileName(name)}</strong>{size !== undefined && ` with ${size} bytes, all 00`}: a program or a table your design can load.
    </>
  );
}

function SizeField({ formId, text, onText, isValid }: { formId: string; text: string; onText: (text: string) => void; isValid: boolean }) {
  return (
    <>
      <label className="wb-newfile__label wb-newfile__board-label" htmlFor={`${formId}-size`}>
        Size in bytes
      </label>
      <input
        id={`${formId}-size`} className="wb-newfile__name" type="text" inputMode="numeric" autoComplete="off" value={text}
        aria-invalid={!isValid} aria-describedby={`${formId}-size-hint`} onChange={(e) => onText(e.target.value)}
      />
      <p id={`${formId}-size-hint`} className="wb-newfile__hint">
        {isValid ? 'You can change it later.' : <span className="wb-newfile__error">Enter a number from 1 to {MAX_MEMORY_BYTES}.</span>}
      </p>
    </>
  );
}

interface LanguageChoiceProps {
  formId: string;
  language: NewFileLanguage | 'memory';
  onLanguage: (language: NewFileLanguage) => void;
  /** Offers Memory as the third choice. */
  onMemory?: () => void;
}

function LanguageChoice({ formId, language, onLanguage, onMemory }: LanguageChoiceProps) {
  return (
    <fieldset className="wb-newfile__languages">
      <legend className="wb-newfile__label">{onMemory ? 'Kind of file' : 'Language'}</legend>
      <label className="wb-newfile__radio">
        <input type="radio" name={`${formId}-language`} value="vhdl" checked={language === 'vhdl'} onChange={() => onLanguage('vhdl')} />
        VHDL <span className="wb-newfile__ext">.vhd</span>
      </label>
      <label className="wb-newfile__radio">
        <input type="radio" name={`${formId}-language`} value="verilog" checked={language === 'verilog'} onChange={() => onLanguage('verilog')} />
        Verilog <span className="wb-newfile__ext">.v</span>
      </label>
      {onMemory && (
        <label className="wb-newfile__radio">
          <input type="radio" name={`${formId}-language`} value="memory" checked={language === 'memory'} onChange={onMemory} />
          Memory <span className="wb-newfile__ext">{MEMORY_EXTENSION}</span>
        </label>
      )}
    </fieldset>
  );
}

interface BoardChoiceProps {
  formId: string;
  boards: BoardCatalog;
  board: string;
  onBoard: (board: string) => void;
  /** A project has one board, so a new file takes the project's; only Create project may pick another. */
  locked: boolean;
}

function BoardChoice({ formId, boards, board, onBoard, locked }: BoardChoiceProps) {
  return (
    <>
      <label className="wb-newfile__label wb-newfile__board-label" htmlFor={`${formId}-board`}>
        Board
      </label>
      {/* A native list: it opens over the dialog, where a drawn one would be clipped by the dialog's scroll area. */}
      <select id={`${formId}-board`} className="wb-newfile__name wb-newfile__board" value={board} disabled={locked} onChange={(e) => onBoard(e.target.value)}>
        {boards.boards.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidate.name}
          </option>
        ))}
      </select>
    </>
  );
}

export default NewFileDialog;
