// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * Lint rules for *new* frontend code: the same Clean Code limits as the backend's
 * (server/eslint.config.js; docs/Verilog_implementation_plan.md § 6.3) – small
 * functions, few parameters, low complexity, honest types – applied to the folders
 * listed here, without reformatting code that already ships.
 *
 * Add a folder to NEW_CODE when a new feature gets one; do not add old files to it.
 * An `eslint-disable` needs a comment saying why. The goal is zero.
 */

import tseslint from 'typescript-eslint';

const NEW_CODE = [
  // The HEX editor and memory files (docs/impl_hex_editor.md).
  'src/components/workbench/hexEditor/**/*.ts',
  'src/components/workbench/hexEditor/**/*.tsx',
  // The SPI memory (docs/impl_spi_memory.md).
  'src/components/workbench/useModal.ts',
  'src/components/workbench/spi/**/*.ts',
  'src/components/workbench/spi/**/*.tsx',
  'src/project/pinName.ts',
  'src/project/spiMemorySettings.ts',
  'src/project/spiMemorySettings.test.ts',
  // Advice on beginners' mistakes in Verilog (docs/impl_verilog_beginner_mistakes.md).
  'src/components/workbench/verilogMistakes/**/*.ts',
  // The values at a runtime error, in a tooltip (docs/impl_values_at_error.md § 5).
  'src/components/workbench/stoppedValues/**/*.ts',
  'src/components/workbench/stoppedValues/**/*.tsx',
  'src/components/waveform/**/*.ts',
  'src/components/waveform/**/*.tsx',
  // The waveform view saved in the project file (docs/imp_wave_rearange.md § 11).
  'src/project/waveViews.ts',
  'src/components/workbench/useProjectWaveViews.ts',
  // Configurable board port names (docs/board_io_config_spec.md).
  'src/boards/**/*.ts',
  'src/components/workbench/useBoards.ts',
  'src/components/workbench/useBoardChange.ts',
  'src/components/workbench/BoardChangeDialog.tsx',
  'src/components/workbench/BoardIoPanel.tsx',
  'src/components/workbench/GroupedIoPanel.tsx',
  'src/components/workbench/GroupedIoPanel.test.tsx',
  'src/components/workbench/BoardSetting.tsx',
  'src/components/workbench/BoardSettingsPage.tsx',
  'src/components/workbench/PaneDivider.tsx',
  'src/components/workbench/BoardSettingsPage.test.tsx',
  'src/components/workbench/boardEditor/**/*.ts',
  'src/components/workbench/boardEditor/**/*.tsx',
  'src/components/workbench/boardText.ts',
  'src/components/workbench/helpSignals.ts',
  'src/components/workbench/regExpText.ts',
  'src/components/workbench/boardUi.test.ts',
  // Board shapes (docs/board_io_v2_spec.md).
  'src/components/workbench/useBoardIo.ts',
  'src/components/workbench/BoardResourceLinks.tsx',
  'src/components/workbench/ExternalLink.tsx',
  'src/components/workbench/BoardIoPanel.test.tsx',
  'src/components/Pushbuttons/PushbuttonCross.tsx',
  'src/components/Pushbuttons/ResetButton.tsx',
  'src/components/Pushbuttons/levels.ts',
  'src/components/workbench/RemoveFilesDialog.tsx',
  // Quick Fix for a missing package (`use ieee.numeric_std.all;`).
  'src/components/workbench/vhdlPackages.ts',
  'src/components/workbench/useClauseFix.ts',
  'src/components/workbench/useClauseFix.test.ts',
  'src/components/workbench/useQuickFix.ts',
  'src/components/workbench/extraRows.ts',
  'src/components/workbench/extraRows.test.ts',
  'src/components/workbench/ExtraRowLine.tsx',
  'src/components/workbench/useEditorWidth.ts',
  'src/components/workbench/useExtraRowClicks.ts',
  'src/components/workbench/symbols/textMetrics.ts',
  // Bouncy pushbuttons (contact bounce as timed STIM steps).
  'src/components/Pushbuttons/bounce.ts',
  'src/components/Pushbuttons/bounce.test.ts',
  'src/components/workbench/bouncyButtons.ts',
  'src/components/workbench/bouncyButtons.test.ts',
  // Settings › Pushbuttons and the start-up defaults in settings.json.
  'src/components/workbench/appDefaults.ts',
  'src/components/workbench/appDefaults.test.ts',
  'src/components/workbench/useBouncyOption.ts',
  'src/components/workbench/useBouncyOption.test.ts',
  // Settings › Updates: the update check, the header's bell and About › Updates.
  'src/components/workbench/releaseVersion.ts',
  'src/components/workbench/releaseVersion.test.ts',
  'src/components/workbench/latestRelease.ts',
  'src/components/workbench/latestRelease.test.ts',
  'src/components/workbench/useUpdateCheck.ts',
  'src/components/workbench/useUpdateCheck.test.ts',
  'src/components/workbench/UpdateBell.tsx',
  'src/components/workbench/UpdateBell.test.tsx',
  'src/components/workbench/storedChoice.ts',
  'src/components/workbench/errorText.ts',
  'src/components/workbench/codeMarkup.ts',
  // Unknown entity Quick Fix, duplicate architectures and the Paste architecture dialog.
  'src/components/workbench/entityNameFix.ts',
  'src/components/workbench/entityNameFix.test.ts',
  'src/components/workbench/vhdlUnits.ts',
  'src/components/workbench/vhdlUnits.test.ts',
  'src/components/workbench/duplicateArchitectures.ts',
  'src/components/workbench/duplicateArchitectures.test.ts',
  'src/components/workbench/pastedArchitecture.ts',
  'src/components/workbench/pastedArchitecture.test.ts',
  'src/components/workbench/pasteText.ts',
  'src/components/workbench/PasteArchitectureDialog.tsx',
  'src/components/workbench/PasteArchitectureDialog.test.tsx',
  'src/components/workbench/usePastedArchitecture.ts',
  'src/components/workbench/quickFix.test.tsx',
  'src/components/workbench/quickFix.testSupport.ts',
  // Arranging the Board panels by dragging (docs/imp_rearrange_board_io.md).
  'src/project/panelOrder.ts',
  'src/project/panelOrder.test.ts',
  'src/components/workbench/boardArrangement.ts',
  'src/components/workbench/boardArrangement.test.ts',
  'src/components/workbench/usePanelDrag.ts',
  'src/components/dragGesture.ts',
  // Theme profiles and switching (docs/HDLBoard_Black_Theme_Spec.md).
  'src/theme/**/*.ts',
  'src/theme/**/*.tsx',
  // The Settings page with a sidebar (issue #42).
  'src/components/workbench/settings/**/*.ts',
  'src/components/workbench/settings/**/*.tsx',
  'src/components/workbench/paneFolds.ts',
  'src/components/workbench/paneFolds.test.ts',
  // The page frame Settings and Projects share, and the Projects page (issue #44).
  'src/components/workbench/page/**/*.tsx',
  'src/components/workbench/projects/**/*.ts',
  'src/components/workbench/projects/**/*.tsx',
  // Compiler options in the project file (issue #37).
  'src/project/compilerOptions.ts',
  'src/project/compilerOptions.test.ts',
  // A session per run: page-wide waveform run numbers.
  'src/components/workbench/waveRunNumbers.ts',
  'src/components/workbench/waveRunNumbers.test.ts',
  // Beginner Verilog advice uses the same presentation as the VHDL diagnostics.
  'src/components/workbench/icarusMessageAdvice.ts',
  'src/components/workbench/icarusSyntaxAdvice.ts',
  'src/components/workbench/icarusSyntaxAdvice.test.ts',
  'src/components/workbench/icarusNovice.test.ts',
  'src/components/workbench/verilogModuleLookup.ts',
  'src/components/workbench/verilogModuleLookup.test.ts',
  'src/components/workbench/verilogDirectives.ts',
  // The type of an assigned value, and the conversions it needs (typeAdvice.ts).
  'src/components/workbench/typeFamilies.ts',
  'src/components/workbench/vhdlOperations.ts',
  'src/components/workbench/vhdlOperations.test.ts',
  'src/components/workbench/operationTypes.ts',
  'src/components/workbench/operationTypes.test.ts',
  'src/components/workbench/valueRewrite.ts',
  'src/components/workbench/assignmentFix.ts',
  'src/components/workbench/vectorFit.ts',
  'src/components/workbench/vectorFit.test.ts',
  'src/components/workbench/assignmentValue.ts',
  'src/components/workbench/assignmentValue.test.ts',
  'src/components/workbench/statementText.ts',
  // An argument with other bits than its parameter or port (§ 1.11).
  'src/components/workbench/callArguments.ts',
  'src/components/workbench/callArguments.test.ts',
  'src/components/workbench/formalLookup.ts',
  'src/components/workbench/argumentAdvice.ts',
  'src/components/workbench/argumentAdvice.test.ts',
  // And of another type (§ 1.12).
  'src/components/workbench/argumentErrors.ts',
  'src/components/workbench/argumentTypeAdvice.ts',
  'src/components/workbench/argumentTypeAdvice.test.ts',
  'src/components/workbench/knownArgument.ts',
  'src/components/workbench/valueConversion.ts',
  'src/components/workbench/operationFix.test.ts',
  // One side of an operator of another type, wherever it is (operandAdvice.ts).
  'src/components/workbench/operandAdvice.ts',
  'src/components/workbench/operandAdvice.test.ts',
  // Vectors and single bits mixed in logical operators and comparisons (§ 1.13).
  'src/components/workbench/logicWidthAdvice.ts',
  'src/components/workbench/logicWidthAdvice.test.ts',
  // A calculation with vectors of bits, converted with numeric_std (§ 1.14, § 1.15).
  'src/components/workbench/vectorCalculationAdvice.ts',
  'src/components/workbench/vectorCalculationAdvice.test.ts',
  // Simulation-only code in designs: the design check (docs/impl_sim_only_warnings.md).
  'src/components/workbench/simOnly/**/*.ts',
  'src/components/workbench/simOnly/**/*.tsx',
  // Suggesting the Top-File at Start and in the pane header.
  'src/components/workbench/topFileSuggestion.ts',
  'src/components/workbench/topFileSuggestion.test.ts',
  'src/components/workbench/topFileText.ts',
  'src/components/workbench/TopFileDialog.tsx',
  'src/components/workbench/TopFileDialog.test.tsx',
  'src/components/workbench/TopFileChip.tsx',
  'src/components/workbench/useTopFileHint.ts',
  'src/components/workbench/useTopFileHint.test.ts',
  'src/components/workbench/useTopFileSuggestion.tsx',
  'src/components/workbench/useTopFileSuggestion.test.ts',
  'src/components/workbench/verilogDirectiveScan.ts',
  'src/components/workbench/verilogDirectiveScan.test.ts',
  'src/components/workbench/useStoredSwitch.ts',
  // Completing a component declaration from the project's entities (docs/impl_component_completion.md).
  'src/components/workbench/componentCompletion/**/*.ts',
  'src/components/workbench/codeCompletion/**/*.ts',
  'src/components/workbench/codeCompletion/**/*.tsx',
  'src/components/workbench/textCache.ts',
  'src/components/workbench/textLines.ts',
  // Completing a Verilog instance (docs/impl_verilog_instance_completion.md).
  'src/components/workbench/instanceCompletion/**/*.ts',
  'src/components/workbench/linePlace.ts',
  // Completing a port map, and choosing what its ports are connected to (docs/impl_portmap_completion.md).
  'src/components/workbench/portMapCompletion/**/*.ts',
  // Bracket matching in the code editor (docs/impl_bracket_matching.md).
  'src/components/workbench/brackets/**/*.ts',
  'src/components/workbench/brackets/**/*.tsx',
  'src/components/workbench/symbols/decorateLine.ts',
  'src/components/workbench/vhdlEntityInterface.ts',
  'src/components/workbench/vhdlEntityInterface.test.ts',
  // Create testbench asks which design in a file of several (docs/impl_testbench_unit_choice.md).
  'src/components/workbench/testbenchCreation/**/*.ts',
  'src/components/workbench/testbenchCreation/**/*.tsx',
];

const MAX_FUNCTION_LINES = 40;
const MAX_PARAMETERS = 3;
const MAX_COMPLEXITY = 8;
const MAX_NESTING_DEPTH = 3;

export default tseslint.config(
  {
    files: NEW_CODE,
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      'max-lines-per-function': ['error', { max: MAX_FUNCTION_LINES, skipBlankLines: true, skipComments: true }],
      'max-params': ['error', MAX_PARAMETERS],
      complexity: ['error', MAX_COMPLEXITY],
      'max-depth': ['error', MAX_NESTING_DEPTH],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-magic-numbers': ['warn', { ignore: [-1, 0, 1, 2], ignoreArrayIndexes: true, enforceConst: true }],
    },
  },
  {
    // A test suite's `describe` callback is a list of cases, and its expected values are the test data.
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.testSupport.ts'],
    // TypeScript, wherever the test is: without the parser, `eslint src` fails on every
    // test file outside NEW_CODE (no rules apply to those; this block only turns rules off).
    languageOptions: { parser: tseslint.parser },
    rules: { 'max-lines-per-function': 'off', 'no-magic-numbers': 'off' },
  },
);
