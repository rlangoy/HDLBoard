# Asking to raise the waveform limit (desktop apps)

Status: implemented on branch `wave-limit-slider` (2026-12-09). The plan was drafted by Codex and reviewed in 4 Codex rounds (round 1: five findings, all taken; round 2: three; round 3: two; round 4: only that the server change below was already in the code). Builds on docs/impl_wave_limit_slider.md (branch `wave-limit-slider`).

## Goal

Rune: "If a simulation is stopped due to the size limit please ask the user if it should increase the limit according to the settings slider. This is only for the desktop-apps."

When the size guard stops a testbench run in a desktop app, a dialog asks whether to raise the *Waveform size limit* to the slider's next step. The console lines and the waveform stay as they are. The browser page never asks.

## When to ask

The server reports a run its guard stopped as `WAVE-READY … size-limit … <limit>`, a `LOG`, then `DONE stopped` (docs/waveform_viewer_spec.md § 7.5). The other cases differ:

| Run | `WAVE-READY` status | `DONE` |
|---|---|---|
| Stopped by the guard | `size-limit` | `stopped` |
| Stopped with Stop | `stopped` | `stopped` |
| Ended by itself over the limit | `size-limit` | `completed`, or an `ERROR` instead of `DONE` |
| Recorded no waveform, or a board run | none | any |
| Older backend (protocol < 11) | no limit | any |

`DONE` carries no run number. The page already ties a run's `WAVE-READY` to its end by order: `useRunTracking` (`src/components/waveform/useWaveformView.ts:92`) sets `offered` on `WAVE-READY`, clears it when a run starts (`reset`) and when it ends (`runEnded`), and the "Open waveform" link depends on it. The question uses the same tracking:

1. A small class, `RunEndWatch` in `src/components/waveform/runEndWatch.ts`, keeps the current run's last `WAVE-READY` (its status and limit): `started()`, `offered(ready)`, `ended(reason?)` which returns the guard's limit or undefined and forgets the run. `useRunTracking` holds one in a ref and calls it at the same moments as it sets and clears `offered`. Keeping it out of React lets tests play whole frame sequences.
2. `runEnded(reason?)` gets the end's reason and returns the run's limit when the guard stopped it, else undefined. `Workbench.tsx`'s `onDone` passes `reason`; `onError` passes nothing, so it never asks. `onClosed` does not end the waveform's run at all, so it never asks either.
3. A run whose kept `WAVE-READY` says `size-limit` with a limit, and that ended with `DONE stopped`, was stopped by the guard.
4. `onDone` asks only when all of these hold: `runEnded` returned a limit; the run did not end for an opened example (`endedForExample`, the `quietEnd` flag `onDone` already takes at `Workbench.tsx:695`); and the run's project is still open (`runProjectGenerationRef.current === projectGenerationRef.current`, as `onValues` checks at `Workbench.tsx:711`). A project opened before or after the `WAVE-READY` therefore never gets the old project's question.

**Why the order is enough.** One socket carries every run (`hdlClient.ts:358`), so a late frame of an earlier run could in principle reach a later one. That cannot happen here. The page never sends `RESET` (no `client.reset()` call in `src/`). A new run starts only from status `stopped` (`isSimulating`, `Workbench.tsx:777`; Start turns into Stop while a run goes on), and status becomes `stopped` only on that run's `DONE`, `ERROR` or a closed socket (a new socket starts a new session, `hdlClient.ts:369`). So a run's ending frames are handled before the next run can start, and `reset` then clears the kept `WAVE-READY`. Stop pressed while the guard's frames are on their way ends the same run: the question is then still true. The "Open waveform" link rests on the same order. If the page ever sends `RESET` during a run, this needs a run number on `DONE`.

**Stop just after the guard's kill (server).** The guard kills the simulator, and the run is reported when the process has exited (`session.ts`, `handle.done`). A Stop that arrives in between went through `stopActive`, which offered the waveform as `stopped`, so the page would not have asked. The guard stopped that run, not the student: `stopActive` keeps the guard's outcome when the current batch run's `guardKilled` is set (it is reset at each batch start in `beginWave`, so it never belongs to an earlier run). It then sends `WAVE-READY … size-limit`, the size-limit `LOG` and `DONE stopped`, as `reportBatchEnd` would have. Test: the guard's kill, then Stop before the process ends, gives exactly those frames, and the late exit sends nothing more.

**Current values in a long-lived handler.** `getClient()` creates the client and its `onDone` once (`Workbench.tsx:631`). `onDone` therefore calls the question through a ref updated every render (`raiseLimitRef.current`, as `synthResultRef` is), so it reads the slider, the decline flag and the project generation as they are when `DONE` arrives.

The decision is pure: `RunEndWatch.ended(reason)` gives the guard's limit; `questionFor(limitBytes, state)` in `useRaiseLimitQuestion.tsx` gives the offered MiB or null, from the desktop flag, the decline, an open modal and `raiseOffer(limitBytes, sliderMib)` in `waveLimit.ts`.

## What is offered

The next slider step strictly above the run's limit: 16 → 32 MiB, and a limit off the steps rounds up to the next step. It asks only when all of these hold:

- the page runs in a desktop app (`desktopBridge()`);
- the run's limit is below 128 MiB, so a next step exists;
- the slider is not already above the run's limit (`sliderMib × MiB <= limit`), the same rule as the note's advice. This also covers a backend that capped the request.

One step at a time keeps memory use growing gently. Settings still offers every value.

## The dialog

`RaiseLimitDialog.tsx` in `src/components/waveform/`, on the shared `Dialog` (`src/components/workbench/Dialog.tsx`), like `ChangedCodeDialog.tsx`.

- Title: **Raise the waveform limit?**
- Text: **The simulation was stopped because its waveform passed the 16 MiB limit. Raise the limit to 32 MiB?**
- Callout: **A testbench that never ends can cause this. End it with `std.env.stop;` (VHDL-2008) or `$finish;` (Verilog) when the test is done. A larger limit will not fix a testbench that should end but does not.**
- Buttons: **Not now** (focused first) and **Raise to 32 MiB**. Escape and the backdrop count as *Not now*.

**Raise** sets the slider to the offered value (`setLimitMib`), so Settings shows it at once, and adds one console line: **Waveform size limit set to 32 MiB. Press Start to run the testbench again.** It does not run again by itself: the code may have changed, and a run the student did not start is a surprise.

## Not asking too often

- After *Not now*, the question is not asked again until the page is reloaded. The note's advice and Settings remain. Nothing is stored.
- A new run closes an open question without counting as *Not now* (`startRun` calls `close()`; the page has no simulation Reset). Another project closes it too.
- When the question would open while another dialog is open, it is not asked. The waveform note still says how to raise the limit. The page has two kinds of modal: the shared `Dialog`, which renders `role="dialog" aria-modal="true"` (`Dialog.tsx:95`), and native `<dialog>` elements opened with `showModal()` (`GroupedIoPanel.tsx:395`, `uart/UartPinsDialog.tsx:35`). The question checks for both at the moment it would open, with one exported helper, `modalOpen(root = document)`: `root.querySelector('[role="dialog"][aria-modal="true"], dialog:modal') !== null`. The first half is the test the page already uses (`SplitEditor.tsx:239`, `useTestbenchSplit.tsx:398`); `:modal` is supported by every Electron the desktop apps ship. A dialog that the student opens later goes above it, as any two dialogs do today.
- If the slider moves above the run's limit while the question is open, the question closes for good: moving the slider back does not bring it back. The same holds for another project. *Raise* sets the value offered.
- The waveform view may open as it does today; the dialog is modal above it.

## Files

- `src/components/waveform/waveLimit.ts`: `nextWaveLimitMib(limitBytes)`, `raiseOffer(...)`.
- `src/components/waveform/useWaveformView.ts`: keep the run's last `WAVE-READY`; `runEnded(reason?)`; expose the guard stop (run's limit) to a callback.
- `src/components/waveform/RaiseLimitDialog.tsx` and `useRaiseLimitQuestion.tsx`: the dialog, its state, the decline flag.
- `src/components/workbench/Workbench.tsx`: pass the `DONE` reason; mount the dialog on the desktop; skip when another dialog is open.
- `docs/waveform_viewer_spec.md` § 7.5 and docs/impl_wave_limit_slider.md: a paragraph and a cross-reference.

## Tests

Automated:

- `waveLimit.test.ts`: the next value for 16, 17, 32, 112, 127 MiB (→ 32, 32, 48, 128, 128), none at 128 MiB or above, 0 bytes → 16 MiB; `raiseOffer` with the slider equal to, below and above the run's limit, and at the top.
- `runEndWatch.test.ts`, whole sequences through `RunEndWatch` as the hook drives it: start → `size-limit` → `DONE stopped` gives the limit; a student's Stop, `DONE completed`, an end with no reason (an `ERROR`), an older backend without a limit, no `WAVE-READY` and `timeout` give none; the next run starts with nothing of the last; a `WAVE-READY` before a new run started says nothing; a second end says nothing.
- `RaiseLimitDialog.test.tsx`: the dialog's markup (title, both sizes, callout, buttons, `autoFocus` on *Not now*, `role`, `aria-modal`, `aria-describedby`); the console line; `questionFor` with each of desktop, decline, open modal and slider turning the question off on its own; `stillAsked` with the project and the slider; `modalOpen` with a stand-in root and its selector.
- `server/src/wave/waveSession.test.ts`: the guard's kill, then Stop before the process ends, keeps the guard's frames; a guarded run that ended leaves nothing for the next run's Stop.
- `noNativeDialogs.test.ts` keeps passing.

By hand, because the repo has no DOM test environment: `Workbench.tsx`'s wiring (the `DONE` reason, the example and project checks, the ref, `close()` on a new run, the mounted dialog) and the decline kept across runs. Manual, in the Electron dev app: the PWM testbench at 16 MiB in a run that the guard stops (a never-ending testbench), *Raise* then Start; *Not now* then a second stop (no question); the slider raised in Settings between two stops (no question); Stop (no question); an ending over-limit testbench (no question); Settings open; at 128 MiB (no question); keyboard and Escape. In the browser page: never asks.

## Risks

- `DONE` has no run number: correctness rests on frame order and on a run starting only from status `stopped` ("Why the order is enough").
- A larger limit costs disk and memory (docs/waveform_viewer_spec.md § 7.5). One step at a time keeps that visible.
