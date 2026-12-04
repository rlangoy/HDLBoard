// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Which entity each instance of a run is, from GHDL's `--disp-tree=inst`
 * (docs/impl_values_at_error.md § 4.4), so the editor can find the values of a
 * signal in the file it is declared in. Pure. As measured with GHDL 6.0.0:
 *
 * ```
 * tb [entity]
 * `-sim [arch]
 *   `-uut [instance]
 *     `-top [entity]
 *       `-rtl [arch]
 *         +-u1 [instance]
 *         | `-sub [entity]
 *         `-gen(0) [for-generate]
 * std.standard [package]
 * ```
 *
 * The VCD names the same scopes by their instance and generate labels: `uut.u1`.
 */

/** An instance, by its VCD scope path below the testbench (`""` for the testbench itself), and its entity. */
export interface InstanceScope {
  readonly path: string;
  readonly entity: string;
}

/** A line of the tree: its depth, name and kind. Two characters of drawing per level. */
const TREE_LINE = /^(?<drawing>[ |`+-]*)(?<name>[^\s[\]]+) \[(?<kind>[a-z-]+)\]$/;
const DRAWING_PER_LEVEL = 2;
/** The kinds the VCD has a scope for. */
const SCOPE_KINDS: ReadonlySet<string> = new Set(['instance', 'for-generate', 'if-generate', 'case-generate', 'block']);

interface TreeLine {
  readonly depth: number;
  readonly name: string;
  readonly kind: string;
}

function treeLineOf(line: string): TreeLine | undefined {
  const groups = TREE_LINE.exec(line.trimEnd())?.groups;
  if (groups === undefined) return undefined;
  return { depth: groups.drawing.length / DRAWING_PER_LEVEL, name: groups.name, kind: groups.kind };
}

/** The nodes of the first tree in `lines`: from its first entity up to the line that ends it. */
function firstTree(lines: readonly string[]): TreeLine[] {
  const start = lines.findIndex((line) => treeLineOf(line)?.kind === 'entity');
  const root = start < 0 ? undefined : treeLineOf(lines[start]);
  if (root === undefined) return [];
  const tree = [root];
  for (const line of lines.slice(start + 1)) {
    const node = treeLineOf(line);
    if (node === undefined || node.depth === 0) break;
    tree.push(node);
  }
  return tree;
}

/**
 * The instances of the first tree in `lines`, the testbench's entity first. Lines
 * before the tree and after it (the packages, the run's own output) are skipped.
 */
export function instanceScopes(lines: readonly string[]): InstanceScope[] {
  const scopes: InstanceScope[] = [];
  // The VCD scope names on the way down, by depth: an instance's or a generate's, else undefined.
  const pathAt: (string | undefined)[] = [];
  for (const node of firstTree(lines)) {
    pathAt.length = node.depth;
    pathAt.push(SCOPE_KINDS.has(node.kind) ? node.name : undefined);
    if (node.kind === 'entity') scopes.push({ path: pathAt.filter((name) => name !== undefined).join('.'), entity: node.name });
  }
  return scopes;
}
