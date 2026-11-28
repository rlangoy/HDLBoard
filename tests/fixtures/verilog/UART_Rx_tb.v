// Sends 'A' (0x41) to UART_Rx as one RS-232 frame, then 'B' (0x42) with a
// stop bit of 0. Open the waveform and follow the receiver's FSM through
// IDLE -> START_BIT -> DATA_BITS -> STOP_BIT -> IDLE: Valid pulses after
// 'A', FrameError after 'B', and Data keeps 'A'.
//
// The baud rate is raised to 5 Mbaud so one bit lasts only 10 clocks
// (200 ns) and both frames fit in a short, readable waveform.
module UART_Rx_tb;

    localparam CLOCK_FREQ   = 50_000_000;
    localparam BAUD_RATE    = 5_000_000;  // 10 clocks per bit
    localparam CLOCK_PERIOD = 20;         // ns
    localparam BIT_PERIOD   = 10 * CLOCK_PERIOD;
    localparam [7:0] CHAR_A = 8'h41;      // ASCII 'A'
    localparam [7:0] CHAR_B = 8'h42;      // ASCII 'B'

    reg        clock_50 = 1'b0;
    reg        rx       = 1'b1;  // the line is high when idle
    wire [7:0] data;
    wire       valid;
    wire       frame_error;
    integer    valid_count = 0;  // Valid pulses seen so far
    integer    error_count = 0;  // FrameError pulses seen so far

    UART_Rx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) uut (
        .Clk(clock_50),
        .Reset(1'b0),
        .Rx(rx),
        .Data(data),
        .Valid(valid),
        .FrameError(frame_error)
    );

    always #(CLOCK_PERIOD / 2) clock_50 = !clock_50;

    // Counts the one-clock pulses, so the stimulus can check each frame gave one.
    always @(posedge clock_50) begin : PulseCounter
        if (valid == 1'b1)
            valid_count <= valid_count + 1;
        if (frame_error == 1'b1)
            error_count <= error_count + 1;
    end

    // One frame on rx: the start bit, 8 data bits LSB first, the stop bit.
    task send_frame(input [7:0] value, input stop_bit);
        integer i;
        begin
            rx = 1'b0;
            #(BIT_PERIOD);
            for (i = 0; i < 8; i = i + 1) begin
                rx = value[i];
                #(BIT_PERIOD);
            end
            rx = stop_bit;
            #(BIT_PERIOD);
            rx = 1'b1;
            #(2 * BIT_PERIOD);
        end
    endtask

    initial begin : Stimulus
        #(5 * CLOCK_PERIOD);

        $display("Sending 'A' (0x41) with a stop bit of 1");
        send_frame(CHAR_A, 1'b1);
        if (data !== CHAR_A || valid_count != 1 || error_count != 0)
            $display("FAIL: 'A' should give one Valid pulse and Data = 'A'");

        $display("Sending 'B' (0x42) with a stop bit of 0: a framing error");
        send_frame(CHAR_B, 1'b0);
        if (data !== CHAR_A || valid_count != 1 || error_count != 1)
            $display("FAIL: 'B' should give one FrameError pulse and leave Data at 'A'");

        $display("Done: Data still holds 'A', the last good byte");
        $finish;
    end

endmodule
