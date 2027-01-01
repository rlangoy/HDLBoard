// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { VhdlFile } from '../files';
import type { ChipFill } from './chipFill';
import { HexEditor } from './HexEditor';
import css from './HexEditor.css?raw';
import { HexHistories } from './hexHistories';
import { memoryPackage } from './memoryPackage';
import { PastePackageDialog, type SavedPackage } from './PastePackageDialog';
import { PasteVerilogDialog } from './PasteVerilogDialog';

const INTEL_HEX = ':01000000BB44\n:00000001FF\n';
const nothing = () => undefined;
const packageFile = (content: string): VhdlFile => ({ id: 'p', name: 'program_pkg.vhd', folder: 'vhdl', content });

const idleChip: ChipFill = { canFill: true, fill: () => '', isOutdated: () => false };

function render(content: string, files: readonly VhdlFile[] = [], chip: Partial<ChipFill> = {}): string {
  const file: VhdlFile = { id: 'm', name: 'program.hex', folder: 'memory', content };
  return renderToStaticMarkup(
    <HexEditor file={file} fileMenu={{ rows: [], onPick: nothing, onNewFile: nothing }} histories={new HexHistories()} packages={{ files, save: () => ({ before: 'none', notice: '' }) }} chip={{ ...idleChip, ...chip }} onChange={nothing} />,
  );
}

describe('the HEX editor', () => {
  test('counts every row for a screen reader', () => expect(render('41\n'.repeat(4096))).toContain('aria-rowcount="513"'));
  test('draws only the rows in view', () => {
    const html = render('41\n'.repeat(4096));
    const rowsDrawn = [...html.matchAll(/aria-rowindex="(\d+)"/g)].map((match) => Number(match[1]));
    expect(rowsDrawn).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]); // the heading, and the 8 rows drawn past a view of no height
  });

  test('draws each byte of those rows as hex and as a character', () => {
    const cells = render('41\n'.repeat(4096)).match(/role="gridcell"/g);
    expect(cells).toHaveLength(8 * 8 * 2);
  });

  test('says how large the memory is', () => expect(render('41\n42\n')).toContain('RAW HEX · 2 bytes'));
  test('says what the byte means', () => expect(render('41\n42\n')).toContain('0x41 = 65 = 0100 0001'));

  test('offers to convert Intel HEX', () => expect(render(INTEL_HEX)).toContain('Convert to RAW HEX'));
  test('shows no grid for Intel HEX', () => expect(render(INTEL_HEX)).not.toContain('role="grid"'));

  test('names the line it cannot read', () => expect(render('41\n// start\n42')).toContain('Line 2: comments'));
  test('shows the text it cannot read', () => expect(render('41\n// start\n42')).toMatch(/<textarea[^>]*>41\n\/\/ start\n42/));

  test('says when the package has old bytes', () => {
    expect(render('41', [packageFile(memoryPackage('program.hex', Uint8Array.of(0x40)))])).toContain('program_pkg.vhd is out of date');
  });
  test.each([
    ['has the same bytes', memoryPackage('program.hex', Uint8Array.of(0x41))],
    ["is the student's own", 'package program_pkg is'],
  ])('says nothing about a package that %s', (_name, content) => expect(render('41', [packageFile(content)])).not.toContain('out of date'));
});

describe('filling the SPI memory', () => {
  const button = (html: string) => /<button[^>]*aria-label="Fill SPI memory"[^>]*>/.exec(html)?.[0];

  test('is offered for bytes', () => expect(button(render('41'))).not.toContain('disabled'));
  test('is not for an empty file', () => expect(button(render(''))).toContain('disabled'));
  test('waits for Stop', () => expect(button(render('41', [], { canFill: false }))).toMatch(/title="Press Stop[^"]*" disabled/));
  test('says when the changes are not in the memory', () => expect(render('41', [], { isOutdated: () => true })).toContain('Your changes are not in the SPI memory yet'));
  test('says nothing otherwise', () => expect(render('41')).not.toContain('not in the SPI memory'));
});

describe('after Copy Verilog', () => {
  const dialog = (isCopied: boolean) => renderToStaticMarkup(<PasteVerilogDialog fileName="program.hex" code="reg [7:0] x;" isCopied={isCopied} onClose={nothing} />);

  test('says that pasting is left', () => expect(dialog(true)).toContain('Now paste the code'));
  test('shows how to read a byte', () => expect(dialog(true)).toContain('program_mem[address]'));
  test('does not ask to copy what is copied', () => expect(dialog(true)).not.toContain('Select the code'));

  test('says how to copy by hand when the browser refused', () => expect(dialog(false)).toContain('Select the code below'));
});

describe('after Create VHDL memory package', () => {
  const dialog = (before: SavedPackage) => renderToStaticMarkup(<PastePackageDialog fileName="program.hex" before={before} onClose={nothing} />);

  describe.each(['use work.program_pkg.all;', 'signal program_mem : program_mem_t := PROGRAM_DATA;'])('the line %s', (line) => {
    test('is in the dialog', () => expect(dialog('none')).toContain(`<pre>${line}</pre>`));
    test('is in the package', () => expect(memoryPackage('program.hex', Uint8Array.of(0x41))).toContain(`--     ${line}\n`));
  });

  test.each([['none', 'is added to Files'], ['outdated', 'has the new bytes'], ['current', 'is already up to date']] as const)('a package that was %s: %s', (before, text) =>
    expect(dialog(before)).toContain(`program_pkg.vhd ${text}`));
});

test('its only size container is the header, as in the split editor', () => {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  expect(rules.filter(([, , body]) => /\bcontainer(-type)?\s*:/.test(body)).map(([, selector]) => selector.trim())).toEqual(['.wb-hexhead']);
});
