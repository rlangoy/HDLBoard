// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/* ------------------------------------------------------------------ *
 * The Examples pane's catalogue: one card per example and language,
 * each naming the built-in files (files.ts) it copies into the project.
 * The built-in files themselves are never edited — opening an example
 * adds a copy to the Files panel, and that copy is what the student edits.
 * The copy is in the active board's port names: translateFromDefault for the boards
 * of the Default shape; for Basys 3, Nexys A7 and DE10-Lite, the files stored in
 * boardExamples/<board id>/, which declare only the ports they use.
 * ------------------------------------------------------------------ */

import { languageOfName } from './fileKinds';
import { EXAMPLE_FILES, STARTER_FILES, type VhdlFile } from './files';
import { boardTopName, generateBoardTop } from '../../boards/boardTop';
import { translateFromDefault, type Translation } from '../../boards/renamePorts';
import { DEFAULT_BOARD } from '../../boards/boardCatalog';
import { isDefaultShape } from '../../boards/shapeChange';
import type { BoardDefinition } from '../../boards/types';
import type { SavedWaveSignal } from '../../project/types';

export type ExampleLanguage = 'vhdl' | 'verilog';

export const EXAMPLE_LANGUAGES: readonly ExampleLanguage[] = ['vhdl', 'verilog'];

export const LANGUAGE_LABEL: Record<ExampleLanguage, string> = { vhdl: 'VHDL', verilog: 'Verilog' };

export interface Example {
  id: string;
  /** The catalogue entry the card belongs to, the same in both languages. */
  key: string;
  title: string;
  description: string;
  language: ExampleLanguage;
  /** The design drives the 7-segment displays: left out for the boards whose examples are written without them. */
  usesHex: boolean;
  /** A design or a testbench — picks the card's dot colour, as the editor's pane roles do. */
  role: 'design' | 'testbench';
  /** EXAMPLE_FILES ids. The first is the one opened in the editor; the rest come along so it runs (a testbench's design). */
  fileIds: readonly string[];
  /** An example SIM-only on purpose: what it teaches, shown on its card. */
  lesson?: string;
  /** The design talks to the RS232 terminal: opening it turns the terminal on (docs/impl_rs232_terminal.md § 12). */
  usesTerminal: boolean;
  /** The design uses the SPI memory: opening it turns the panel on (docs/impl_spi_memory.md § 8). */
  usesSpiMemory: boolean;
  /** The switches and the LEDs hold a byte each: opening it sets their panels to Group by 8 and Hex. */
  showsHexBytes: boolean;
  /** A testbench's waveform as it opens the first time: the signals shown, in their order. */
  waveView?: ExampleWaveView;
}

export interface ExampleWaveView {
  /** Names as the Verilog code writes them, the same on every board. */
  readonly testbench: string;
  readonly signals: readonly SavedWaveSignal[];
}

/** One catalogue entry, written once for both languages. */
interface ExampleEntry {
  key: string;
  title: string;
  description: string;
  usesHex?: boolean;
  usesTerminal?: boolean;
  usesSpiMemory?: boolean;
  showsHexBytes?: boolean;
  waveView?: ExampleWaveView;
  role: Example['role'];
  lesson?: string;
  /** EXAMPLE_FILES ids in each language, the file to open first. */
  files: Record<ExampleLanguage, readonly string[]>;
}

const CATALOGUE: readonly ExampleEntry[] = [
  {
    key: 'de1_soc',
    title: 'Board Top Level',
    description: "The board's top-level interface, with the switches wired to the LEDs.",
    role: 'design',
    files: { vhdl: ['de1_soc'], verilog: ['de1_soc_v'] },
  },
  {
    key: 'blink',
    title: 'Blink LED',
    description: 'Simple blinking LED example using a counter.',
    role: 'design',
    files: { vhdl: ['blink_test'], verilog: ['blink_test_v'] },
  },
  {
    key: 'key_counter',
    title: 'Key Counter to LED',
    description: 'Counts key presses and displays the count on the LEDs.',
    role: 'design',
    files: { vhdl: ['key_counter_2_led'], verilog: ['key_counter_2_led_v'] },
  },
  {
    key: 'key_counter_two_clocks',
    title: 'Key Counter, Two Clocks',
    description: 'KEY0 counts up, KEY1 counts down, with two clock edges in one process.',
    lesson: 'Synthesis error, on purpose: a register has one clock. It runs in the simulator, but no FPGA can build it.',
    role: 'design',
    files: { vhdl: ['key_counter_two_clocks'], verilog: ['key_counter_two_clocks_v'] },
  },
  {
    key: 'key_counter_7seg',
    title: 'Key Counter to 7-Segment',
    description: 'Press KEY0 to count up on the 7-segment displays (00-99); KEY1 resets.',
    usesHex: true,
    role: 'design',
    files: { vhdl: ['key_counter_7seg'], verilog: ['key_counter_7seg_v'] },
  },
  {
    key: 'rom_to_leds',
    title: 'ROM to LEDs',
    description: 'Shows the bytes of a memory file, pattern.hex, on the LEDs; the switches choose the address. Open pattern.hex to change them.',
    role: 'design',
    files: { vhdl: ['rom_to_leds', 'pattern_hex', 'pattern_pkg'], verilog: ['rom_to_leds_v', 'pattern_hex'] },
  },
  {
    key: 'key_uart_tx',
    title: 'Key to UART Tx',
    description: "Press KEY0 to send 'A' and KEY1 to send 'B' over RS-232 (8N1, 115200 baud) on UART_TXD; they appear in the RS232 terminal, which opening this example turns on.",
    usesTerminal: true,
    role: 'design',
    files: {
      vhdl: ['key_uart_tx', 'uart_tx', 'uart_tx_tb'],
      verilog: ['key_uart_tx_v', 'uart_tx_v', 'uart_tx_tb_v'],
    },
  },
  {
    key: 'uart_tx_tb',
    title: 'UART Tx Testbench',
    description: "Sends 'A' once and shows the RS-232 frame and the transmitter's states in the waveform. Copies UART_Tx too.",
    role: 'testbench',
    files: { vhdl: ['uart_tx_tb', 'uart_tx'], verilog: ['uart_tx_tb_v', 'uart_tx_v'] },
  },
  {
    key: 'uart_rx_leds',
    title: 'UART Rx to LEDs',
    description: 'Each byte sent from the RS232 terminal (opening this example turns it on) arrives on UART_RXD and shows on LEDR7..LEDR0; LEDR9 toggles at every byte, LEDR8 lights on a framing error. Copies UART_Rx too.',
    usesTerminal: true,
    role: 'design',
    files: {
      vhdl: ['uart_rx_leds', 'uart_rx', 'uart_rx_tb'],
      verilog: ['uart_rx_leds_v', 'uart_rx_v', 'uart_rx_tb_v'],
    },
  },
  {
    key: 'uart_rx_tb',
    title: 'UART Rx Testbench',
    description: "Sends 'A', then a frame with a stop bit of 0, and shows the receiver's states, Valid and FrameError in the waveform. Copies UART_Rx too.",
    role: 'testbench',
    files: { vhdl: ['uart_rx_tb', 'uart_rx'], verilog: ['uart_rx_tb_v', 'uart_rx_v'] },
  },
  {
    key: 'spi_memory',
    title: 'SPI Memory',
    description: 'KEY0 reads a byte from the SPI memory, or writes the byte on the switches when SW8 is on. The LEDs show the byte in hex, and the address goes to the next one; KEY1 goes back to address 00. The first bytes come from spi_data.hex; opening this example turns the memory on and fills it if it is empty.',
    usesSpiMemory: true,
    showsHexBytes: true,
    role: 'design',
    files: {
      vhdl: ['spi_memory', 'spi_data_hex'],
      verilog: ['spi_memory_v', 'spi_data_hex'],
    },
  },
  {
    key: 'spi_memory_tb',
    title: 'SPI Memory Testbench',
    description: 'Shows the letters and the SPI signals in the waveform when the SPI Memory design reads HELLO and writes a ! after it. The memory is the one in the SPI Memory panel, which then shows HELLO!; opening this example turns the panel on and fills it from spi_hello.hex. Copies spiMemory too.',
    usesSpiMemory: true,
    waveView: {
      testbench: 'spiMemory_tb',
      signals: [
        { path: 'data', showAs: 'ascii' }, { path: 'SPI_CS_N' }, { path: 'SPI_SCK' }, { path: 'SPI_MOSI' }, { path: 'SPI_MISO' },
      ],
    },
    role: 'testbench',
    files: {
      vhdl: ['spi_memory_tb', 'spi_memory', 'spi_hello_hex'],
      verilog: ['spi_memory_tb_v', 'spi_memory_v', 'spi_hello_hex'],
    },
  },
  {
    key: 'and_gate',
    title: 'AND Gate',
    description: 'Basic AND gate implementation.',
    role: 'design',
    files: { vhdl: ['and_gate'], verilog: ['and_gate_v'] },
  },
  {
    key: 'and_gate_tb',
    title: 'AND Gate Testbench',
    description: 'Self-checking testbench for the AND gate. Copies the AND gate too.',
    role: 'testbench',
    files: { vhdl: ['and_gate_tb', 'and_gate'], verilog: ['and_gate_tb_v', 'and_gate_v'] },
  },
  {
    key: 'and_gate_truthtable_tb',
    title: 'AND Gate Truth Table Testbench',
    description: 'Tests the AND gate and prints its truth table. Copies the AND gate too.',
    role: 'testbench',
    files: {
      vhdl: ['and_gate_truthtable_tb', 'and_gate'],
      verilog: ['and_gate_truthtable_tb_v', 'and_gate_v'],
    },
  },
];

/** One card per catalogue entry and language. */
export const EXAMPLES: readonly Example[] = CATALOGUE.flatMap(({ key, files, usesHex = false, usesTerminal = false, usesSpiMemory = false, showsHexBytes = false, ...text }) =>
  EXAMPLE_LANGUAGES.map((language) => ({ ...text, key, usesHex, usesTerminal, usesSpiMemory, showsHexBytes, id: `${key}_${language}`, language, fileIds: files[language] })),
);

/**
 * The examples written out per board, in boardExamples/<board id>/<vhdl|verilog>/. A board
 * of the Default shape has no folder: its examples are the built-in files, renamed. The
 * other boards' files are written in the board's own names and declare only the ports they
 * use. A file the folder lacks (the AND gate, the UART transmitter) names no board port and
 * is the built-in one. Display examples are offered only when a board has its own file.
 */
const BOARD_SOURCES: Record<string, string> = import.meta.glob('./boardExamples/*/*/*', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Each board's own files by board id, under the id of the built-in file each one replaces. */
const BOARD_EXAMPLE_FILES: ReadonlyMap<string, ReadonlyMap<string, VhdlFile>> = (() => {
  const boards = new Map<string, Map<string, VhdlFile>>();
  for (const [path, content] of Object.entries(BOARD_SOURCES)) {
    const [, boardId, folder, name] = /boardExamples\/([^/]+)\/(vhdl|verilog)\/([^/]+)$/.exec(path) ?? [];
    if (boardId === undefined) throw new Error(`Unexpected board example path "${path}"`);
    const builtIn = EXAMPLE_FILES.find((f) => f.folder === folder && f.name.toLowerCase() === name.toLowerCase());
    // The one file with no built-in twin is the board's own top level.
    const id = builtIn?.id ?? (folder === 'vhdl' ? 'de1_soc' : 'de1_soc_v');
    boards.set(boardId, (boards.get(boardId) ?? new Map()).set(id, { id, name, folder: folder as VhdlFile['folder'], content }));
  }
  return boards;
})();

/** What a board's card says where the built-in text names a key or an LED of another board. */
const BOARD_DESCRIPTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  basys3: {
    key_counter_7seg: 'Press btnC to count up on the 7-segment displays (00-99); btnU resets.',
    key_counter_two_clocks: 'btnU counts up, btnD counts down, with two clock edges in one process.',
    key_uart_tx: "Press btnC to send 'A' and btnU to send 'B' over RS-232 (8N1, 115200 baud) on UART_TXD; they appear in the RS232 terminal, which opening this example turns on.",
    spi_memory: 'btnC reads a byte from the SPI memory, or writes the byte on the switches when sw8 is on. The LEDs show the byte in hex, and the address goes to the next one; btnU goes back to address 00. The first bytes come from spi_data.hex; opening this example turns the memory on and fills it if it is empty.',
    uart_rx_leds: 'Each byte sent from the RS232 terminal (opening this example turns it on) arrives on UART_RXD and shows on led7..led0; led9 toggles at every byte, led8 lights on a framing error. Copies UART_Rx too.',
  },
  'nexys-a7': {
    key_counter_7seg: 'Press BTNC to count up on the 7-segment displays (00-99); BTNU resets.',
    key_counter_two_clocks: 'BTNU counts up, BTND counts down, with two clock edges in one process.',
    key_uart_tx: "Press BTNC to send 'A' and BTNU to send 'B' over RS-232 (8N1, 115200 baud) on UART_TXD; they appear in the RS232 terminal, which opening this example turns on.",
    spi_memory: 'BTNC reads a byte from the SPI memory, or writes the byte on the switches when SW8 is on. The LEDs show the byte in hex, and the address goes to the next one; BTNU goes back to address 00. The first bytes come from spi_data.hex; opening this example turns the memory on and fills it if it is empty.',
    uart_rx_leds: 'Each byte sent from the RS232 terminal (opening this example turns it on) arrives on UART_RXD and shows on LED7..LED0; LED9 toggles at every byte, LED8 lights on a framing error. Copies UART_Rx too.',
  },
};

/** The board has files of its own (Basys 3, Nexys A7, DE10-Lite) rather than the renamed built-in ones. */
function writtenForBoard(board: BoardDefinition): boolean {
  return !isDefaultShape(board.ports) && BOARD_EXAMPLE_FILES.has(board.id);
}

/** The board is offered examples at all: those of the Default shape, or its own. */
export function hasExamples(board: BoardDefinition): boolean {
  return isDefaultShape(board.ports) || writtenForBoard(board);
}

/** Display examples need a board-specific file for the selected language. */
export function examplesFor(board: BoardDefinition): readonly Example[] {
  if (isDefaultShape(board.ports)) return EXAMPLES;
  if (!writtenForBoard(board)) return [];
  const descriptions = BOARD_DESCRIPTIONS[board.id] ?? {};
  const files = BOARD_EXAMPLE_FILES.get(board.id);
  return EXAMPLES.filter((e) => !e.usesHex || e.fileIds.every((id) => files?.has(id)))
    .map((e) => ({ ...e, description: descriptions[e.key] ?? e.description }));
}

/** The built-in file an example names. The catalogue is fixed (and tested), so a missing id is a bug. */
function exampleFile(id: string, board: BoardDefinition = DEFAULT_BOARD): VhdlFile {
  const own = writtenForBoard(board) ? BOARD_EXAMPLE_FILES.get(board.id)?.get(id) : undefined;
  const file = own ?? EXAMPLE_FILES.find((f) => f.id === id);
  if (!file) throw new Error(`No built-in file "${id}"`);
  return file;
}

/** Everything a search matches against: title, description, language and file names. */
function searchText(example: Example, board: BoardDefinition): string {
  const fileNames = example.fileIds.map((id) => exampleFile(id, board).name);
  return [example.title, example.description, LANGUAGE_LABEL[example.language], ...fileNames].join(' ').toLowerCase();
}

/** The examples in one of `languages` whose search text (file names as `board` has them) contains every word of `query`. */
export function filterExamples(
  examples: readonly Example[],
  query: string,
  languages: ReadonlySet<ExampleLanguage> = new Set(EXAMPLE_LANGUAGES),
  board: BoardDefinition = DEFAULT_BOARD,
): readonly Example[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return examples.filter(
    (example) => languages.has(example.language) && words.every((word) => searchText(example, board).includes(word)),
  );
}

export interface ExampleCopy {
  /** Copies to append to the project — only files whose name it does not already have. */
  added: VhdlFile[];
  /** Names left alone because the project already has a file by that name. */
  kept: string[];
  /** The project file to open: the new copy of the first file, or the existing one it matched. */
  openId: string;
  /**
   * What each added file is for, by its name: the description of the example card the file
   * opens itself (the AND gate a testbench brings along is described as the AND gate), else
   * the opened example's. Goes into the project's file list.
   */
  descriptions: Record<string, string>;
  /** Copies still in the Default names, because the board's names clash with names they use. */
  untranslated: UntranslatedFile[];
}

/** A copied file that could not be put in the board's names, and why. */
export interface UntranslatedFile {
  readonly name: string;
  readonly reasons: readonly string[];
}

/** A built-in file in `board`'s port names, or as written when they clash with its own names. */
function onBoard(source: VhdlFile, board: BoardDefinition): Translation {
  if (writtenForBoard(board)) return { text: source.content };
  const language = languageOfName(source.name);
  return language === undefined ? { text: source.content } : translateFromDefault(source.content, language, board);
}

/** The example's files as a copy on `board` would have them: the board's own, or the built-in ones in its names. */
export function exampleSources(example: Example, board: BoardDefinition): VhdlFile[] {
  return example.fileIds.map((id) => {
    const source = exampleFile(id, board);
    return { ...source, content: onBoard(source, board).text };
  });
}

/**
 * The files a fresh workspace starts with, in `board`'s port names. One whose names clash
 * with the board's stays in the Default names; the run's mismatch hint then offers the way out.
 * A board of another shape gets its generated top instead, under the same ids, named
 * after the board (`Nexys_A7.vhdl`, `Nexys_A7.v`) as the entity or module in it (§ 5.4).
 */
export function starterFilesFor(board: BoardDefinition): VhdlFile[] {
  if (!isDefaultShape(board.ports)) return STARTER_FILES.map((file) => generatedStarter(file, board));
  return STARTER_FILES.map((file) => ({ ...file, content: onBoard(file, board).text }));
}

/** A starter file as `board`'s generated top, in the file's language. */
function generatedStarter(file: VhdlFile, board: BoardDefinition): VhdlFile {
  const language = languageOfName(file.name) ?? 'vhdl';
  const name = boardTopName(board);
  return { ...file, name: `${name}${file.name.slice(file.name.lastIndexOf('.'))}`, content: generateBoardTop(board, language, name) };
}

/** The description of the example `fileId` is the first file of, else of `example`, which it came with. */
function descriptionOf(fileId: string, example: Example, board: BoardDefinition): string {
  return (examplesFor(board).find((other) => other.fileIds[0] === fileId) ?? example).description;
}

/**
 * What opening `example` does to `files`: each of its files is copied in under
 * a fresh id (`newId`), unless a file of the same name (ignoring case) is already
 * there — that one is kept untouched, so a student's edits are never overwritten.
 * Each copy is written in `board`'s port names.
 */
export function copyExample(example: Example, files: readonly VhdlFile[], newId: () => string, board: BoardDefinition): ExampleCopy {
  const added: VhdlFile[] = [];
  const kept: string[] = [];
  const descriptions: Record<string, string> = {};
  const untranslated: UntranslatedFile[] = [];
  const projectIdOf = (source: VhdlFile): string => {
    const existing = files.find((f) => f.name.toLowerCase() === source.name.toLowerCase());
    if (existing) {
      kept.push(existing.name);
      return existing.id;
    }
    const translation = onBoard(source, board);
    const copy = { ...source, id: newId(), content: translation.text };
    added.push(copy);
    if (translation.untranslated) untranslated.push({ name: copy.name, reasons: translation.untranslated });
    descriptions[copy.name] = descriptionOf(source.id, example, board);
    return copy.id;
  };
  const [openId] = example.fileIds.map((id) => projectIdOf(exampleFile(id, board)));
  return { added, kept, openId, descriptions, untranslated };
}

/** The memory file `example` brings, as it is among `files`: a copy, or the student's own of that name. */
export function memoryFileOf(example: Example, files: readonly VhdlFile[]): VhdlFile | undefined {
  const source = example.fileIds.map((id) => exampleFile(id)).find(({ folder }) => folder === 'memory');
  return source && files.find(({ name }) => name.toLowerCase() === source.name.toLowerCase());
}

/** The console, when opening an example set the switches' and the LEDs' panels. */
export const HEX_BYTES_SHOWN = 'The switches and the LEDs are shown in groups of 8, with their values in hex. The ••• menus of their panels change it.';

/** The example's waveform view in the names its language's simulator writes: GHDL's are in small letters. */
export function waveViewFor({ waveView, language }: Example): ExampleWaveView | undefined {
  if (!waveView) return undefined;
  const spelled = (name: string) => (language === 'vhdl' ? name.toLowerCase() : name);
  const signals = waveView.signals.map((signal) => ({ ...signal, path: spelled(signal.path) }));
  return { testbench: spelled(waveView.testbench), signals };
}
