// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The board testbench's input log and replay (docs/impl_values_at_error.md § 4.1).
 * A run logs each input change it applies, at the time it applies it; after a
 * runtime error the same testbench replays that log, so the design gets the same
 * inputs at the same simulated times and stops in the same place. Both are off
 * while their generic is empty. Pure.
 *
 * A time is written as two integers, whole ms and the ns within that ms: GHDL's
 * `read` of a `time` overflows past 2**31 of its unit (§ 2).
 */

/** The two generics, appended after `pacing_file`'s declaration. */
export const REPLAY_GENERICS = `;
    stim_log_file    : string  := "";
    replay_file      : string  := ""`;

/** The `io` process's variables for both. */
export const REPLAY_VARIABLES = `
    -- The input log and its replay (docs/impl_values_at_error.md § 4.1).
    file flog : text;
    variable log_status : file_open_status;
    variable llog : line;
    variable at_ms, at_ns : integer;
    variable at : time;`;

/** The heartbeat's pacing through stdin: never in a replay, which runs as fast as it can. */
export const STDIN_PACED_INIT = "replay_file'length = 0";

/** Appends `<ms> <ns> <bits>` for the input just applied, `rec`, when the run keeps a log. */
export const STIM_LOG_WRITE = `            if stim_log_file'length > 0 then
              file_open(log_status, flog, stim_log_file, append_mode);
              if log_status = open_ok then
                write(llog, now / 1 ms);
                write(llog, ' ');
                write(llog, (now - (now / 1 ms) * 1 ms) / 1 ns);
                write(llog, ' ' & rec);
                writeline(flog, llog);
                file_close(flog);
              end if;
            end if;
`;

/**
 * The start of the `io` process in a replay: each logged input is applied at its time,
 * right after a timed wait, as the run applied it (at the first delta of that time),
 * with the same `apply` text (indented for the loop); then the process waits forever.
 * A run never logs two inputs at one time, so no `wait for 0 ns` adds a delta.
 */
export function replayBranch(stimBits: number, apply: string): string {
  return `    if replay_file'length > 0 then
      file_open(status, fin, replay_file, read_mode);
      if status = open_ok then
        while not endfile(fin) loop
          readline(fin, lin);
          read(lin, at_ms, ok);
          next when not ok;
          read(lin, at_ns, ok);
          next when not ok;
          read(lin, sep, ok);
          next when not ok or lin'length < ${stimBits};
          read(lin, rec);
          at := at_ms * 1 ms + at_ns * 1 ns;
          if at > now then
            wait for at - now;
          end if;
${apply.replace(/^ {2}/gm, '')}
        end loop;
        file_close(fin);
      end if;
      wait;
    end if;
`;
}
