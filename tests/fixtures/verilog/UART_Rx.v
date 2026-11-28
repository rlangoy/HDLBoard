// Receives one byte at a time as RS-232 8N1: a start bit (0), 8 data
// bits (LSB first) and a stop bit (1). The line is high when idle.
//   Valid      : one-clock pulse when Data holds a new byte
//   FrameError : one-clock pulse when the stop bit was 0
module UART_Rx #(
    parameter CLOCK_FREQ = 50_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       Clk,
    input  wire       Reset,
    input  wire       Rx,

    output reg  [7:0] Data       = 8'h00,
    output reg        Valid      = 1'b0,
    output reg        FrameError = 1'b0
);

    // Number of clock cycles in one UART bit
    localparam CLKS_PER_BIT  = CLOCK_FREQ / BAUD_RATE;
    localparam CLKS_HALF_BIT = CLKS_PER_BIT / 2;

    localparam [1:0] IDLE      = 2'd0,
                     START_BIT = 2'd1,
                     DATA_BITS = 2'd2,
                     STOP_BIT  = 2'd3;
    reg [1:0] State = IDLE;

    // Synchronize the asynchronous Rx input to Clk
    reg RxMeta = 1'b1;
    reg RxSync = 1'b1;

    integer   ClkCnt   = 0;
    reg [2:0] BitIndex = 3'd0;

    reg [7:0] ReceivedByte = 8'h00;

    // Two flip-flops reduce the risk of metastability affecting the receiver.
    always @(posedge Clk) begin : Synchronizer
        RxMeta <= Rx;
        RxSync <= RxMeta;
    end

    always @(posedge Clk) begin : Receiver
        // Valid and FrameError are pulses lasting one clock cycle.
        Valid      <= 1'b0;
        FrameError <= 1'b0;

        if (Reset == 1'b1) begin
            State  <= IDLE;
            ClkCnt <= 0;
        end else begin
            case (State)

                // Wait for the start bit.
                IDLE: begin
                    ClkCnt <= 0;

                    if (RxSync == 1'b0)
                        State <= START_BIT;
                end

                // Check the middle of the start bit.
                START_BIT: begin
                    if (ClkCnt == CLKS_HALF_BIT - 1) begin
                        ClkCnt <= 0;

                        if (RxSync == 1'b0) begin
                            BitIndex <= 3'd0;
                            State    <= DATA_BITS;
                        end else begin
                            State <= IDLE;  // False start
                        end
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

                // Read one data bit every bit period, LSB first.
                DATA_BITS: begin
                    if (ClkCnt == CLKS_PER_BIT - 1) begin
                        ClkCnt <= 0;

                        ReceivedByte[BitIndex] <= RxSync;

                        if (BitIndex == 3'd7)
                            State <= STOP_BIT;
                        else
                            BitIndex <= BitIndex + 1;
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

                // A high stop bit means that the byte is complete.
                STOP_BIT: begin
                    if (ClkCnt == CLKS_PER_BIT - 1) begin
                        ClkCnt <= 0;
                        State  <= IDLE;

                        if (RxSync == 1'b1) begin
                            Data  <= ReceivedByte;
                            Valid <= 1'b1;
                        end else begin
                            FrameError <= 1'b1;
                        end
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

            endcase
        end
    end

endmodule
