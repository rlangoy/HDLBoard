// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The generics and ports an instance's maps are checked against
 * (docs/impl_portmap_completion.md § 3): for `u1 : entity work.x` the entity's, for
 * `u1 : x` the component declaration's, which may differ from the entity. Pure.
 */

import type { CodePlace } from '../codeCompletion/completionOffer';
import { projectSources } from '../codeCompletion/projectSources';
import { projectEntities, type ComponentCandidate } from '../componentCompletion/componentCandidates';
import { cellAtCaret } from '../symbols/caretPosition';
import { sourceText } from '../testbenchTemplate/sourceText';
import { cachedByText } from '../textCache';
import { splitLines } from '../textLines';
import { usedNames } from '../useClauseFix';
import { componentInterfaces, type EntityInterface } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import { enclosingArchitecture } from './enclosingArchitecture';
import type { InstantiatedName } from './instanceAt';

export interface InstantiatedUnit extends ComponentCandidate {
  /** The instance needs a component declaration, and there is none yet: this is the entity it would be of. */
  readonly isUndeclared: boolean;
}

/** The library every file of a project is compiled into; nothing is known of another's. */
const WORK = 'work';

/** Every unit the name may stand for: more than one when two files declare the same entity. */
export function instantiatedUnits({ kind, library = WORK, name }: InstantiatedName, place: CodePlace): InstantiatedUnit[] {
  if (!sameName(library, WORK)) return [];
  const isNamed = ({ entity }: ComponentCandidate) => sameName(entity.name, name);
  const isUndeclared = kind === 'component';
  const components = isUndeclared ? declaredComponents(place).filter(isNamed) : [];
  if (components.length > 0) return components.map((unit) => ({ ...unit, isUndeclared: false }));
  const entities = projectEntities(place.files, place.fileId, place.text).filter(isNamed);
  return entities.map((unit) => ({ ...unit, isUndeclared }));
}

/** The one interface the name stands for; `undefined` when it is unknown, or two files disagree about it. */
export function agreedUnit(name: InstantiatedName, place: CodePlace): InstantiatedUnit | undefined {
  const [first, ...others] = instantiatedUnits(name, place);
  const isSame = (other: InstantiatedUnit) => interfaceText(other.entity) === interfaceText(first.entity);
  return others.every(isSame) ? first : undefined;
}

function interfaceText({ generics, ports }: EntityInterface): string {
  return JSON.stringify([generics, ports]);
}

/** The components an instance at the caret can name: its own architecture's, then those of the project's packages. */
function declaredComponents({ text, caret, fileId, files }: CodePlace): ComponentCandidate[] {
  const read = sourceText('vhdl', text);
  const architecture = enclosingArchitecture(read, caret);
  const fileName = files.find((file) => file.id === fileId)?.name ?? '';
  const isOwn = ({ start }: EntityInterface) => architecture !== undefined && architecture.start <= start && start < caret;
  const own = componentInterfaces(read).filter(isOwn).map((entity) => ({ entity, fileName, source: text }));
  const used = usedNames(splitLines(read.code), cellAtCaret(text, caret).line + 1);
  const shared = projectSources(files, fileId, text).flatMap(({ name, content }) =>
    packageComponentsIn(content)
      .filter(({ entity, packageName }) => isUsed(used, packageName, entity.name))
      .map(({ entity }) => ({ entity, fileName: name, source: content })),
  );
  const isHidden = (component: ComponentCandidate) => own.some(({ entity }) => sameName(entity.name, component.entity.name));
  return [...own, ...shared.filter((component) => !isHidden(component))];
}

/** With `use work.parts.all;` or `use work.parts.adder;`. */
function isUsed(used: readonly string[], packageName: string, component: string): boolean {
  return ['all', component].some((part) => used.includes(`${WORK}.${packageName}.${part}`.toLowerCase()));
}

const PACKAGE_HEADER = /\bpackage\s+(\w+)\s+is\b/gi;

/** A component declared outside every architecture is declared in the package above it. */
const packageComponentsIn = cachedByText((text) => {
  const read = sourceText('vhdl', text);
  return componentInterfaces(read).flatMap((entity) => {
    if (enclosingArchitecture(read, entity.start) !== undefined) return [];
    const header = [...read.code.slice(0, entity.start).matchAll(PACKAGE_HEADER)].pop();
    return header === undefined ? [] : [{ entity, packageName: header[1] }];
  });
});
