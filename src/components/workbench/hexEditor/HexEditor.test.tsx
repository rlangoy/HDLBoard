// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { VhdlFile } from '../files';
import { HexEditor } from './HexEditor';
import css from './HexEditor.css?raw';
import { HexHistories } from './hexHistories';
import { memoryPackage } from './memoryPackage';
import { PastePackageDialog, type SavedPackage } from './PastePackageDialog';
import { PasteVerilogDialog } from './PasteVerilogDialog';

const nothing = () => undefined;
const packageFile = (content: string): VhdlFile => ({ id: 'p', name: 'program_pkg.vhd', folder: 'vhdl', content });

function render(content: string, files: readonly VhdlFile[] = []): string {
  const file: VhdlFile = { id: 'm', name: 'program.hex', folder: 'memory', content };
  return renderToStaticMarkup(
    <HexEditor file={file} fileMenu={{ rows: [], onPick: nothing, onNewFile: nothing }} histories={new HexHistories()} packages={{ files, save: () => '' }} onChange={nothing} />,
  );
}

describe('the HEX editor', () => {
  test('counts every row for a screen reader, though it draws only those in view', () => {
    const html = render('41\n'.repeat(4096));
    expect(html).toContain('aria-rowcount="513"');
    expect(html.match(/role="gridcell"/g)?.length ?? 0).toBeLessThan(400);
  });

  test('says how large the memory is and what the byte means', () => {
    const html = render('41\n42\n');
    expect(html).toContain('RAW HEX · 2 bytes');
    expect(html).toContain('0x41 = 65 = 0100 0001');
  });

  test('offers to convert Intel HEX', () => {
    const html = render(':01000000BB44\n:00000001FF\n');
    expect(html).toContain('Convert to RAW HEX');
    expect(html).not.toContain('role="grid"');
  });

  test('shows the text of what it cannot read, and the line that is why', () => {
    const html = render('41\n// start\n42');
    expect(html).toContain('Line 2: comments');
    expect(html).toMatch(/<textarea[^>]*>41\n\/\/ start\n42/);
  });

  test('says when the package has old bytes, and only then', () => {
    expect(render('41', [packageFile(memoryPackage('program.hex', Uint8Array.of(0x40)))])).toContain('program_pkg.vhd is out of date');
    expect(render('41', [packageFile(memoryPackage('program.hex', Uint8Array.of(0x41)))])).not.toContain('out of date');
    expect(render('41', [packageFile('package program_pkg is')])).not.toContain('out of date');
  });
});

describe('after Copy Verilog', () => {
  const dialog = (isCopied: boolean) => renderToStaticMarkup(<PasteVerilogDialog fileName="program.hex" code="reg [7:0] x;" isCopied={isCopied} onClose={nothing} />);

  test('says that the code is copied, and that pasting is left', () => {
    expect(dialog(true)).toContain('Now paste the code');
    expect(dialog(true)).toContain('program_mem[address]');
    expect(dialog(true)).not.toContain('Select the code');
  });

  test('says how to copy by hand when the browser refused', () => expect(dialog(false)).toContain('Select the code below'));
});

describe('after Create VHDL memory package', () => {
  const dialog = (before: SavedPackage) => renderToStaticMarkup(<PastePackageDialog fileName="program.hex" before={before} onClose={nothing} />);

  test('shows the lines the package itself says to write', () => {
    const lines = ['use work.program_pkg.all;', 'signal program_mem : program_mem_t := PROGRAM_DATA;'];
    const generated = memoryPackage('program.hex', Uint8Array.of(0x41));
    for (const line of lines) {
      expect(dialog('none')).toContain(`<pre>${line}</pre>`);
      expect(generated).toContain(`--     ${line}\n`);
    }
  });

  test.each([['none', 'is added to Files'], ['outdated', 'has the new bytes'], ['current', 'is already up to date']] as const)('a package that was %s: %s', (before, text) =>
    expect(dialog(before)).toContain(`program_pkg.vhd ${text}`));
});

test('its only size container is the header, as in the split editor', () => {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  expect(rules.filter(([, , body]) => /\bcontainer(-type)?\s*:/.test(body)).map(([, selector]) => selector.trim())).toEqual(['.wb-hexhead']);
});
