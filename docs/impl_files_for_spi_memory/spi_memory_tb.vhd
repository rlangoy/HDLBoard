-- SPDX-License-Identifier: GPL-2.0-only
-- Copyright (C) 2026 Rune Langøy
--
-- Reference model of the SPI memory with a test bench (docs/impl_spi_memory.md, section 5).
-- The part between "MODEL" and "TEST BENCH" is what the generated board testbench gets.
-- Needs seed.txt ("0 72" and "1 105", one per line: the bytes "Hi") and no old log.txt.
-- Run: ghdl -a --std=08 spi_memory_tb.vhd && ghdl -r --std=08 spi_memory_tb

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all; use std.textio.all;
entity spi_memory_tb is generic (spi_seed_file : string := "seed.txt"; spi_log_file : string := "log.txt"; spi_state_file : string := "state.txt"; spi_max_writes : integer := 1000000; spi_flush_commands : boolean := false; scen : string := "func"); end;
architecture sim of spi_memory_tb is
  signal spi_cs_sig, spi_sck_sig, spi_mosi_sig, spi_miso_sig : std_logic;
begin
  -- MODEL
  -- The SPI memory (docs/impl_spi_memory.md § 5): a 23LC512 in SPI mode 0, sequential
  -- mode, commands READ (03) and WRITE (02).
  process
    constant FLUSH_TIME : time := 100 us;
    constant MIN_LEVEL  : time := 25 ns;           -- data sheet: clock high, clock low, CS setup
    constant MIN_STABLE : time := 10 ns;           -- data sheet: MOSI setup and hold
    constant READ_CMD   : integer := 3;
    constant WRITE_CMD  : integer := 2;
    type bytes_t     is array (0 to 65535) of integer range 0 to 255;
    type flags_t     is array (0 to 65535) of boolean;
    type addresses_t is array (0 to 65535) of integer range 0 to 65535;
    variable mem      : bytes_t := (others => 0);
    variable changed  : flags_t := (others => false);  -- written, but not in the log yet
    variable queue    : addresses_t;                   -- the same addresses, in order
    variable queued   : integer := 0;
    variable logged   : integer := 0;
    variable cs, sck, mosi, cs_was, sck_was : std_logic := 'X';
    variable sck_edge, sck_rise, cs_fall, flush_at : time := 0 ns;
    variable cs_seen : integer := 0;               -- 0: CS_N not high yet, 1: high, 2: a command has begun
    variable selected, ignoring : boolean := false;
    variable touched : boolean := true;            -- something to report; the first state always
    variable command, first_addr, addr, header, count, bits, shift : integer := 0;
    variable too_fast, unstable, wrong_idle, unknown, full : boolean := false;
    file f : text;
    variable status : file_open_status;
    variable l : line;

    procedure put(value : integer) is
    begin
      write(l, value); write(l, ' ');
    end procedure;

    procedure put(value : boolean) is
    begin
      if value then put(1); else put(0); end if;
    end procedure;

    procedure load_seed is
      variable at, value : integer;
    begin
      file_open(status, f, spi_seed_file, read_mode);
      assert status = open_ok report "SPI memory: its bytes could not be read. Press Start again." severity failure;
      while not endfile(f) loop
        readline(f, l); read(l, at); read(l, value);
        mem(at) := value;
      end loop;
      file_close(f);
    end procedure;

    -- A file that does not open is tried again at the next flush: nothing is dropped.
    -- A "." ends each group: only a whole group is the memory as it was at one moment.
    procedure flush_log is
    begin
      if queued = 0 then return; end if;
      full := logged >= spi_max_writes;
      file_open(status, f, spi_log_file, append_mode);
      if status /= open_ok then return; end if;
      for i in 0 to queued - 1 loop
        changed(queue(i)) := false;
        if not full then
          write(l, queue(i)); write(l, ' '); write(l, mem(queue(i))); writeline(f, l);
          logged := logged + 1;
        end if;
      end loop;
      if not full then write(l, '.'); writeline(f, l); end if;
      file_close(f);
      queued := 0;
    end procedure;

    procedure flush_state is
    begin
      file_open(status, f, spi_state_file, write_mode);
      if status /= open_ok then return; end if;
      put(cs_seen); put(selected); put(command); put(first_addr); put(header); put(count); put(bits);
      put(too_fast); put(unstable); put(wrong_idle); put(unknown); put(full);
      write(l, queued); writeline(f, l);
      file_close(f);
      touched := queued > 0;
    end procedure;

    procedure commit(value : integer) is
    begin
      if mem(addr) = value then return; end if;
      mem(addr) := value;
      if not changed(addr) then changed(addr) := true; queue(queued) := addr; queued := queued + 1; end if;
    end procedure;

    -- The next bit from MOSI into `shift`.
    procedure take_bit is
    begin
      if mosi = 'X' then unknown := true; ignoring := true; return; end if;
      if spi_mosi_sig'last_event < MIN_STABLE then unstable := true; end if;
      sck_rise := now;
      shift := (shift * 2) mod 65536;
      if mosi = '1' then shift := shift + 1; end if;
    end procedure;

    procedure header_bit is
    begin
      take_bit;
      if ignoring then return; end if;
      header := header + 1;
      if header = 8 then
        command := shift; shift := 0;
        ignoring := command /= READ_CMD and command /= WRITE_CMD;
      elsif header = 24 then
        addr := shift; first_addr := shift;
      end if;
    end procedure;

    procedure data_bit is
    begin
      if command = WRITE_CMD then take_bit; end if;
      if ignoring then return; end if;
      bits := (bits + 1) mod 8;
      if bits /= 0 then return; end if;
      if command = WRITE_CMD then commit(shift mod 256); end if;
      addr := (addr + 1) mod 65536;
      if count < 65536 then count := count + 1; end if;
    end procedure;

    procedure select_chip is
    begin
      selected := true; ignoring := false; touched := true; cs_seen := 2;
      cs_fall := now; sck_rise := now - MIN_STABLE;
      command := 0; first_addr := 0; header := 0; count := 0; bits := 0; shift := 0;
      if sck = '1' then wrong_idle := true; end if;
      if sck = 'X' then unknown := true; ignoring := true; end if;
    end procedure;

    procedure clock_edge is
    begin
      touched := true;
      if sck = 'X' then unknown := true; ignoring := true; end if;
      if ignoring then return; end if;
      if (header > 0 and now - sck_edge < MIN_LEVEL) or now - cs_fall < MIN_LEVEL then too_fast := true; end if;
      if sck = '1' then
        if header < 24 then header_bit; else data_bit; end if;
      elsif header = 24 and command = READ_CMD then
        if (mem(addr) / 2 ** (7 - bits)) mod 2 = 1 then spi_miso_sig <= '1'; else spi_miso_sig <= '0'; end if;
      end if;
    end procedure;
  begin
    load_seed;
    loop
      cs := to_x01(spi_cs_sig); sck := to_x01(spi_sck_sig); mosi := to_x01(spi_mosi_sig);
      if selected and spi_mosi_sig'event and now > 0 ns and now - sck_rise < MIN_STABLE then unstable := true; touched := true; end if;
      if cs /= cs_was then
        if selected and cs = 'X' then unknown := true; end if;
        if cs = '0' and cs_was = '1' then
          select_chip;
        elsif cs = '1' or selected then
          selected := false; touched := true;
          if cs = '1' and cs_seen = 0 then cs_seen := 1; end if;
          spi_miso_sig <= 'Z';
        end if;
      end if;
      if sck /= sck_was then
        if selected and (sck_was /= 'X' or sck = 'X') and not (now = cs_fall and sck = '0') then clock_edge; end if;
        sck_edge := now;
      end if;
      cs_was := cs; sck_was := sck;
      if touched and (now >= flush_at or (spi_flush_commands and not selected)) then
        flush_log; flush_state;
        flush_at := now + FLUSH_TIME;
      end if;
      if touched then
        wait on spi_cs_sig, spi_sck_sig, spi_mosi_sig for flush_at - now;
      else
        wait on spi_cs_sig, spi_sck_sig, spi_mosi_sig;
      end if;
    end loop;
  end process;

  -- TEST BENCH
  process
    variable h : time := 50 ns; variable l : line; variable r : std_logic_vector(7 downto 0);
    procedure say(s : string) is begin write(l, s); writeline(output, l); end procedure;
    procedure sel is begin spi_cs_sig <= '0'; wait for 100 ns; end procedure;
    procedure show(name : string) is
      file f : text; variable sl : line; begin
      file_open(f, spi_state_file, read_mode); readline(f, sl); file_close(f);
      say(name & ": " & sl.all); end procedure;
    procedure desel(name : string) is begin
      wait for 100 ns; spi_cs_sig <= '1'; wait for 100 ns;
      if spi_miso_sig /= 'Z' then say("MISO not released"); end if;
      wait for 250 us; show(name); end procedure;
    procedure bits(v : std_logic_vector) is begin
      for i in v'range loop spi_mosi_sig <= v(i); wait for h; spi_sck_sig <= '1'; r := r(6 downto 0) & spi_miso_sig; wait for h; spi_sck_sig <= '0'; end loop; end procedure;
    procedure rd is begin bits(x"00"); say("  got " & to_hstring(r)); end procedure;
  begin
    wait for 1 us; show("before CS is high"); spi_sck_sig <= '0'; spi_mosi_sig <= '0'; spi_cs_sig <= '1'; wait for 1 us;
    if scen = "perf" then h := 25 ns; sel; bits(x"020000");
      for i in 0 to 199999 loop bits(std_logic_vector(to_unsigned((i + i / 65536) mod 256, 8))); end loop; desel("perf"); std.env.finish; end if;
    sel; bits(x"030000"); rd; rd; desel("read 2");
    sel; bits(x"02000221"); desel("write 21 at 2");
    sel; bits(x"030000"); rd; rd; rd; desel("read back");
    sel; bits(x"02FFFFA53C"); desel("wrap write");
    sel; bits(x"03FFFF"); rd; rd; rd; desel("wrap read");
    sel; bits(x"020005"); bits("1111111"); desel("7 bit write");
    sel; bits(x"02000677"); bits("101"); desel("byte and 3 bits");
    sel; bits(x"030005"); rd; rd; desel("check partials");
    sel; bits(x"0500"); desel("command 05");
    sel; bits("00000"); desel("5 clocks");
    sel; desel("no clocks");
    h := 20 ns; sel; bits(x"030000"); rd; desel("25 MHz"); h := 50 ns;
    sel; bits(x"020000"); wait for h; spi_sck_sig <= '1'; wait for 5 ns; spi_cs_sig <= '1'; spi_mosi_sig <= not spi_mosi_sig; wait for h; spi_sck_sig <= '0'; desel("mosi late, with CS");
    sel; for i in 0 to 7 loop wait for h; spi_sck_sig <= '1'; spi_mosi_sig <= not spi_mosi_sig; wait for h; spi_sck_sig <= '0'; end loop; desel("mosi on rise");
    spi_sck_sig <= '1'; wait for 1 us; sel; spi_sck_sig <= '0'; wait for h; bits(x"030000"); rd; desel("sck idles high");
    sel; bits("0000X"); desel("unknown mosi");
    sel; bits(x"030000"); rd; desel("recovers");
    spi_sck_sig <= 'X'; wait for 1 us; sel; spi_sck_sig <= '0'; wait for h; bits(x"02000399"); desel("unknown sck");
    std.env.finish;
  end process;
end;
