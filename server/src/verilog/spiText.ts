// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The SPI memory in the Verilog board wrapper (docs/impl_spi_memory.md § 5), the twin of the
 * VHDL one (engines/vhdlSpiText.ts). The model is the tested one of
 * docs/impl_files_for_spi_memory/spi_memory_tb.v, word for word; a unit test compares them.
 * Plain Verilog-2001, so every generation the project options offer compiles it. Each part is
 * `''` without a memory. Pure.
 */

import { SPI_BENCH_UNIT } from '../engines/spiPins.js';
import type { SpiPinNames } from '../spi/spiFrame.js';
import { SPI_MAX_WRITES } from '../spi/spiLimits.js';

/** `.SPI_SCK(spi_sck_sig)`: by the spelling the design declared, as the board ports. */
export function spiConnections(spi: SpiPinNames | undefined): string[] {
  if (spi === undefined) return [];
  return [`.${spi.cs}(spi_cs_sig)`, `.${spi.sck}(spi_sck_sig)`, `.${spi.mosi}(spi_mosi_sig)`, `.${spi.miso}(spi_miso_sig)`];
}

/** The four wires, and the file names from the command line. */
export function spiDeclarations(spi: SpiPinNames | undefined): string {
  if (spi === undefined) return '';
  return `  // The SPI memory's wires (docs/impl_spi_memory.md § 5); nothing drives MISO until it answers.
  wire spi_cs_sig, spi_sck_sig, spi_mosi_sig;
  reg  spi_miso_sig = 1'bz;
  reg [1023:0] spi_seed_file, spi_log_file, spi_state_file;
  integer spi_max_writes;
  reg spi_flush_commands;                                 // write the files after each command too
  initial begin
    if (!$value$plusargs("spi_seed_file=%s", spi_seed_file)) spi_seed_file = 0;
    if (!$value$plusargs("spi_log_file=%s", spi_log_file)) spi_log_file = 0;
    if (!$value$plusargs("spi_state_file=%s", spi_state_file)) spi_state_file = 0;
    if (!$value$plusargs("spi_max_writes=%d", spi_max_writes)) spi_max_writes = ${SPI_MAX_WRITES};
    spi_flush_commands = $test$plusargs("spi_flush_commands");
  end`;
}

const MODEL = `  // The SPI memory (docs/impl_spi_memory.md § 5), the twin of the VHDL one: a 23LC512 in SPI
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

  // The next bit from MOSI into \`spi_shift\`.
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
  end`;

export const spiProcesses = (spi: SpiPinNames | undefined): string => (spi === undefined ? '' : MODEL);

/** The file of the module HDLBoard writes around a student's testbench for the memory. */
export const SPI_BENCH_FILE_NAME = `${SPI_BENCH_UNIT}.v`;

/** `testbench`, by its own name, with the memory on its four ports (docs/impl_spi_memory.md § 5). */
export function spiBenchText(testbench: string, spi: SpiPinNames): string {
  return ['`timescale 1ns/1ps', `module ${SPI_BENCH_UNIT};`, spiDeclarations(spi), `  ${testbench} ${testbench} (${spiConnections(spi).join(', ')});`, MODEL, 'endmodule', ''].join('\n');
}
