// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The entities a component declaration may be completed with
 * (docs/impl_component_completion.md § 3): those of the VHDL files compiled
 * with the one being edited, its own unsaved text included. Pure: the cache of
 * each text's entities changes how fast an answer comes, never the answer.
 */

import type { VhdlFile } from '../files';
import { isVhdlFile } from '../fileKinds';
import { filesForRun } from '../hdlClient';
import { sourceText } from '../testbenchTemplate/sourceText';
import { entityInterfaces, type EntityInterface } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import type { CompletionContext } from './completionContext';

export interface ComponentCandidate {
  readonly entity: EntityInterface;
  /** The file that declares it: two files may declare the same name. */
  readonly fileName: string;
}

/** Names one candidate among those offered: two files may declare the same entity. */
export function candidateKey({ fileName, entity }: ComponentCandidate): string {
  return `${fileName}/${entity.name}`;
}

/** Every entity of the VHDL files compiled with `fileId`, reading that file as `text`. */
export function projectEntities(files: readonly VhdlFile[], fileId: string, text: string): ComponentCandidate[] {
  const edited = files.find((file) => file.id === fileId);
  const project = files.map((file) => (file === edited ? { ...file, content: text } : file));
  return filesForRun(project, edited?.name)
    .filter(isVhdlFile)
    .flatMap((file) => entitiesIn(file.content).map((entity) => ({ entity, fileName: file.name })));
}

/** The list refreshes on every caret move and scroll; a file whose text did not change is not read again. */
const entitiesByText = new Map<string, readonly EntityInterface[]>();
/** Enough for every file of a student project and a few edits of the one being typed. */
const CACHED_TEXTS = 64;

function entitiesIn(text: string): readonly EntityInterface[] {
  const cached = entitiesByText.get(text);
  if (cached) return cached;
  if (entitiesByText.size >= CACHED_TEXTS) entitiesByText.clear();
  const entities = entityInterfaces(sourceText('vhdl', text));
  entitiesByText.set(text, entities);
  return entities;
}

/**
 * The entities to offer at `context`, by name: not the architecture's own, none it
 * declares already, and none without ports (a testbench has nothing to connect).
 */
export function candidatesAt(entities: readonly ComponentCandidate[], context: CompletionContext): ComponentCandidate[] {
  const isOffered = ({ entity }: ComponentCandidate) =>
    entity.ports.length > 0 &&
    entity.name.toLowerCase().startsWith(context.filter.toLowerCase()) &&
    !isOwnEntity(entity.name, context) &&
    !context.declared.some((declared) => sameName(declared, entity.name));
  return entities.filter(isOffered).sort(byNameThenFile);
}

function isOwnEntity(name: string, context: CompletionContext): boolean {
  return context.ownEntity !== undefined && sameName(name, context.ownEntity);
}

function byNameThenFile(a: ComponentCandidate, b: ComponentCandidate): number {
  return a.entity.name.localeCompare(b.entity.name, undefined, { sensitivity: 'base' }) || a.fileName.localeCompare(b.fileName);
}
