// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The RS232 terminal's models in the VHDL board testbench (docs/impl_rs232_terminal.md § 5.1):
 * a transmitter that drives the design's Rx pin from a queue file, and a receiver that decodes
 * its Tx pin into a log, both 115200 8N1 in simulated time. Each part is `''` without a
 * model, so a run without the terminal gets exactly the testbench it always had. Pure.
 */

import type { UartConnection } from './uartPins.js';
import { UART_BIT_PS, UART_MAX_EVENTS, UART_OPEN_RETRIES } from './boardTiming.js';

const hasModel = (uart: UartConnection | undefined): uart is UartConnection => uart !== undefined && (uart.rx !== undefined || uart.tx !== undefined);

/** The generics the runs pass the file names in; appended to the testbench's generic list. */
export function uartGenerics(uart: UartConnection | undefined): string {
  if (!hasModel(uart)) return '';
  return `;
    uart_in_file     : string  := "";
    uart_ack_file    : string  := "";
    uart_rx_file     : string  := "";
    uart_max_events  : integer := ${UART_MAX_EVENTS}`;
}

/** The two line signals and the bit time. */
export function uartSignals(uart: UartConnection | undefined): string {
  if (!hasModel(uart)) return '';
  return `

  -- The RS232 terminal's lines (docs/impl_rs232_terminal.md § 5.1): idle high.
  signal uart_rxd_sig : std_logic := '1';
  signal uart_txd_sig : std_logic;
  constant UART_BIT   : time := ${UART_BIT_PS} ps;`;
}

/** `uart_rxd => uart_rxd_sig`: the formals in lower case, like every board port (VHDL ignores case). */
export function uartAssociations(uart: UartConnection | undefined): string[] {
  if (uart === undefined) return [];
  return [
    ...(uart.rx === undefined ? [] : [`${uart.rx.toLowerCase()} => uart_rxd_sig`]),
    ...(uart.tx === undefined ? [] : [`${uart.tx.toLowerCase()} => uart_txd_sig`]),
  ];
}

const TRANSMITTER = `

  -- The terminal's transmitter (docs/impl_rs232_terminal.md § 5.1): drives the design's
  -- Rx pin from the queue in uart_in_file, one byte per line "<seq> <value>", and writes
  -- the last byte sent into uart_ack_file the moment its stop bit is over.
  uart_to_design : process
    file fq, fa : text;
    variable status : file_open_status;
    variable lq, la : line;
    variable seq, value, rest : integer;
    variable ok, found : boolean;
    variable sent_seq : integer := 0;
    variable ack_written : boolean := true;
    -- False when the file would not open; it is tried again on the next pass.
    impure function write_ack return boolean is
    begin
      file_open(status, fa, uart_ack_file, write_mode);
      if status /= open_ok then return false; end if;
      write(la, sent_seq); writeline(fa, la); file_close(fa);
      return true;
    end function;
  begin
    loop
      if not ack_written then
        ack_written := write_ack;
      end if;
      found := false;
      file_open(status, fq, uart_in_file, read_mode);
      if status = open_ok then
        while not endfile(fq) and not found loop
          readline(fq, lq);
          read(lq, seq, ok);
          next when not ok or seq <= sent_seq;
          read(lq, value, ok);
          found := ok and value >= 0 and value <= 255;
        end loop;
        file_close(fq);
      end if;
      if found then
        uart_rxd_sig <= '0';                       -- start bit
        wait for UART_BIT;
        rest := value;
        for i in 0 to 7 loop                       -- data, LSB first
          if rest mod 2 = 1 then uart_rxd_sig <= '1'; else uart_rxd_sig <= '0'; end if;
          rest := rest / 2;
          wait for UART_BIT;
        end loop;
        uart_rxd_sig <= '1';                       -- stop bit
        wait for UART_BIT;
        sent_seq := seq;
        ack_written := write_ack;
        wait for UART_BIT;                         -- one idle bit after each byte
      else
        wait for poll_interval_ns * 1 ns;
      end if;
    end loop;
  end process;`;

const RECEIVER = `

  -- The terminal's receiver (docs/impl_rs232_terminal.md § 5.1): decodes the design's Tx
  -- pin, 8N1, each bit sampled at its centre, into uart_rx_file. A frame starts only on a
  -- fall from a line seen high.
  uart_from_design : process
    file fr : text;
    variable status : file_open_status;
    variable lr : line;
    variable value, events, lost : integer := 0;
    variable unknown, idle_seen, warned : boolean := false;
    -- Appends one line, tried ${UART_OPEN_RETRIES} times. A line that still cannot be written is counted,
    -- reported in the log with the next one that can (an L line), and once on the console.
    procedure log_event(entry : string) is
    begin
      for attempt in 1 to ${UART_OPEN_RETRIES} loop
        file_open(status, fr, uart_rx_file, append_mode);
        if status = open_ok then
          if lost > 0 then write(lr, string'("L ")); write(lr, lost); writeline(fr, lr); lost := 0; end if;
          write(lr, entry); writeline(fr, lr);
          file_close(fr);
          return;
        end if;
      end loop;
      lost := lost + 1;
      if not warned then
        warned := true;
        report "RS232 terminal: a received byte could not be passed on; the terminal may miss some" severity warning;
      end if;
    end procedure;
  begin
    loop
      if to_x01(uart_txd_sig) /= '1' then
        wait until to_x01(uart_txd_sig) = '1';
      end if;
      if not idle_seen then idle_seen := true; log_event("I"); end if;
      wait on uart_txd_sig;
      if to_x01(uart_txd_sig) = '0' then
        wait for UART_BIT / 2;                     -- centre of the start bit
        if to_x01(uart_txd_sig) = '0' then
          value := 0; unknown := false;
          for i in 0 to 7 loop
            wait for UART_BIT;
            case to_x01(uart_txd_sig) is
              when '1' => value := value + 2 ** i;
              when '0' => null;
              when others => unknown := true;
            end case;
          end loop;
          wait for UART_BIT;                       -- centre of the stop bit
          if to_x01(uart_txd_sig) = 'X' then unknown := true; end if;
          if events < uart_max_events then
            events := events + 1;
            if unknown then log_event("U");
            elsif to_x01(uart_txd_sig) = '1' then log_event("R " & integer'image(value));
            else log_event("F " & integer'image(value));
            end if;
            if events = uart_max_events then log_event("O"); end if;
          end if;
        end if;                                    -- a glitch, not a start bit: ignored
      end if;
    end loop;
  end process;`;

/** The models the run has: the transmitter for an Rx pin, the receiver for a Tx pin. */
export function uartProcesses(uart: UartConnection | undefined): string {
  if (uart === undefined) return '';
  return `${uart.rx === undefined ? '' : TRANSMITTER}${uart.tx === undefined ? '' : RECEIVER}`;
}
