// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The parameter or port that an argument goes to, as any file of the project declares it:
 * its type, its number of bits, and whether it can take an expression. Pure.
 */

import type { Callee, FormalName } from './callArguments';
import { knownType, standardFamily, type Family, type KnownType } from './typeFamilies';
import { lengthOf, type DeclaredFormal, type PortMode, type VhdlDeclarations } from './vhdlDeclarations';

export interface KnownFormal {
  readonly name: string;
  readonly family: Family;
  /** As it is declared: a subtype has its own name. */
  readonly type: KnownType;
  /** Of a vector whose range is known. */
  readonly bits?: number;
  readonly mode: PortMode;
  /** Only a name of one of these fits, or a slice of it: the call drives it, or it is a `signal` or `variable` parameter. */
  readonly takesOnly?: 'signal' | 'variable';
  /** Where it is declared, when that is in the file of the call. */
  readonly declaration?: Pick<DeclaredFormal, 'line' | 'lastLine' | 'typeText'>;
}

/** `file` is the one the call is in. */
export type FormalLookup = (callee: Callee, formal: FormalName, file: VhdlDeclarations) => KnownFormal | undefined;

function formalIn(formals: readonly DeclaredFormal[], wanted: FormalName): DeclaredFormal | undefined {
  if (typeof wanted === 'number') return formals[wanted];
  return formals.find(({ name }) => name.toLowerCase() === wanted.toLowerCase());
}

/** A port that is driven is connected to a signal; a parameter that is, to a variable unless it says `signal`. */
function takesOnly({ mode, written }: DeclaredFormal, { kind }: Callee): KnownFormal['takesOnly'] {
  if (written !== undefined || mode === 'in') return written;
  return kind === 'subprogram' ? 'variable' : 'signal';
}

function knownFormal(formal: DeclaredFormal | undefined, callee: Callee, file: VhdlDeclarations): KnownFormal | undefined {
  const declared = formal && file.typeOf(formal.typeText, formal.line);
  const family = standardFamily(declared);
  const type = knownType(declared);
  if (formal === undefined || family === undefined || type === undefined) return undefined;
  const bits = declared?.kind === 'vector' ? lengthOf(declared.range) : undefined;
  return { name: formal.name, family, type, bits, mode: formal.mode, takesOnly: takesOnly(formal, callee) };
}

const COMPARED = ['family', 'bits', 'mode', 'takesOnly'] as const;

/** A function's declaration and its body, or two functions by one name: the same for an argument. */
function isSameFormal(a: KnownFormal, b: KnownFormal | undefined): boolean {
  return b !== undefined && COMPARED.every((key) => a[key] === b[key]);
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
        const known = knownFormal(formal, callee, declarations);
        return known && declarations === file ? { ...known, declaration: formal } : known;
      });
    const own = declaredIn(file);
    const [first, ...others] = own.length > 0 ? own : project().flatMap(declaredIn);
    return first !== undefined && others.every((other) => isSameFormal(first, other)) ? first : undefined;
  };
}
