// Shows each byte the RS232 terminal (Settings > Board & I/O; opening this
// example turns it on) sends on the LEDs. Start, and send from the
// terminal's Send field: every character arrives on UART_RXD as one RS-232
// frame (8N1, 115200 baud), and UART_Rx hands it over as a byte. On a real
// Nexys A7, give UART_RXD the pin the master XDC calls UART_TXD_IN: the
// board's own USB-UART.
//   LED7..LED0 : the last byte received, LED0 its least significant
//                bit: 'A' (8'h41) lights LED6 and LED0
//   LED8       : lit after a frame whose stop bit was 0 (a framing
//                error: the sender uses another baud rate)
//   LED9       : toggles at every byte, so the same byte twice shows too
module uartRxLeds #(
    parameter CLOCK_FREQ = 100_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire        CLK100MHZ,
    input  wire        UART_RXD,
    output wire [15:0] LED
);

    wire [7:0] rx_data;
    wire       rx_valid;
    wire       rx_error;

    reg        byte_seen = 1'b0;  // toggles at every byte received
    reg        bad_frame = 1'b0;  // the last frame had a framing error

    UART_Rx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) Receiver (
        .Clk(CLK100MHZ),
        .Reset(1'b0),
        .Rx(UART_RXD),
        .Data(rx_data),
        .Valid(rx_valid),
        .FrameError(rx_error)
    );

    // How the last frame went: a good byte toggles byte_seen and clears
    // the error; a framing error sets it.
    always @(posedge CLK100MHZ) begin : FrameStatus
        if (rx_valid == 1'b1) begin
            byte_seen <= ~byte_seen;
            bad_frame <= 1'b0;
        end else if (rx_error == 1'b1) begin
            bad_frame <= 1'b1;
        end
    end

    assign LED[7:0]   = rx_data;
    assign LED[8]     = bad_frame;
    assign LED[9]     = byte_seen;
    assign LED[15:10] = 6'b0;

endmodule
