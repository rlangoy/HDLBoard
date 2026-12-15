// SPDX-License-Identifier: GPL-2.0-only
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { bitGroups, formatIoValue, groupHex, GroupedIoPanel } from './GroupedIoPanel';

/** `LEDR(5 downto 0) <= "111111";` on a 10-LED board: LEDR(9 downto 6) undriven, decoded as level 0. */
const UNDRIVEN_TOP = new Set([6, 7, 8, 9]);
const LOW_SIX_ON = [1, 1, 1, 1, 1, 1, 0, 0, 0, 0] as const;

describe('undriven LEDs read as 0 in hex and decimal', () => {
  it.each([
    ['binary', 'XXXX111111'],
    ['hex', '0 3F'],
    ['decimal', '63'],
  ] as const)('shows the %s value', (format, text) => {
    expect(formatIoValue([...LOW_SIX_ON], format, UNDRIVEN_TOP)).toBe(text);
  });

  it.each([
    [4, ['0x0', '0x3', '0xF']],
    [8, ['0x0', '0x3F']],
  ] as const)('shows group by %i numbers', (size, numbers) => {
    expect(bitGroups(10, size).map((group) => groupHex([...LOW_SIX_ON], group))).toEqual(numbers);
  });

  it('keeps the known bits of a nibble with an undriven bit in its middle', () => {
    expect(formatIoValue([1, 0, 1, 1], 'hex', new Set([1]))).toBe('D');
  });

  it('reads all undriven LEDs as 0', () => {
    expect(formatIoValue([0, 0, 0, 0], 'decimal', new Set([0, 1, 2, 3]))).toBe('0');
  });

  const grouped = (format: 'binary' | 'hex' | 'decimal') => renderToStaticMarkup(
    <GroupedIoPanel
      kind="leds"
      count={10}
      bits={[...LOW_SIX_ON]}
      unknown={UNDRIVEN_TOP}
      name="LEDR"
      title="LEDs"
      settings={{
        groupSize: 4,
        visible: [...Array(10).keys()],
        readouts: { binary: format === 'binary', hexadecimal: format === 'hex', decimal: format === 'decimal' },
      }}
    />,
  );
  const groupNumbers = (html: string) => [...html.matchAll(/class="pb-io-hex"[^>]*>([^<]*)</g)].map((match) => match[1]);

  it('shows the numbers under the groups', () => {
    expect(groupNumbers(grouped('binary'))).toEqual(['0x0', '0x3', '0xF']);
  });

  it('explains the X while the binary readout shows it', () => {
    expect(grouped('binary')).toContain('X means unknown or undriven');
  });

  it.each(['hex', 'decimal'] as const)('has no X to explain in %s', (format) => {
    expect(grouped(format)).not.toContain('X means unknown or undriven');
  });

  it('still labels an undriven LED as unknown in hex', () => {
    expect(grouped('hex')).toContain('aria-label="LEDR9 unknown"');
  });
});

describe('grouped board I/O', () => {
  it('keeps groups aligned to original bit positions for different board widths', () => {
    expect(bitGroups(10, 4)).toEqual([[9, 8], [7, 6, 5, 4], [3, 2, 1, 0]]);
    expect(bitGroups(10, 8)).toEqual([[9, 8], [7, 6, 5, 4, 3, 2, 1, 0]]);
    expect(bitGroups(16, 8)).toEqual([[15, 14, 13, 12, 11, 10, 9, 8], [7, 6, 5, 4, 3, 2, 1, 0]]);
  });

  it('formats the full underlying group with the required number of digits', () => {
    const bits = [1, 0, 0, 0, 1, 0, 0, 1, 1, 0] as const;
    expect(bitGroups(10, 8).map((group) => groupHex([...bits], group))).toEqual(['0x1', '0x91']);
    expect(bitGroups(10, 4).map((group) => groupHex([...bits], group))).toEqual(['0x1', '0x9', '0x1']);
  });

  it('formats the complete value in binary, hexadecimal and decimal', () => {
    const bits = [1, 0, 1, 0, 1, 0, 0, 0, 1, 0] as const;
    expect(formatIoValue([...bits], 'binary')).toBe('0100010101');
    expect(formatIoValue([...bits], 'hex')).toBe('1 15');
    expect(formatIoValue([...bits], 'decimal')).toBe('277');
    expect(formatIoValue([0, 0, 0, 0, 0], 'hex')).toBe('00');
    expect(formatIoValue([...Array(16).fill(0).map((_, i) => (i === 0 || i === 15 ? 1 : 0))], 'hex')).toBe('80 01');
    expect(formatIoValue(Array(60).fill(1), 'decimal')).toBe('1152921504606846975');
  });

  it('renders numbered switches ungrouped by default', () => {
    const html = renderToStaticMarkup(<GroupedIoPanel kind="switches" count={4} bits={[1, 0, 1, 0]} name="SW" title="Switches" />);
    expect(html).toContain('aria-label="SW2"');
    expect(html).not.toContain('pb-io-hex');
    expect(html).toContain('aria-label="SW Binary value">0101</output>');
    expect(html).toContain('aria-label="Switch display options"');
    expect(html).toContain('aria-expanded="false"');
  });

  it('shows the full LED value alongside grouped values', () => {
    const html = renderToStaticMarkup(<GroupedIoPanel kind="leds" count={4} bits={[1, 1, 0, 0]} name="LEDR" title="LEDs" />);
    expect(html).toContain('aria-label="LEDR Binary value">0011</output>');
    expect(html).toContain('aria-label="LED display options"');
    expect(html).toContain('aria-expanded="false"');
  });

  it('renders only the selected readout, binary first if several are stored', () => {
    const settings = (readouts: { binary: boolean; hexadecimal: boolean; decimal: boolean }) => ({ groupSize: 4 as const, visible: [0, 1, 2, 3], readouts });
    const render = (readouts: { binary: boolean; hexadecimal: boolean; decimal: boolean }) => renderToStaticMarkup(<GroupedIoPanel kind="leds" count={4} bits={[1, 1, 0, 0]} name="LEDR" title="LEDs" settings={settings(readouts)} />);
    const hex = render({ binary: false, hexadecimal: true, decimal: false });
    expect(hex).toContain('LEDR Hex:');
    expect(hex).toContain('aria-label="LEDR Hex value">3</output>');
    expect(hex).not.toContain('Hexadecimal');
    expect(render({ binary: false, hexadecimal: false, decimal: true })).toContain('LEDR Decimal value">3</output>');
    const all = render({ binary: true, hexadecimal: true, decimal: true });
    expect(all).toContain('LEDR Binary value">0011</output>');
    expect(all).not.toContain('LEDR Hex:');
    expect(all).not.toContain('LEDR Decimal:');
  });
});
