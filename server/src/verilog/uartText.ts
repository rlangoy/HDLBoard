// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's models in the Verilog board wrapper (docs/impl_rs232_terminal.md § 5.2),
 * the twins of the VHDL ones (engines/vhdlUartText.ts): a transmitter that drives the design's
 * Rx pin from a queue file, and a receiver that decodes its Tx pin into a log, 115200 8N1 in
 * simulated time. Written as plain Verilog-2001, so every generation the project options offer
 * compiles it. Each part is `''` without a model. Pure.
 */

import { UART_BIT_PS, UART_MAX_EVENTS, UART_OPEN_RETRIES, verilogDelay } from '../engines/boardTiming.js';
import type { UartConnection } from '../engines/uartPins.js';

const hasModel = (uart: UartConnection | undefined): uart is UartConnection => uart !== undefined && (uart.rx !== undefined || uart.tx !== undefined);

/** `.UART_RXD(uart_rxd_sig)`: by the spelling the design declared, as the board ports. */
export function uartConnections(uart: UartConnection | undefined): string[] {
  if (uart === undefined) return [];
  return [
    ...(uart.rx === undefined ? [] : [`.${uart.rx}(uart_rxd_sig)`]),
    ...(uart.tx === undefined ? [] : [`.${uart.tx}(uart_txd_sig)`]),
  ];
}

/** The two lines, the bit time, and the file names from the command line. */
export function uartDeclarations(uart: UartConnection | undefined): string {
  if (!hasModel(uart)) return '';
  return `  // The RS232 terminal (docs/impl_rs232_terminal.md § 5.2): its lines idle high, 115200 8N1.
  reg  uart_rxd_sig = 1'b1;
  wire uart_txd_sig;
  localparam real UART_BIT = ${verilogDelay(UART_BIT_PS)};   // ns at the wrapper's 1ns/1ps
  reg [1023:0] uart_in_file, uart_ack_file, uart_rx_file;
  integer uart_max_events;
  initial begin
    if (!$value$plusargs("uart_in_file=%s", uart_in_file)) uart_in_file = 0;
    if (!$value$plusargs("uart_ack_file=%s", uart_ack_file)) uart_ack_file = 0;
    if (!$value$plusargs("uart_rx_file=%s", uart_rx_file)) uart_rx_file = 0;
    if (!$value$plusargs("uart_max_events=%d", uart_max_events)) uart_max_events = ${UART_MAX_EVENTS};
  end`;
}

const TRANSMITTER = `  // The terminal's transmitter: drives the design's Rx pin from the queue in uart_in_file, one
  // byte per line "<seq> <value>", and writes the last byte sent into uart_ack_file the moment
  // its stop bit is over. Nonblocking drives: a design clocked on the same instant samples
  // the old level, every time.
  integer uart_q, uart_a, uart_seq, uart_value, uart_scan, uart_bit, uart_sent_seq = 0;
  reg [8*40-1:0] uart_line;
  reg uart_found, uart_ack_written = 1;
  task uart_write_ack;
    begin
      uart_a = $fopen(uart_ack_file, "w");
      uart_ack_written = uart_a != 0;
      if (uart_ack_written) begin $fdisplay(uart_a, "%0d", uart_sent_seq); $fclose(uart_a); end
    end
  endtask
  initial begin
    #1;
    forever begin
      if (!uart_ack_written) uart_write_ack;
      uart_found = 0;
      uart_q = $fopen(uart_in_file, "r");
      if (uart_q != 0) begin
        while (!uart_found && $fgets(uart_line, uart_q) != 0) begin
          uart_scan = $sscanf(uart_line, "%d %d", uart_seq, uart_value);
          if (uart_scan == 2 && uart_seq > uart_sent_seq && uart_value >= 0 && uart_value <= 255) uart_found = 1;
        end
        $fclose(uart_q);
      end
      if (uart_found) begin
        uart_rxd_sig <= 1'b0;
        #(UART_BIT);
        for (uart_bit = 0; uart_bit < 8; uart_bit = uart_bit + 1) begin
          uart_rxd_sig <= uart_value[uart_bit];
          #(UART_BIT);
        end
        uart_rxd_sig <= 1'b1;
        #(UART_BIT);
        uart_sent_seq = uart_seq;
        uart_write_ack;
        #(UART_BIT);
      end else begin
        #(poll_interval_ns * 1);
      end
    end
  end`;

const RECEIVER = `  // The terminal's receiver: decodes the design's Tx pin, 8N1, each bit sampled at its
  // centre, into uart_rx_file. A frame starts only on a fall from a line seen high.
  integer uart_r, uart_events = 0, uart_lost = 0, uart_i, uart_try;
  reg [7:0] uart_byte;
  reg uart_unknown, uart_idle_seen = 0, uart_logged, uart_warned = 0;
  // One line "<code>" or "<code> <value>" (value < 0: none), tried ${UART_OPEN_RETRIES} times; one that
  // cannot be written is counted, reported with the next that can, and once on the console.
  task uart_log(input [7:0] code, input integer value);
    begin
      uart_logged = 0;
      for (uart_try = 0; uart_try < ${UART_OPEN_RETRIES} && !uart_logged; uart_try = uart_try + 1) begin
        uart_r = $fopen(uart_rx_file, "a");
        if (uart_r != 0) begin
          if (uart_lost > 0) begin $fdisplay(uart_r, "L %0d", uart_lost); uart_lost = 0; end
          if (value < 0) $fdisplay(uart_r, "%c", code); else $fdisplay(uart_r, "%c %0d", code, value);
          $fclose(uart_r);
          uart_logged = 1;
        end
      end
      if (!uart_logged) begin
        uart_lost = uart_lost + 1;
        if (!uart_warned) begin
          uart_warned = 1;
          $display("Warning: RS232 terminal: a received byte could not be passed on; the terminal may miss some");
        end
      end
    end
  endtask
  initial begin
    #1;
    forever begin
      wait (uart_txd_sig === 1'b1);
      if (!uart_idle_seen) begin uart_idle_seen = 1; uart_log("I", -1); end
      @(uart_txd_sig);
      if (uart_txd_sig === 1'b0) begin
        #(UART_BIT / 2);
        if (uart_txd_sig === 1'b0) begin
          uart_unknown = 0;
          for (uart_i = 0; uart_i < 8; uart_i = uart_i + 1) begin
            #(UART_BIT);
            uart_byte[uart_i] = uart_txd_sig;
            if (uart_txd_sig !== 1'b0 && uart_txd_sig !== 1'b1) uart_unknown = 1;
          end
          #(UART_BIT);
          if (uart_txd_sig !== 1'b0 && uart_txd_sig !== 1'b1) uart_unknown = 1;
          if (uart_events < uart_max_events) begin
            uart_events = uart_events + 1;
            if (uart_unknown) uart_log("U", -1);
            else if (uart_txd_sig === 1'b1) uart_log("R", uart_byte);
            else uart_log("F", uart_byte);
            if (uart_events == uart_max_events) uart_log("O", -1);
          end
        end
      end
    end
  end`;

/** The models the run has: the transmitter for an Rx pin, the receiver for a Tx pin. */
export function uartProcesses(uart: UartConnection | undefined): string {
  if (uart === undefined) return '';
  return [uart.rx === undefined ? '' : TRANSMITTER, uart.tx === undefined ? '' : RECEIVER].filter((part) => part !== '').join('\n\n');
}
