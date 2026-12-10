// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The component declaration of an entity, as the completion writes it
 * (docs/impl_component_completion.md § 3): its generics and ports one
 * declaration a line, the names, modes and subtypes in columns, the entity's
 * comments left behind. Pure.
 *
 *     component half_adder
 *         port (A, B      : in  bit;
 *               Sum, Cout : out bit);
 *     end component;
 */

import { SPACES_PER_LEVEL } from '../tabIndent';
import type { EntityInterface, InterfaceDeclaration } from '../vhdlEntityInterface';

/** A port written without a mode is an input. */
const DEFAULT_MODE = 'in';

/**
 * The declaration for `entity`, for a line indented by `indent`: its first line
 * goes where `component` was typed, so it carries no indent of its own.
 */
export function componentDeclaration(entity: EntityInterface, indent: string): string {
  const inner = indent + indentStep(indent);
  const clauses = [
    ...(entity.generics.length > 0 ? [clause('generic', genericLines(entity.generics), inner)] : []),
    ...(entity.ports.length > 0 ? [clause('port', portLines(entity.ports), inner)] : []),
  ];
  return [`component ${entity.name}`, ...clauses, `${indent}end component;`].join('\n');
}

/** One level deeper: a tab where the line is indented with tabs, as tabIndent.ts indents. */
function indentStep(indent: string): string {
  return indent.includes('\t') ? '\t' : ' '.repeat(SPACES_PER_LEVEL);
}

/** `port (a;\n      b);`: the declarations after the first lined up under it. */
function clause(keyword: 'generic' | 'port', declarations: readonly string[], indent: string): string {
  const opening = `${keyword} (`;
  const continuation = `;\n${indent}${' '.repeat(opening.length)}`;
  return `${indent}${opening}${declarations.join(continuation)});`;
}

function genericLines(generics: readonly InterfaceDeclaration[]): string[] {
  const namesWidth = widest(generics.map(namesOf));
  return generics.map((generic) => `${namesOf(generic).padEnd(namesWidth)} : ${generic.subtype}${defaultOf(generic)}`);
}

function portLines(ports: readonly InterfaceDeclaration[]): string[] {
  const namesWidth = widest(ports.map(namesOf));
  const modeWidth = widest(ports.map(modeOf));
  return ports.map((port) => `${namesOf(port).padEnd(namesWidth)} : ${modeOf(port).padEnd(modeWidth)} ${port.subtype}${defaultOf(port)}`);
}

function namesOf(declaration: InterfaceDeclaration): string {
  return declaration.names.join(', ');
}

function modeOf(port: InterfaceDeclaration): string {
  return port.mode ?? DEFAULT_MODE;
}

function defaultOf(declaration: InterfaceDeclaration): string {
  return declaration.value === undefined ? '' : ` := ${declaration.value}`;
}

function widest(texts: readonly string[]): number {
  return Math.max(...texts.map((text) => text.length));
}
