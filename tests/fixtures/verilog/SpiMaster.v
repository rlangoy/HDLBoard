// Sends one byte to an SPI device and receives one at the same time, in SPI
// mode 0, most significant bit first.
//
// The four steps of SPI mode 0, as the states below do them:
//   IDLE     : SCK is low. Start puts the first bit on MOSI.
//   SCK_LOW  : the bit on MOSI is given time to settle.
//   SCK_HIGH : SCK went high: the device reads MOSI, and we read MISO.
//              When SCK goes low again, the next bit is put on MOSI.
//   FINISH   : all 8 bits are sent. SCK is kept low for half an SCK period
//              more, so that CS_N may go high at Done.
//
//   Start : one-clock pulse; DataOut is stored when Start is seen in IDLE.
//   Done  : one-clock pulse when the byte is sent and DataIn holds the one
//           received. Start the next byte, or take CS_N high.
//
// CS_N belongs to the design that uses SpiMaster, because one command is
// several bytes: CS_N stays low for all of them.
module SpiMaster #(
    // Clocks SCK is low, and clocks it is high: 2 clocks of 20 ns are 40 ns.
    // The 23LC512 needs at least 25 ns of each.
    parameter HALF_PERIOD = 2
) (
    input  wire       Clk,
    input  wire       Start,
    input  wire [7:0] DataOut,

    output wire [7:0] DataIn,
    output reg        Done,

    output wire       SCK,
    output wire       MOSI,
    input  wire       MISO
);

    // The states of the transfer. The waveform shows State by these names.
    localparam [1:0] IDLE     = 2'd0,
                     SCK_LOW  = 2'd1,
                     SCK_HIGH = 2'd2,
                     FINISH   = 2'd3;
    reg [1:0] State = IDLE;

    integer   ClkCnt = 0;
    wire      TimeIsUp;         // SCK has been low, or high, long enough
    reg [2:0] BitCnt = 3'd0;    // bits sent so far

    reg [7:0] SendReg    = 8'h00;   // its left bit is on MOSI
    reg [7:0] ReceiveReg = 8'h00;   // MISO comes in at the right

    initial Done = 1'b0;

    assign SCK      = (State == SCK_HIGH);
    assign MOSI     = SendReg[7];
    assign DataIn   = ReceiveReg;
    assign TimeIsUp = (ClkCnt == HALF_PERIOD - 1);

    always @(posedge Clk) begin : ByteTransfer
        Done <= 1'b0;                             // low unless set below

        if (State == IDLE || TimeIsUp)
            ClkCnt <= 0;
        else
            ClkCnt <= ClkCnt + 1;

        case (State)

            IDLE: begin
                if (Start == 1'b1) begin
                    SendReg <= DataOut;           // the first bit is now on MOSI
                    BitCnt  <= 3'd0;
                    State   <= SCK_LOW;
                end
            end

            SCK_LOW: begin
                if (TimeIsUp) begin               // SCK goes high: read MISO
                    ReceiveReg <= {ReceiveReg[6:0], MISO};
                    State      <= SCK_HIGH;
                end
            end

            SCK_HIGH: begin
                if (TimeIsUp) begin               // SCK goes low: on to the next bit
                    SendReg <= {SendReg[6:0], 1'b0};
                    if (BitCnt == 3'd7) begin
                        State <= FINISH;
                    end else begin
                        BitCnt <= BitCnt + 3'd1;
                        State  <= SCK_LOW;
                    end
                end
            end

            FINISH: begin
                if (TimeIsUp) begin
                    Done  <= 1'b1;
                    State <= IDLE;
                end
            end

        endcase
    end

endmodule
