// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The popup after `u1 : entity`: the entities of the project, written as `work.half_adder`
 * (docs/impl_portmap_completion.md § 3). The port map is offered once the name is there. Pure.
 */

import { endOfEdit, type CodePlace, type CompletionOffer } from '../codeCompletion/completionOffer';
import { candidateKey, candidatesAt, projectEntities, type ComponentCandidate } from '../componentCompletion/componentCandidates';
import { sourceText } from '../testbenchTemplate/sourceText';
import { sameName } from '../vhdlUnits';
import { enclosingArchitecture } from './enclosingArchitecture';
import { typedEntityName } from './entityName';

const WORK_PREFIX = 'work.';

export function entityNameOffer(place: CodePlace): CompletionOffer | undefined {
  const read = sourceText('vhdl', place.text);
  const at = typedEntityName(read, place.caret);
  const filter = at && filterOf(at.typed);
  if (at === undefined || filter === undefined) return undefined;
  const ownEntity = enclosingArchitecture(read, place.caret)?.entity;
  const candidates = candidatesAt(projectEntities(place.files, place.fileId, place.text), { filter, ownEntity, declared: [] });
  const entities = testedFirst(candidates, ownEntity);
  if (entities.length === 0 || isWritten(at.typed, entities)) return undefined;
  const edit = { start: at.keywordEnd, end: place.caret };
  return {
    name: 'entityName',
    anchor: place.caret - at.typed.length,
    listLabel: 'Entities to use',
    announcement: announcement(entities.length),
    options: entities.map((candidate) => ({
      key: candidateKey(candidate),
      label: `${WORK_PREFIX}${candidate.entity.name}`,
      detail: candidate.fileName,
      edit: { ...edit, text: ` ${WORK_PREFIX}${candidate.entity.name}` },
    })),
    acceptsOnTab: true,
    caretAfter: (_text, written) => endOfEdit(written),
  };
}

/** The start of the entity's name in `work.ha`, `ha` or `wo`; `undefined` for another library. */
function filterOf(typed: string): string | undefined {
  const lowerCase = typed.toLowerCase();
  if (WORK_PREFIX.startsWith(lowerCase)) return '';
  if (lowerCase.startsWith(WORK_PREFIX)) return typed.slice(WORK_PREFIX.length);
  return typed.includes('.') ? undefined : typed;
}

/** In a testbench `half_adder_tb` the entity it is named after comes first; `half` would come after `half_adder`. */
function testedFirst(entities: readonly ComponentCandidate[], ownEntity = ''): ComponentCandidate[] {
  const sharedLength = ({ entity }: ComponentCandidate) =>
    ownEntity.toLowerCase().startsWith(entity.name.toLowerCase()) ? entity.name.length : 0;
  return [...entities].sort((a, b) => sharedLength(b) - sharedLength(a));
}

function isWritten(typed: string, entities: readonly ComponentCandidate[]): boolean {
  return entities.some(({ entity }) => sameName(typed, `${WORK_PREFIX}${entity.name}`));
}

function announcement(count: number): string {
  const entities = count === 1 ? '1 entity' : `${count} entities`;
  return `${entities} to use. Up and Down choose, Enter writes the name, Escape closes.`;
}
