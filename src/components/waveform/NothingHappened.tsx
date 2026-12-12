// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** What the view says in place of a waveform when the testbench ended at 0 ns (`quietRun.ts`). */

import { exampleTest, type TestLanguage } from './quietRun';

export function NothingHappened({ language }: { readonly language: TestLanguage }) {
  return (
    <div className="wv-empty">
      <div className="wv-nothing">
        <h2>Nothing happened in this simulation</h2>
        <p>
          The testbench ended at 0 ns, before any time had passed. A waveform shows how signals change over time, so there is nothing to
          draw yet.
        </p>
        <p>Give an input a value and let some time pass before the simulation ends. For an input named <code>a</code>, write for example:</p>
        <pre>{exampleTest(language)}</pre>
        <p>Then run the testbench again. If Simulator Output shows an error, fix that first.</p>
      </div>
    </div>
  );
}
