// Press BTNC to send 'A', BTNU to send 'B' over RS-232 (8N1, 115200 baud)
// on UART_TXD, to the RS232 terminal (Settings > Board & I/O; opening this
// example turns it on): Start, and read the characters there. On a real
// Nexys A7, give UART_TXD the pin the master XDC calls UART_RXD_OUT: the
// board's own USB-UART.
// A button press while a frame is still being sent is ignored.
// On a busy server the simulation runs slowly, so quick button presses can
// reach the design while a frame is still being sent: they are ignored too.
module keyUartTx #(
    parameter CLOCK_FREQ = 100_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       CLK100MHZ,
    input  wire       BTNC,
    input  wire       BTNU,
    output wire       UART_TXD
);

    localparam [7:0] CHAR_A = 8'h41;  // ASCII 'A'
    localparam [7:0] CHAR_B = 8'h42;  // ASCII 'B'

    // The buttons as they were on the previous clock edge: a press is the
    // edge where a button goes from released (0) to pressed (1).
    reg  [1:0] key_prev = 2'b00;
    wire       key0_pressed;
    wire       key1_pressed;

    reg  [7:0] tx_data  = 8'h00;
    reg        tx_start = 1'b0;
    wire       tx_busy;

    UART_Tx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) Transmitter (
        .Clk(CLK100MHZ),
        .Reset(1'b0),
        .Data(tx_data),
        .Start(tx_start),
        .Tx(UART_TXD),
        .Busy(tx_busy),
        .Complete()
    );

    assign key0_pressed = (key_prev[0] == 1'b0 && BTNC == 1'b1);
    assign key1_pressed = (key_prev[1] == 1'b0 && BTNU == 1'b1);

    // Picks the character for the pressed button and gives the transmitter
    // a one-clock Start pulse, but only when it is idle.
    always @(posedge CLK100MHZ) begin : CharacterSelector
        key_prev <= {BTNU, BTNC};
        tx_start <= 1'b0;

        if (tx_busy == 1'b0) begin
            if (key0_pressed) begin
                tx_data  <= CHAR_A;
                tx_start <= 1'b1;
            end else if (key1_pressed) begin
                tx_data  <= CHAR_B;
                tx_start <= 1'b1;
            end
        end
    end

endmodule
