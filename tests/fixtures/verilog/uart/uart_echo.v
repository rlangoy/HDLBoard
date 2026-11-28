// SPDX-License-Identifier: GPL-2.0-only
// The textbook first UART echo (docs/impl_rs232_terminal.md § 13), for the RS232 terminal's
// integration tests: what arrives on UART_RXD goes back out on UART_TXD, and the last byte
// received is shown on LEDR[7:0]. No FIFO, on purpose.
// 115200 baud from a 50 MHz clock: 434 clock cycles per bit.
module uart_echo(
  input        CLOCK_50,
  input  [3:0] KEY_N,
  input        UART_RXD,
  output       UART_TXD,
  output [9:0] LEDR
);
  localparam CLKS_PER_BIT = 434;
  localparam IDLE = 0, START = 1, DATA = 2, STOP = 3;
  reg [1:0] rx_state = IDLE;
  reg [1:0] rx_sync = 2'b11;
  reg [9:0] rx_count = 0;
  reg [2:0] rx_bit = 0;
  reg [7:0] rx_shift = 0;
  reg       rx_done = 0;

  reg [1:0] tx_state = IDLE;
  reg [9:0] tx_count = 0;
  reg [2:0] tx_bit = 0;
  reg [7:0] tx_shift = 0;
  reg       tx_line = 1'b1;

  assign UART_TXD = tx_line;
  assign LEDR = {2'b00, rx_shift};

  always @(posedge CLOCK_50) begin
    rx_sync <= {rx_sync[0], UART_RXD};
    rx_done <= 1'b0;
    case (rx_state)
      IDLE: if (rx_sync[1] == 1'b0) begin rx_state <= START; rx_count <= 0; end
      START:
        if (rx_count == CLKS_PER_BIT / 2) begin
          if (rx_sync[1] == 1'b0) begin rx_state <= DATA; rx_count <= 0; rx_bit <= 0; end
          else rx_state <= IDLE;
        end else rx_count <= rx_count + 1;
      DATA:
        if (rx_count == CLKS_PER_BIT - 1) begin
          rx_count <= 0;
          rx_shift <= {rx_sync[1], rx_shift[7:1]};
          if (rx_bit == 7) rx_state <= STOP; else rx_bit <= rx_bit + 1;
        end else rx_count <= rx_count + 1;
      STOP:
        if (rx_count == CLKS_PER_BIT - 1) begin rx_state <= IDLE; rx_done <= 1'b1; end
        else rx_count <= rx_count + 1;
    endcase
  end

  always @(posedge CLOCK_50) begin
    case (tx_state)
      IDLE: begin
        tx_line <= 1'b1;
        if (rx_done) begin tx_shift <= rx_shift; tx_state <= START; tx_count <= 0; end
      end
      START: begin
        tx_line <= 1'b0;
        if (tx_count == CLKS_PER_BIT - 1) begin tx_count <= 0; tx_bit <= 0; tx_state <= DATA; end
        else tx_count <= tx_count + 1;
      end
      DATA: begin
        tx_line <= tx_shift[tx_bit];
        if (tx_count == CLKS_PER_BIT - 1) begin
          tx_count <= 0;
          if (tx_bit == 7) tx_state <= STOP; else tx_bit <= tx_bit + 1;
        end else tx_count <= tx_count + 1;
      end
      STOP: begin
        tx_line <= 1'b1;
        if (tx_count == CLKS_PER_BIT - 1) tx_state <= IDLE;
        else tx_count <= tx_count + 1;
      end
    endcase
  end
endmodule
