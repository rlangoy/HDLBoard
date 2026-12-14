// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup where `component` is typed: the entities a declaration may be written from
 * (docs/impl_component_completion.md § 3). Pure.
 */

import { endOfEdit, type CodePlace, type CompletionOffer } from '../codeCompletion/completionOffer';
import { candidateKey, candidatesAt, projectEntities } from './componentCandidates';
import { componentDeclaration } from './componentDeclaration';
import { componentCompletionAt } from './completionContext';

export function componentOffer({ text, caret, fileId, files }: CodePlace): CompletionOffer | undefined {
  const context = componentCompletionAt(text, caret);
  if (context === undefined) return undefined;
  const candidates = candidatesAt(projectEntities(files, fileId, text), context);
  if (candidates.length === 0) return undefined;
  const { start, end, indent } = context;
  return {
    name: 'component',
    anchor: start,
    listLabel: 'Entities to declare',
    announcement: announcement(candidates.length),
    options: candidates.map((candidate) => ({
      key: candidateKey(candidate),
      label: candidate.entity.name,
      detail: candidate.fileName,
      edit: { start, end, text: componentDeclaration(candidate.entity, indent) },
    })),
    acceptsOnTab: true,
    caretAfter: (_text, edit) => endOfEdit(edit),
  };
}

function announcement(count: number): string {
  const entities = count === 1 ? '1 entity' : `${count} entities`;
  return `${entities} to declare as a component. Up and Down choose, Enter declares, Escape closes.`;
}
