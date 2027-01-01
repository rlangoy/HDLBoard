// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** The card as drawn (docs/spi_memory.md, "The panel"). Typing and running are tested in the browser. */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { HexHistories } from '../hexEditor/hexHistories';
import { SpiMemory, type SpiMemoryProps } from './SpiMemory';
import { SpiPinsDialog } from './SpiPinsDialog';
import { DEFAULT_SPI_PINS, type SpiPins } from './spiPinNames';

const nothing = () => undefined;
const BYTES = new Uint8Array(65_536);
BYTES.set([0x48, 0x69]);

const render = (props: Partial<SpiMemoryProps> = {}) => renderToStaticMarkup(
  <SpiMemory connection={{ tone: 'connected', text: 'Connected' }} last={undefined} hint={undefined} bytes={BYTES} marked={new Set()}
    readOnly={false} histories={new HexHistories()} onChange={nothing} headerAction={null} {...props} />,
);

describe('the card', () => {
  test('shows addresses of four digits', () => expect(render()).toContain('>0008</span>'));
  test('goes to an address of four digits', () => expect(render()).toContain('value="0000"'));
  test('says what the byte means', () => expect(render()).toContain('0x48 = 72 = 0100 1000 = &#x27;H&#x27;'));
  test('has a dash for no command', () => expect(render()).toContain('Last: <output>—</output>'));
  test('shows the last command', () => expect(render({ last: 'READ at 0000, 2 bytes' })).toContain('<output>READ at 0000, 2 bytes</output>'));
  test('shows the hint as a warning', () => expect(render({ hint: 'Too fast' })).toMatch(/is-warning"[^>]*>Too fast</));
  test('marks what the design changed, in both columns', () => expect(render({ marked: new Set([1]) }).match(/is-marked/g)).toHaveLength(2));
});

describe('Clear memory', () => {
  const clearButton = (bytes: Uint8Array) => /<button[^>]*>Clear memory/.exec(render({ bytes }))?.[0];
  test('can be pressed for a memory with bytes', () => expect(clearButton(BYTES)).not.toContain('disabled'));
  test('cannot for an empty one', () => expect(clearButton(new Uint8Array(65_536))).toContain('disabled'));
});

describe('while a simulation is on', () => {
  test('the memory cannot be cleared', () => expect(render({ readOnly: true })).toMatch(/<button[^>]*disabled=""[^>]*>Clear memory/));
  test('the grid says that it is read-only', () => expect(render({ readOnly: true })).toContain('aria-readonly="true"'));
});

describe('the signals dialog', () => {
  const dialog = (pins: SpiPins) => renderToStaticMarkup(<SpiPinsDialog pins={pins} taken={{ board: new Set(['sw']), terminal: new Set() }} onCancel={nothing} onApply={nothing} />);

  test('shows the port lines to copy', () => expect(dialog({ ...DEFAULT_SPI_PINS, miso: 'SDO' })).toContain('SDO      : in  std_logic'));
  test('can apply good names', () => expect(dialog(DEFAULT_SPI_PINS)).toContain('<button type="submit">Apply'));
  test('cannot apply a bad one', () => expect(dialog({ ...DEFAULT_SPI_PINS, cs: 'SW' })).toContain('<button type="submit" disabled="">Apply'));
});
