library ieee;
use ieee.std_logic_1164.all;
use std.textio.all;

entity hdl_board_tb is
  generic (
    input_file       : string  := "";
    output_file      : string  := "";
    poll_interval_ns : integer := 1000;
    min_dwell_ns     : integer := 0;
    heartbeat_file   : string  := "";
    pacing_file      : string  := "";
    stim_log_file    : string  := "";
    replay_file      : string  := ""
  );
end entity;

architecture sim of hdl_board_tb is
  -- Testbench-side signals for every board direction, regardless of which
  -- the entity actually declares — buildPortMap() above only connects the
  -- ones that exist. Defaults are each signal's electrically "off" value,
  -- so an unassociated output reads as blank on the wire, not undefined.
  signal clk_sig    : std_logic := '0';
  signal clk500_sig : std_logic := '0';
  signal rst_sig    : std_logic := '0';
  signal sw_sig     : std_logic_vector(15 downto 0) := (others => '0');
  signal key_sig    : std_logic_vector(4 downto 0) := (others => '0');
  signal rstbtn_sig : std_logic := '1';
  signal ledr_sig   : std_logic_vector(15 downto 0) := (others => '0');
  signal seg_sig    : std_logic_vector(6 downto 0) := (others => '1');
  signal dp_sig     : std_logic := '1';
  signal an_sig     : std_logic_vector(7 downto 0) := (others => '1');
  constant DISPLAY_PERSIST : time := 75 ms;
  constant AN_ON   : std_logic := '0';
  constant SEG_OFF : std_logic := '1';
  type digit_words_t is array (0 to 7) of std_logic_vector(7 downto 0);
  type digit_times_t is array (0 to 7) of time;
  signal digit_word : digit_words_t := (others => (others => SEG_OFF));
  signal digit_last : digit_times_t := (others => 0 ns);
  signal digit_seen : std_logic_vector(7 downto 0) := (others => '0');

  function sl2c(v : std_logic) return character is
  begin
    case v is
      when '0' => return '0';
      when '1' => return '1';
      when others => return 'X';
    end case;
  end function;

  function slv2str(v : std_logic_vector) return string is
    variable s : string(1 to v'length);
    variable idx : integer := 1;
  begin
    for i in v'high downto v'low loop
      s(idx) := sl2c(v(i));
      idx := idx + 1;
    end loop;
    return s;
  end function;

begin

  uut: entity work.nexys_top
    port map (
      clk100mhz => clk_sig,
      clock_500hz => clk500_sig,
      sw => sw_sig,
      btnc => key_sig(0),
      btnu => key_sig(1),
      btnl => key_sig(2),
      btnr => key_sig(3),
      btnd => key_sig(4),
      cpu_resetn => rstbtn_sig,
      led => ledr_sig,
      ca => seg_sig(0),
      cb => seg_sig(1),
      cc => seg_sig(2),
      cd => seg_sig(3),
      ce => seg_sig(4),
      cf => seg_sig(5),
      cg => seg_sig(6),
      dp => dp_sig,
      an => an_sig,
      rst => rst_sig
    );

  rst_sig <= not rstbtn_sig; -- legacy rst: asserted while CPU_RESETN is pressed

  -- A multiplexed display, decoded into stable digits (docs/board_io_v2_spec.md § 7.4):
  -- each digit keeps the segments it showed while enabled, for DISPLAY_PERSIST.
  mux_capture : process (seg_sig, dp_sig, an_sig)
    variable was_on : std_logic_vector(7 downto 0) := (others => '0');
  begin
    for d in 0 to 7 loop
      if an_sig(d) = AN_ON then
        digit_word(d) <= dp_sig & seg_sig;
        digit_last(d) <= now;
        digit_seen(d) <= '1';
        was_on(d) := '1';
      elsif was_on(d) = '1' then
        -- Switched off: the hold of DISPLAY_PERSIST starts now.
        digit_last(d) <= now;
        was_on(d) := '0';
      end if;
    end loop;
  end process;

  -- Free-running clock, only instantiated when the entity actually
  -- declares CLOCK_50 (§ 5.8) — its own 20 ns period is what makes a
  -- design that depends on it need millions of edges per visible change
  -- (§ 5.5). The `io` process below no longer rides on this clock's
  -- edges for its own timing (§ 5.8): this process exists solely to
  -- drive the DUT's own CLOCK_50 input.
  clkgen : process
  begin
    clk_sig <= '0'; wait for 5 ns;
    clk_sig <= '1'; wait for 5 ns;
  end process;

  -- CLOCK_500Hz: not a real DE1-SoC pin (§ 3.2) — a simulator-only
  -- convenience, already divided down to a human-visible rate, so a
  -- design can be genuinely sequential (a counter, a debouncer, a
  -- blinking LED) without hand-writing a 50 MHz divider, which would be
  -- correct but impractical to run interactively (§ 5.5). Runs
  -- unconditionally, like clkgen when present — 500 Hz is cheap enough on
  -- its own (§ 5.8) that there is nothing to gain by making this process
  -- itself conditional on the entity declaring it.
  clk500gen : process
  begin
    clk500_sig <= '0'; wait for 1 ms;
    clk500_sig <= '1'; wait for 1 ms;
  end process;

  -- Real-time pacing heartbeat (§ 5.9): reports this session's own
  -- simulated-time progress to the Node side every 20 ms of simulated
  -- time, so a session that would otherwise run far ahead of wall-clock
  -- time (§ 5.8's fix made this the common case for anything not
  -- declaring CLOCK_50) is held back toward it — a design's timing in
  -- the simulator is then a real prediction of its timing on actual
  -- hardware, not an accident of how many events GHDL happened to process
  -- per real second.
  --
  -- The holding back happens here, not by the Node side stopping this
  -- process (§ 5.13): after each 20 ms step this blocks on one line from
  -- pacing_file, a FIFO the Node side writes one line into per 20 ms of
  -- real time. A late Node side can therefore only ever slow the
  -- simulation, never let it run ahead — which SIGSTOP-after-the-fact
  -- could, by as much as the Node event loop happened to be stalled.
  heartbeat : process
    file fhb   : text;
    file fpace : text;
    variable status : file_open_status;
    variable l : line;
    variable paced : boolean := false;
  begin
    if pacing_file'length > 0 then
      file_open(status, fpace, pacing_file, read_mode);
      paced := status = open_ok;
    end if;
    loop
      wait for 20 ms;
      if heartbeat_file'length > 0 then
        file_open(status, fhb, heartbeat_file, write_mode);
        if status = open_ok then
          write(l, now / 1 ms);
          writeline(fhb, l);
          file_close(fhb);
        end if;
      end if;
      if paced then
        readline(fpace, l);
      end if;
    end loop;
  end process;

  io : process
    file fin  : text;
    file fout : text;
    variable status : file_open_status;
    -- Separate lines for reading and writing: a queue entry skipped
    -- part-way through parsing leaves its unread remainder in its line,
    -- and sharing one with the output would prepend that to STATE (§ 5.14).
    variable lin  : line;
    variable lout : line;
    variable rec : string(1 to 22);
    variable sep : character;
    variable seq : integer;
    variable ok  : boolean;
    variable applied_seq : integer := 0;
    variable applied_at  : time := 0 ns;
    -- A timed queue entry (a bouncing button's step) holds exactly hold_ns,
    -- shorter than min_dwell_ns if it says so, and the next poll comes then.
    variable hold_ns  : integer;
    variable step_due : boolean := false;
    variable tries    : integer;
    variable dwell_ns : integer := min_dwell_ns;
    variable wait_ns  : integer;
    variable last : string(1 to 80) := (others => ' ');
    variable last_seq : integer := -1;
    variable now_bits : string(1 to 80);
    variable word : std_logic_vector(7 downto 0);
    -- The input log and its replay (docs/impl_values_at_error.md § 4.1).
    file flog : text;
    variable log_status : file_open_status;
    variable llog : line;
    variable at_ms, at_ns : integer;
    variable at : time;
  begin
    if replay_file'length > 0 then
      file_open(status, fin, replay_file, read_mode);
      if status = open_ok then
        while not endfile(fin) loop
          readline(fin, lin);
          read(lin, at_ms, ok);
          next when not ok;
          read(lin, at_ns, ok);
          next when not ok;
          read(lin, sep, ok);
          next when not ok or lin'length < 22;
          read(lin, rec);
          at := at_ms * 1 ms + at_ns * 1 ns;
          if at > now then
            wait for at - now;
          end if;
          for i in 0 to 15 loop
            sw_sig(15 - i) <= '1' when rec(1 + i) = '1' else '0';
          end loop;
          for i in 0 to 4 loop
            key_sig(4 - i) <= '1' when rec(17 + i) = '1' else '0';
          end loop;
          rstbtn_sig <= '1' when rec(22) = '1' else '0';
        end loop;
        file_close(fin);
      end if;
      wait;
    end if;
    -- A plain time-based wait, not clock edges (§ 5.8) — this process
    -- has nothing to do with whatever clock, if any, the DUT itself
    -- runs on; tying it to CLOCK_50's own 20 ns period was what made a
    -- CLOCK_500Hz-only (or clockless) design pay CLOCK_50's cost anyway.
    wait for poll_interval_ns * 1 ns;
    loop
      wait_ns := poll_interval_ns;

      -- A queue of `<seq> <SW9..SW0 KEY3..KEY0>` lines, oldest first
      -- (§ 5.13). At most one is applied per poll, and not before the
      -- previous one has held for min_dwell_ns — so a press and release
      -- that reached the Node side together (a stalled event loop, a slow
      -- machine) still arrive here as two transitions with a real, visible
      -- gap between them, instead of the release overwriting the press
      -- before it was ever sampled. A line may end in a hold time
      -- (`<seq> <bits> <hold_ns>`): a bouncing button's step, applied
      -- exactly that long before the next. A missing file (no STIM sent yet this
      -- session) is not an error — inputs keep their declared defaults.
      if input_file'length > 0 and now - applied_at >= dwell_ns * 1 ns then
        file_open(status, fin, input_file, read_mode);
        -- Windows refuses to open the file at the moment the backend
        -- replaces it. An ordinary input can wait for the next poll, but
        -- the step after a timed one is due now.
        tries := 0;
        while status /= open_ok and step_due and tries < 1000 loop
          file_open(status, fin, input_file, read_mode);
          tries := tries + 1;
        end loop;
        step_due := false;
        if status = open_ok then
          while not endfile(fin) loop
            readline(fin, lin);
            read(lin, seq, ok);
            next when not ok or seq <= applied_seq;
            read(lin, sep, ok);
            next when not ok or lin'length < 22;
            read(lin, rec);
            read(lin, hold_ns, ok);
            if not ok then
              hold_ns := 0;
            end if;
            for i in 0 to 15 loop
              sw_sig(15 - i) <= '1' when rec(1 + i) = '1' else '0';
            end loop;
            for i in 0 to 4 loop
              key_sig(4 - i) <= '1' when rec(17 + i) = '1' else '0';
            end loop;
            rstbtn_sig <= '1' when rec(22) = '1' else '0';
            if stim_log_file'length > 0 then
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
            applied_seq := seq;
            applied_at := now;
            if hold_ns > 0 then
              dwell_ns := hold_ns;
              wait_ns := hold_ns;
              step_due := true;
            else
              dwell_ns := min_dwell_ns;
            end if;
            exit;
          end loop;
          file_close(fin);
        end if;
      end if;

      -- The design's outputs follow its inputs some delta cycles later:
      -- publish 1 ps on, when they have, or the state would be the old
      -- one with the new sequence number.
      wait for 1 ps;

      -- STATE's own wire format (§ 6.4): LEDR then HEX0..HEX5, 52 bits,
      -- then the last applied input seq — the Node side's acknowledgement.
      now_bits(1 to 16) := slv2str(ledr_sig);
      for d in 0 to 7 loop
        if an_sig(d) = AN_ON then
          word := dp_sig & seg_sig;
        elsif an_sig(d) /= not AN_ON then
          word := (others => 'X');
        elsif digit_seen(d) = '1' and now - digit_last(d) <= DISPLAY_PERSIST then
          word := digit_word(d);
        else
          word := (others => SEG_OFF);
        end if;
        now_bits(17 + d * 8 to 16 + (d + 1) * 8) := slv2str(word);
      end loop;
      if (now_bits /= last or applied_seq /= last_seq) and output_file'length > 0 then
        -- Opened, written and closed on every change rather than held
        -- open for the session: file_close is what flushes, and a
        -- concurrent reader on the Node side needs that flush to see
        -- the update without waiting for this process to exit.
        file_open(status, fout, output_file, write_mode);
        write(lout, now_bits & ' ');
        write(lout, applied_seq);
        writeline(fout, lout);
        file_close(fout);
        last := now_bits;
        last_seq := applied_seq;
      end if;
      wait for wait_ns * 1 ns - 1 ps;
    end loop;
  end process;

end architecture;
