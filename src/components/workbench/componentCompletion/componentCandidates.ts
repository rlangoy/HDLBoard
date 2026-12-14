// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The entities a component declaration may be completed with
 * (docs/impl_component_completion.md § 3): those of the VHDL files compiled
 * with the one being edited, its own unsaved text included. Pure.
 */

import type { VhdlFile } from '../files';
import { isVhdlFile } from '../fileKinds';
import { filesForRun } from '../hdlClient';
import { sourceText } from '../testbenchTemplate/sourceText';
import { cachedByText } from '../textCache';
import { entityInterfaces, type EntityInterface } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import type { CompletionContext } from './completionContext';

export interface ComponentCandidate {
  readonly entity: EntityInterface;
  /** The file that declares it: two files may declare the same name. */
  readonly fileName: string;
  /** That file's text. */
  readonly source: string;
}

/** Names one candidate among those offered: two files may declare the same entity. */
export function candidateKey({ fileName, entity }: ComponentCandidate): string {
  return `${fileName}/${entity.name}`;
}

/** Every entity of the VHDL files compiled with `fileId`, reading that file as `text`. */
export function projectEntities(files: readonly VhdlFile[], fileId: string, text: string): ComponentCandidate[] {
  return projectSources(files, fileId, text).flatMap(({ name, content }) =>
    entitiesIn(content).map((entity) => ({ entity, fileName: name, source: content })),
  );
}

/** The VHDL files compiled with `fileId`, that file as `text`. */
export function projectSources(files: readonly VhdlFile[], fileId: string, text: string): VhdlFile[] {
  const edited = files.find((file) => file.id === fileId);
  const project = files.map((file) => (file === edited ? { ...file, content: text } : file));
  return filesForRun(project, edited?.name).filter(isVhdlFile);
}

const entitiesIn = cachedByText((text) => entityInterfaces(sourceText('vhdl', text)));

/** What decides which entities are offered. */
type CandidateContext = Pick<CompletionContext, 'filter' | 'ownEntity' | 'declared'>;

/**
 * The entities to offer at `context`, by name: not the architecture's own, none it
 * declares already, and none without ports (a testbench has nothing to connect).
 */
export function candidatesAt(entities: readonly ComponentCandidate[], context: CandidateContext): ComponentCandidate[] {
  const isOffered = ({ entity }: ComponentCandidate) =>
    entity.ports.length > 0 &&
    entity.name.toLowerCase().startsWith(context.filter.toLowerCase()) &&
    !isOwnEntity(entity.name, context) &&
    !context.declared.some((declared) => sameName(declared, entity.name));
  return entities.filter(isOffered).sort(byNameThenFile);
}

function isOwnEntity(name: string, context: CandidateContext): boolean {
  return context.ownEntity !== undefined && sameName(name, context.ownEntity);
}

function byNameThenFile(a: ComponentCandidate, b: ComponentCandidate): number {
  return a.entity.name.localeCompare(b.entity.name, undefined, { sensitivity: 'base' }) || a.fileName.localeCompare(b.fileName);
}
