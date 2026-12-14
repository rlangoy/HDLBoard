// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * How wide an instance's ports are when a generic says so: with `generic map (WIDTH => 4)`
 * a `std_logic_vector(WIDTH - 1 downto 0)` has 4 bits (docs/impl_portmap_completion.md § 6).
 * Only numbers are read; a port that depends on anything else keeps its generic's name, and
 * its length stays unknown. Pure.
 */

import type { EntityInterface, InterfaceDeclaration } from '../vhdlEntityInterface';
import { sameName } from '../vhdlUnits';
import type { Association, Instance } from './instanceAt';

/** A generic's name in lower case, and its number in this instance. */
export type GenericNumbers = ReadonlyMap<string, string>;

const NUMBER = /^\d+$/;
const LEFT_OPEN = /^open$/i;

/** Every generic that is a number in the instance: the one in its generic map, else its default. */
export function genericNumbers(unit: EntityInterface, { maps }: Instance): GenericNumbers {
  const associations = maps.filter(({ kind }) => kind === 'generic').flatMap(({ list }) => list?.associations ?? []);
  const generics = unit.generics.flatMap(({ names, value }) => names.map((name) => ({ name, value })));
  return new Map(
    generics.flatMap(({ name, value }, position): [string, string][] => {
      const number = valueIn(associations, name, position) ?? value ?? '';
      return NUMBER.test(number) ? [[name.toLowerCase(), number]] : [];
    }),
  );
}

/** What the generic map gives `name`, by name or by position; `undefined` for nothing, or `open`: its default then holds. */
function valueIn(associations: readonly Association[], name: string, position: number): string | undefined {
  const isFor = ({ formal }: Association, index: number) => (formal === undefined ? index === position : sameName(formal, name));
  const given = associations.find(isFor);
  const text = given?.value?.text ?? given?.text;
  return text === undefined || LEFT_OPEN.test(text) ? undefined : text;
}

/** The unit with each of those generics written as its number in the types of its ports and other generics. */
export function withNumbers(unit: EntityInterface, numbers: GenericNumbers): EntityInterface {
  const numbered = (declaration: InterfaceDeclaration): InterfaceDeclaration => ({
    ...declaration,
    subtype: declaration.subtype.replace(/\b[A-Za-z]\w*/g, (word) => numbers.get(word.toLowerCase()) ?? word),
  });
  return { ...unit, generics: unit.generics.map(numbered), ports: unit.ports.map(numbered) };
}
