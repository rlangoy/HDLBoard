// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * What "Create testbench" (docs/impl_split_screen.md § 4.6) starts a file with: a
 * testbench wired to its design, so a beginner starts from declared signals and a
 * complete port map, and writes only the test. When the design cannot be read that
 * far, or the testbench is to be in the other language, the empty testbench of
 * newFile.ts, with the design under test as a comment. Pure.
 */

import { baseName, newFileName, newFileNameError, testbenchContent, type NewFileLanguage } from '../newFile';
import type { AnalyzedUnit, FileAnalysis } from '../tbDetect/types';
import type { VhdlFile } from '../files';
import { readVerilogInterface } from './verilogInterface';
import { verilogTestbench } from './verilogTestbench';
import { readVhdlInterface } from './vhdlInterface';
import { vhdlTestbench } from './vhdlTestbench';

/** The design file a testbench is created for. */
export interface TestbenchDesign {
  readonly fileName: string;
  /** The testbench detector's reading of its current content, if it has one. */
  readonly analysis: FileAnalysis | undefined;
}

/** A testbench is written in its design's language, so it can map the design's ports. */
export function testbenchLanguage(design: Pick<VhdlFile, 'folder'>): NewFileLanguage {
  return design.folder === 'verilog' ? 'verilog' : 'vhdl';
}

/** `<stem>_tb`: the name a testbench gets (not `tb_<stem>`, a prefix fileNameRules.ts reserves). */
export function suggestedTestbenchName(design: Pick<VhdlFile, 'name'>): string {
  return `${baseName(design.name)}_tb`;
}

/**
 * The file name Create testbench can use without asking: `<stem>_tb` with the language's
 * extension, or `undefined` when that name is taken or not legal, and the student must choose.
 */
export function freeTestbenchFileName(design: Pick<VhdlFile, 'name' | 'folder'>, existingNames: readonly string[]): string | undefined {
  const name = suggestedTestbenchName(design);
  const language = testbenchLanguage(design);
  return newFileNameError(name, language, existingNames) === undefined ? newFileName(name, language) : undefined;
}

export function testbenchFor(input: string, language: NewFileLanguage, design: TestbenchDesign): string {
  const unit = design.analysis && designUnderTest(design.analysis);
  if (design.analysis === undefined || unit === undefined) return testbenchContent(input, language, baseName(design.fileName));
  const wired = design.analysis.language === language ? wiredTestbench(baseName(input), design.analysis, unit.name) : undefined;
  return wired ?? testbenchContent(input, language, unit.name);
}

/** The unit to test: the file's first design unit, or its first unit when the detector sees only testbenches. */
function designUnderTest(file: FileAnalysis): AnalyzedUnit | undefined {
  return file.units.find((unit) => unit.role === 'rtl') ?? file.units[0];
}

function wiredTestbench(testbench: string, file: FileAnalysis, unitName: string): string | undefined {
  if (file.language === 'vhdl') {
    const design = readVhdlInterface(file.content, unitName);
    return design && vhdlTestbench(testbench, design);
  }
  const design = readVerilogInterface(file.content, unitName);
  return design && verilogTestbench(testbench, design);
}
