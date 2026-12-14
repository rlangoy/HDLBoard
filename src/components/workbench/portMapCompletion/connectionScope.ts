// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What an instance can be connected to: the signals and constants its architecture has
 * declared, and the ports and generics of that architecture's entity, which may be in
 * another file (docs/impl_portmap_completion.md § 6). Pure.
 */

import type { CodePlace } from '../codeCompletion/completionOffer';
import { projectEntities } from '../componentCompletion/componentCandidates';
import { cellAtCaret } from '../symbols/caretPosition';
import { sourceText } from '../testbenchTemplate/sourceText';
import type { PortMode } from '../vhdlDeclarations';
import type { EntityInterface, InterfaceDeclaration } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import { connectionType, declarationsIn, type ConnectionType } from './connectionType';
import { enclosingArchitecture } from './enclosingArchitecture';
import { formalNames } from './unconnected';

/** A port's mode, or what else the name is. */
export type SourceKind = 'signal' | 'constant' | 'generic' | PortMode;

/** A name that may be connected. */
export interface ConnectionSource {
  readonly name: string;
  readonly kind: SourceKind;
  readonly type: ConnectionType;
}

/** Everything the caret's architecture can name, its own declarations first: they hide the entity's. */
export function connectionSources(place: CodePlace): ConnectionSource[] {
  const read = sourceText('vhdl', place.text);
  const architecture = enclosingArchitecture(read, place.caret);
  if (architecture === undefined) return [];
  const own = ownEntity(place, architecture.entity);
  const generics = own === undefined ? [] : formalNames(own.entity, 'generic');
  const declared = declaredIn(place, architecture.headerLine, generics);
  const isHidden = ({ name }: ConnectionSource) => declared.some((object) => sameName(object.name, name));
  const ofEntity = own === undefined ? [] : entitySources(own.entity, own.source);
  return [...declared, ...ofEntity.filter((source) => !isHidden(source))];
}

/** The architecture's entity: the one in its own file, when two files declare it. */
function ownEntity({ files, fileId, text }: CodePlace, name: string | undefined) {
  if (name === undefined) return undefined;
  const named = projectEntities(files, fileId, text).filter(({ entity }) => sameName(entity.name, name));
  return named.find(({ source }) => source === text) ?? named[0];
}

/** The signals and constants between the architecture's header and the caret, the nearest of each name. */
function declaredIn({ text, caret }: CodePlace, headerLine: number, generics: readonly string[]): ConnectionSource[] {
  const caretLine = cellAtCaret(text, caret).line + 1;
  const inArchitecture = declarationsIn(text)
    .objectsSeenFrom(caretLine)
    .filter(({ line }) => headerLine <= line && line <= caretLine);
  return inArchitecture.flatMap(({ name, objectClass, typeText }, index) => {
    const isHidden = inArchitecture.slice(index + 1).some((later) => sameName(later.name, name));
    if (isHidden || (objectClass !== 'signal' && objectClass !== 'constant')) return [];
    return [{ name, kind: objectClass, type: connectionType(typeText, { source: text, offset: caret, generics }) }];
  });
}

function entitySources(entity: EntityInterface, source: string): ConnectionSource[] {
  const generics = formalNames(entity, 'generic');
  const sourcesOf = (kindOf: (declaration: InterfaceDeclaration) => SourceKind) => (declaration: InterfaceDeclaration) => {
    const type = connectionType(declaration.subtype, { source, offset: entity.start, generics });
    return declaration.names.map((name) => ({ name, kind: kindOf(declaration), type }));
  };
  return [...entity.ports.flatMap(sourcesOf(modeOf)), ...entity.generics.flatMap(sourcesOf(() => 'generic'))];
}

/** A port written without a mode is an input. */
export function modeOf({ mode }: InterfaceDeclaration): PortMode {
  return (mode ?? 'in') as PortMode;
}
