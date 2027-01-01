// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

import { useEffect, useRef, useState } from 'react';
import { isEmptyMemory, SPI_MEMORY_BYTES } from '../../../project/spiMemorySettings';
import type { ConsoleLink } from '../ConsoleOutput';
import type { VhdlFile } from '../files';
import { resized, sameBytes } from '../hexEditor/byteEdits';
import { STOP_TO_FILL, type ChipFill, type FilledFrom } from '../hexEditor/chipFill';
import { readHex } from '../hexEditor/hexText';
import type { Setting } from '../settings/settingsSections';
import { fillFromLabel, filledText, keptBytesText, noBytesText, unfilledText, MEMORY_ON_FOR_FILL } from './spiTexts';
import type { SpiMemoryPanel } from './useSpiMemory';

export interface SpiFillOptions {
  readonly memory: Pick<SpiMemoryPanel, 'bytes' | 'fill'>;
  /** Settings › *Show the SPI memory*: filling turns it on. */
  readonly option: Setting<boolean>;
  readonly isStopped: boolean;
  /** Another one for each project opened. */
  readonly projectKey: number;
  /** The project's files. */
  readonly files: readonly VhdlFile[];
  readonly log: (text: string, link?: ConsoleLink) => void;
}

export interface SpiFill extends ChipFill {
  /**
   * An example's memory file: it fills an empty memory. One with bytes is the student's, and is left alone,
   * unless the example needs its own (`replacesBytes`): then Ctrl+Z brings the old ones back.
   * It waits for a run that is being stopped, whose design may have written bytes.
   */
  readonly fillForExample: (file: VhdlFile, rule: ExampleFillRule) => void;
  /** Says at Start when the file that filled the memory has been changed since. */
  readonly warnAtStart: () => void;
}

/** Whether an example's file goes over the bytes the memory has. */
export interface ExampleFillRule {
  readonly replacesBytes: boolean;
}

/** What last filled the memory. */
interface Filled {
  readonly projectKey: number;
  readonly fileId: string;
  readonly bytes: Uint8Array;
}

/** A memory file, and the project that was open when it was to fill the memory. */
interface Waiting extends ExampleFillRule {
  readonly projectKey: number;
  readonly file: VhdlFile;
}

/** The bytes of a memory file, or undefined when there are none to fill with. */
function bytesIn(file: VhdlFile): Uint8Array | undefined {
  const reading = readHex(file.content);
  return reading.kind === 'bytes' && reading.bytes.length > 0 ? reading.bytes : undefined;
}

/** Copies bytes into the memory, and remembers which file they came from. */
function useCopies(options: SpiFillOptions) {
  const [filled, setFilled] = useState<Filled>();
  // Read by a console link, which may be clicked long after it was made.
  const latest = useRef(options);
  latest.current = options;

  const remember = (fileId: string, bytes: Uint8Array) => setFilled({ projectKey: latest.current.projectKey, fileId, bytes });
  const copy = (file: FilledFrom, bytes: Uint8Array): string => {
    const { memory } = latest.current;
    const chipBytes = resized(bytes, SPI_MEMORY_BYTES);
    const isChange = !sameBytes(memory.bytes, chipBytes);
    const text = filledText(file.name, { size: bytes.length, replacesBytes: isChange && !isEmptyMemory(memory.bytes) });
    if (isChange) memory.fill(chipBytes);
    remember(file.id, bytes);
    return text;
  };
  const fill = (file: FilledFrom, bytes: Uint8Array): string => {
    const { option, log } = latest.current;
    if (!option.value) {
      option.onChange(true);
      log(MEMORY_ON_FOR_FILL);
    }
    return copy(file, bytes);
  };
  return { latest, filled, remember, copy, fill };
}

/** Fills the memory from an example's file, once no run can change the memory any more. */
function useExampleFill({ isStopped, projectKey }: SpiFillOptions, { latest, remember, copy, fill }: ReturnType<typeof useCopies>) {
  const [waiting, setWaiting] = useState<Waiting>();
  const fillFromLink = (from: Waiting) => {
    const now = latest.current;
    // The console may still show the line in the next project.
    if (from.projectKey !== now.projectKey) return;
    const file = now.files.find(({ id }) => id === from.file.id);
    const bytes = file && bytesIn(file);
    if (!now.isStopped) now.log(`${STOP_TO_FILL}.`);
    else now.log(file && bytes ? fill(file, bytes) : noBytesText(from.file.name));
  };
  const fillByRule = (from: Waiting) => {
    const { memory, files, log } = latest.current;
    // As it is now: it may have been edited, or deleted, while the run ended.
    const file = files.find(({ id }) => id === from.file.id);
    if (!file) return;
    const bytes = bytesIn(file);
    if (bytes === undefined) log(noBytesText(file.name));
    else if (sameBytes(memory.bytes, resized(bytes, SPI_MEMORY_BYTES))) remember(file.id, bytes);
    else if (from.replacesBytes || isEmptyMemory(memory.bytes)) log(copy(file, bytes));
    else log(keptBytesText(file.name), { label: fillFromLabel(file.name), onClick: () => fillFromLink(from) });
  };
  useEffect(() => {
    if (!waiting || !isStopped) return;
    setWaiting(undefined);
    if (waiting.projectKey === projectKey) fillByRule(waiting);
  }, [waiting, isStopped]);
  return (file: VhdlFile, { replacesBytes }: ExampleFillRule) => setWaiting({ projectKey, file, replacesBytes });
}

/**
 * Filling the SPI memory from a memory file, as a programmer writes a chip: a copy, made when
 * asked for. The file and the memory are each their own after it, so the last file is
 * remembered only to say when the two no longer agree.
 */
export function useSpiFill(options: SpiFillOptions): SpiFill {
  const { isStopped, projectKey, option, files, log } = options;
  const copies = useCopies(options);
  const fillForExample = useExampleFill(options, copies);
  const { filled, fill } = copies;
  const isOutdated = (fileId: string, bytes: Uint8Array): boolean => {
    const isFromFile = filled?.projectKey === projectKey && filled.fileId === fileId;
    return option.value && isFromFile && bytes.length > 0 && !sameBytes(filled.bytes, bytes);
  };
  const warnAtStart = () => {
    const file = files.find(({ id }) => id === filled?.fileId);
    const bytes = file && bytesIn(file);
    if (file && bytes && isOutdated(file.id, bytes)) log(unfilledText(file.name));
  };
  return { canFill: isStopped, fill, isOutdated, fillForExample, warnAtStart };
}
