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
import { findUnit, unitKey } from '../tbDetect';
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
  /** The unit the student chose to test, when the file has more than one; else its first design unit. */
  readonly unitName?: string;
}

/** A testbench is written in its design's language, so it can map the design's ports. */
export function testbenchLanguage(design: Pick<VhdlFile, 'folder'>): NewFileLanguage {
  return design.folder === 'verilog' ? 'verilog' : 'vhdl';
}

/**
 * `<stem>_tb`: the name a testbench gets (not `tb_<stem>`, a prefix fileNameRules.ts reserves);
 * `<unit>_tb` for a unit the student chose among several, so each one gets its own.
 */
export function suggestedTestbenchName(design: Pick<VhdlFile, 'name'>, unitName?: string): string {
  return `${unitName ?? baseName(design.name)}_tb`;
}

/**
 * The file name Create testbench can use without asking: the suggested name with the language's
 * extension, or `undefined` when that name is taken or not legal, and the student must choose.
 */
export function freeTestbenchFileName(
  design: Pick<VhdlFile, 'name' | 'folder'>,
  existingNames: readonly string[],
  unitName?: string,
): string | undefined {
  const name = suggestedTestbenchName(design, unitName);
  const language = testbenchLanguage(design);
  return newFileNameError(name, language, existingNames) === undefined ? newFileName(name, language) : undefined;
}

/**
 * The testbench's text. A unit the student chose that the file no longer declares gets the
 * empty testbench naming it, never a testbench wired to another unit.
 */
export function testbenchFor(input: string, language: NewFileLanguage, design: TestbenchDesign): string {
  const unit = design.analysis && designUnderTest(design.analysis, design.unitName);
  const dutName = unit?.name ?? design.unitName ?? baseName(design.fileName);
  if (design.analysis === undefined || unit === undefined) return testbenchContent(input, language, dutName);
  const wired = design.analysis.language === language ? wiredTestbench(baseName(input), design.analysis, unit.name) : undefined;
  return wired ?? testbenchContent(input, language, unit.name);
}

/**
 * The units a testbench can be made for, in file order: the design units, and any other unit
 * with ports (a design the detector misreads). Every unit when there is neither. A name
 * declared twice counts once.
 */
export function designUnitsOf(file: FileAnalysis): readonly AnalyzedUnit[] {
  const testable = file.units.filter((unit) => unit.role === 'rtl' || unit.hasPorts);
  const candidates = testable.length > 0 ? testable : file.units;
  const keys = candidates.map((unit) => unitKey(file.language, unit.name));
  return candidates.filter((_, i) => keys.indexOf(keys[i]) === i);
}

/** The candidate named `unitName`, by the language's case rules, if the file still declares it. */
export function findDesignUnit(file: FileAnalysis, unitName: string | null | undefined): AnalyzedUnit | undefined {
  if (unitName === null || unitName === undefined) return undefined;
  const key = unitKey(file.language, unitName);
  return designUnitsOf(file).find((unit) => unitKey(file.language, unit.name) === key);
}

/**
 * The unit to test when nobody chose: the file's first design unit, else its first candidate
 * (the one unit with ports, say, after a portless testbench: the only one a testbench can wire).
 */
export function defaultDesignUnit(file: FileAnalysis): AnalyzedUnit | undefined {
  return file.units.find((unit) => unit.role === 'rtl') ?? designUnitsOf(file)[0];
}

/** The unit to test: the one the student chose while the file declares it (none if it is gone), else the default. */
function designUnderTest(file: FileAnalysis, unitName: string | undefined): AnalyzedUnit | undefined {
  return unitName === undefined ? defaultDesignUnit(file) : findUnit(file, unitName);
}

function wiredTestbench(testbench: string, file: FileAnalysis, unitName: string): string | undefined {
  if (file.language === 'vhdl') {
    const design = readVhdlInterface(file.content, unitName);
    return design && vhdlTestbench(testbench, design);
  }
  const design = readVerilogInterface(file.content, unitName);
  return design && verilogTestbench(testbench, design);
}
