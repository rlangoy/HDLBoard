// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy
//
// Reference model of the SPI memory with a test bench (docs/impl_spi_memory.md, section 5).
// The part between "MODEL" and "TEST BENCH" is what the generated board testbench gets.
// Needs seed.txt ("0 72" and "1 105", one per line: the bytes "Hi") and no old log.txt.
// Run: iverilog -g2001 -o tb.vvp spi_memory_tb.v && vvp tb.vvp

`timescale 1ns/1ps
module spi_memory_tb;
  reg spi_cs_sig, spi_sck_sig, spi_mosi_sig; reg spi_miso_sig = 1'bz; integer spi_max_writes; reg spi_flush_commands; reg [1023:0] spi_seed_file, spi_log_file, spi_state_file;
  initial begin spi_seed_file="seed.txt"; spi_log_file="log.txt"; spi_state_file="state.txt"; spi_flush_commands = $test$plusargs("spi_flush_commands"); if (!$value$plusargs("max=%d", spi_max_writes)) spi_max_writes=1000000; end
  // MODEL
  // The SPI memory (docs/impl_spi_memory.md § 5), the twin of the VHDL one: a 23LC512 in SPI
  // mode 0, sequential mode, commands READ (03) and WRITE (02).
  localparam SPI_FLUSH_TIME = 100000;                     // ns
  localparam SPI_MIN_LEVEL = 25, SPI_MIN_STABLE = 10;     // ns, from the data sheet
  localparam SPI_READ = 3, SPI_WRITE = 2;
  reg [7:0]  spi_mem [0:65535];
  reg        spi_changed [0:65535];                       // written, but not in the log yet
  reg [15:0] spi_queue [0:65535];                         // the same addresses, in order
  integer spi_queued = 0, spi_logged = 0, spi_f, spi_i, spi_at, spi_value;
  reg spi_ready = 0, spi_cs_was = 1'bx, spi_sck_was = 1'bx, spi_mosi_was = 1'bx;
  realtime spi_sck_edge = 0, spi_sck_rise = 0, spi_cs_fall = 0, spi_mosi_edge = 0;
  integer spi_cs_seen = 0;                                // 0: CS_N not high yet, 1: high, 2: a command has begun
  reg spi_selected = 0, spi_ignoring = 0;
  reg spi_touched = 1;                                    // something to report; the first state always
  reg [7:0] spi_command = 0;
  reg [15:0] spi_first_addr = 0, spi_addr = 0, spi_shift = 0;
  integer spi_header = 0, spi_count = 0, spi_bits = 0;
  reg spi_too_fast = 0, spi_unstable = 0, spi_wrong_idle = 0, spi_unknown = 0, spi_full = 0;

  // A file that does not open is tried again at the next flush: nothing is dropped.
  // A "." ends each group: only a whole group is the memory as it was at one moment.
  task spi_flush_log;
    begin
      spi_f = 0;
      if (spi_queued > 0) spi_f = $fopen(spi_log_file, "a");
      if (spi_f != 0) begin
        spi_full = spi_logged >= spi_max_writes;
        for (spi_i = 0; spi_i < spi_queued; spi_i = spi_i + 1) begin
          spi_changed[spi_queue[spi_i]] = 0;
          if (!spi_full) begin
            $fdisplay(spi_f, "%0d %0d", spi_queue[spi_i], spi_mem[spi_queue[spi_i]]);
            spi_logged = spi_logged + 1;
          end
        end
        if (!spi_full) $fdisplay(spi_f, ".");
        $fclose(spi_f);
        spi_queued = 0;
      end
    end
  endtask

  task spi_flush_state;
    begin
      spi_f = $fopen(spi_state_file, "w");
      if (spi_f != 0) begin
        $fdisplay(spi_f, "%0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d", spi_cs_seen, spi_selected, spi_command, spi_first_addr,
          spi_header, spi_count, spi_bits, spi_too_fast, spi_unstable, spi_wrong_idle, spi_unknown, spi_full, spi_queued);
        $fclose(spi_f);
        spi_touched = spi_queued > 0;
      end
    end
  endtask

  task spi_commit(input [7:0] value);
    if (spi_mem[spi_addr] !== value) begin
      spi_mem[spi_addr] = value;
      if (!spi_changed[spi_addr]) begin
        spi_changed[spi_addr] = 1; spi_queue[spi_queued] = spi_addr; spi_queued = spi_queued + 1;
      end
    end
  endtask

  // The next bit from MOSI into `spi_shift`.
  task spi_take_bit;
    if (spi_mosi_sig !== 1'b0 && spi_mosi_sig !== 1'b1) begin spi_unknown = 1; spi_ignoring = 1; end
    else begin
      if ($realtime - spi_mosi_edge < SPI_MIN_STABLE) spi_unstable = 1;
      spi_sck_rise = $realtime;
      spi_shift = {spi_shift[14:0], spi_mosi_sig};
    end
  endtask

  task spi_header_bit;
    begin
      spi_take_bit;
      if (!spi_ignoring) begin
        spi_header = spi_header + 1;
        if (spi_header == 8) begin
          spi_command = spi_shift[7:0]; spi_shift = 0;
          spi_ignoring = spi_command != SPI_READ && spi_command != SPI_WRITE;
        end else if (spi_header == 24) begin
          spi_addr = spi_shift; spi_first_addr = spi_shift;
        end
      end
    end
  endtask

  task spi_data_bit;
    begin
      if (spi_command == SPI_WRITE) spi_take_bit;
      if (!spi_ignoring) begin
        spi_bits = (spi_bits + 1) % 8;
        if (spi_bits == 0) begin
          if (spi_command == SPI_WRITE) spi_commit(spi_shift[7:0]);
          spi_addr = spi_addr + 1;
          if (spi_count < 65536) spi_count = spi_count + 1;
        end
      end
    end
  endtask

  task spi_select_chip;
    begin
      spi_selected = 1; spi_ignoring = 0; spi_touched = 1; spi_cs_seen = 2;
      spi_cs_fall = $realtime; spi_sck_rise = $realtime - SPI_MIN_STABLE;
      spi_command = 0; spi_first_addr = 0; spi_header = 0; spi_count = 0; spi_bits = 0; spi_shift = 0;
      if (spi_sck_sig === 1'b1) spi_wrong_idle = 1;
      if (spi_sck_sig !== 1'b0 && spi_sck_sig !== 1'b1) begin spi_unknown = 1; spi_ignoring = 1; end
    end
  endtask

  task spi_clock_edge;
    begin
      spi_touched = 1;
      if (spi_sck_sig !== 1'b0 && spi_sck_sig !== 1'b1) begin spi_unknown = 1; spi_ignoring = 1; end
      if (!spi_ignoring) begin
        if ((spi_header > 0 && $realtime - spi_sck_edge < SPI_MIN_LEVEL) || $realtime - spi_cs_fall < SPI_MIN_LEVEL) spi_too_fast = 1;
        if (spi_sck_sig) begin
          if (spi_header < 24) spi_header_bit; else spi_data_bit;
        end else if (spi_header == 24 && spi_command == SPI_READ) spi_miso_sig <= spi_mem[spi_addr][7 - spi_bits];
      end
    end
  endtask

  // One look at the three inputs after any of them changed.
  task spi_step;
    begin
      if (spi_mosi_sig !== spi_mosi_was) begin
        spi_mosi_edge = $realtime;
        if (spi_selected && $realtime - spi_sck_rise < SPI_MIN_STABLE) begin spi_unstable = 1; spi_touched = 1; end
      end
      if (spi_cs_sig !== spi_cs_was) begin
        if (spi_selected && spi_cs_sig !== 1'b1) spi_unknown = 1;
        if (spi_cs_sig === 1'b0 && spi_cs_was === 1'b1) spi_select_chip;
        else if (spi_cs_sig === 1'b1 || spi_selected) begin
          spi_selected = 0; spi_touched = 1;
          if (spi_cs_sig === 1'b1 && spi_cs_seen == 0) spi_cs_seen = 1;
          spi_miso_sig <= 1'bz;
        end
      end
      if (spi_sck_sig !== spi_sck_was) begin
        if (spi_selected && (spi_sck_was === 1'b0 || spi_sck_was === 1'b1 || (spi_sck_sig !== 1'b0 && spi_sck_sig !== 1'b1))
            && !($realtime == spi_cs_fall && spi_sck_sig === 1'b0)) spi_clock_edge;
        spi_sck_edge = $realtime;
      end
      spi_cs_was = spi_cs_sig; spi_sck_was = spi_sck_sig; spi_mosi_was = spi_mosi_sig;
    end
  endtask

  always @(spi_cs_sig or spi_sck_sig or spi_mosi_sig) if (spi_ready) begin
    spi_step;
    if (spi_flush_commands && spi_touched && !spi_selected) begin spi_flush_log; spi_flush_state; end
  end

  initial begin
    #1;
    for (spi_i = 0; spi_i < 65536; spi_i = spi_i + 1) begin spi_mem[spi_i] = 0; spi_changed[spi_i] = 0; end
    spi_f = $fopen(spi_seed_file, "r");
    if (spi_f == 0) begin $display("Error: SPI memory: its bytes could not be read. Press Start again."); $finish_and_return(1); end
    else begin
      while ($fscanf(spi_f, "%d %d", spi_at, spi_value) == 2) spi_mem[spi_at] = spi_value;
      $fclose(spi_f);
    end
    spi_ready = 1;
    spi_step;
    forever begin
      wait (spi_touched);
      spi_flush_log; spi_flush_state;
      #(SPI_FLUSH_TIME);
    end
  end

  // TEST BENCH
  integer h=50, k, f, n; reg [7:0] r; reg [8*80-1:0] sl;
  task sel; begin spi_cs_sig <= 0; #100; end endtask
  task desel(input [8*20-1:0] name); begin #100 spi_cs_sig <= 1; #100; if (spi_miso_sig !== 1'bz) $display("MISO not released"); #250000 show(name); end endtask
  task show(input [8*20-1:0] name); begin f=$fopen("state.txt","r"); n=$fgets(sl,f); $fclose(f); $write("%0s: %0s", name, sl); end endtask
  task bits(input integer c, input [39:0] v); for (k=c-1;k>=0;k=k-1) begin spi_mosi_sig <= v[k]; #h spi_sck_sig <= 1; r={r[6:0],spi_miso_sig}; #h spi_sck_sig <= 0; end endtask
  task rd; begin bits(8,0); $display("  got %h", r); end endtask
  integer i;
  initial begin
    #1000 show("before CS is high"); spi_sck_sig<=0; spi_mosi_sig<=0; spi_cs_sig<=1; #1000;
    if ($test$plusargs("perf")) begin h=25; sel; bits(24,24'h020000); for (i=0;i<200000;i=i+1) bits(8,(i+i/65536)%256); desel("perf"); $finish(0); end
    sel; bits(24,24'h030000); rd; rd; desel("read 2");
    sel; bits(32,32'h02000221); desel("write 21 at 2");
    sel; bits(24,24'h030000); rd; rd; rd; desel("read back");
    sel; bits(40,40'h02FFFFA53C); desel("wrap write");
    sel; bits(24,24'h03FFFF); rd; rd; rd; desel("wrap read");
    sel; bits(24,24'h020005); bits(7,7'h7f); desel("7 bit write");
    sel; bits(32,32'h02000677); bits(3,3'b101); desel("byte and 3 bits");
    sel; bits(24,24'h030005); rd; rd; desel("check partials");
    sel; bits(16,16'h0500); desel("command 05");
    sel; bits(5,0); desel("5 clocks");
    sel; desel("no clocks");
    h=20; sel; bits(24,24'h030000); rd; desel("25 MHz"); h=50;
    sel; bits(24,24'h020000); #h spi_sck_sig<=1; #5 spi_cs_sig<=1; spi_mosi_sig<=~spi_mosi_sig; #h spi_sck_sig<=0; desel("mosi late, with CS");
    sel; for (i=0;i<8;i=i+1) begin #h spi_sck_sig<=1; spi_mosi_sig<=~spi_mosi_sig; #h spi_sck_sig<=0; end desel("mosi on rise");
    spi_sck_sig<=1; #1000 sel; spi_sck_sig<=0; #h bits(24,24'h030000); rd; desel("sck idles high");
    sel; bits(5,5'b0000x); desel("unknown mosi");
    sel; bits(24,24'h030000); rd; desel("recovers");
    spi_sck_sig<=1'bx; #1000 sel; spi_sck_sig<=0; #h bits(32,32'h02000399); desel("unknown sck");
    $finish(0);
  end
endmodule
