// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The parameter or port that an argument goes to, as any file of the project declares it:
 * its type, its number of bits, and whether it can take an expression. Pure.
 */

import type { Callee, FormalName } from './callArguments';
import { standardFamily, type Family } from './typeFamilies';
import { lengthOf, type DeclaredFormal, type VhdlDeclarations } from './vhdlDeclarations';

export interface KnownFormal {
  readonly name: string;
  readonly bits: number;
  readonly family: Family;
  /** Only a signal or variable, or a slice of one, fits: the call drives it, or it is a `signal` or `variable` parameter. */
  readonly needsName: boolean;
  /** Where it is declared, when that is in the file of the call. */
  readonly declaration?: Pick<DeclaredFormal, 'line' | 'lastLine' | 'typeText'>;
}

/** `file` is the one the call is in. */
export type FormalLookup = (callee: Callee, formal: FormalName, file: VhdlDeclarations) => KnownFormal | undefined;

function formalIn(formals: readonly DeclaredFormal[], wanted: FormalName): DeclaredFormal | undefined {
  if (typeof wanted === 'number') return formals[wanted];
  return formals.find(({ name }) => name.toLowerCase() === wanted.toLowerCase());
}

function knownFormal(formal: DeclaredFormal | undefined, file: VhdlDeclarations): KnownFormal | undefined {
  const type = formal && file.typeOf(formal.typeText, formal.line);
  const family = standardFamily(type);
  const bits = type?.kind === 'vector' ? lengthOf(type.range) : undefined;
  if (formal === undefined || family === undefined || bits === undefined) return undefined;
  return { name: formal.name, bits, family, needsName: formal.mode !== 'in' || formal.takesName };
}

/** A function's declaration and its body, or two functions by one name: the same for an argument. */
function isSameFormal(a: KnownFormal, b: KnownFormal | undefined): boolean {
  return b !== undefined && a.bits === b.bits && a.family === b.family && a.needsName === b.needsName;
}

/**
 * Looks in the file of the call, and in the project's others when that declares no such
 * name. Nothing is known when two declarations of the name disagree: which is meant, the types say.
 */
export function formalLookup(project: () => readonly VhdlDeclarations[]): FormalLookup {
  return (callee, wanted, file) => {
    const declaredIn = (declarations: VhdlDeclarations) =>
      declarations.interfacesOf(callee).map((formals) => {
        const formal = formalIn(formals, wanted);
        const known = knownFormal(formal, declarations);
        return known && declarations === file ? { ...known, declaration: formal } : known;
      });
    const own = declaredIn(file);
    const [first, ...others] = own.length > 0 ? own : project().flatMap(declaredIn);
    return first !== undefined && others.every((other) => isSameFormal(first, other)) ? first : undefined;
  };
}
