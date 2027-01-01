// Writes a byte to an SPI memory and reads it back.
//   KEY0 : writes SW7..SW0 to address 0
//   KEY1 : reads address 0 and shows the byte on LEDR7..LEDR0
// A test design: the SPI memory's integration tests write and read with it.
//
// Both commands are four bytes, with CS_N low for all of them:
//   WRITE : 02, address high, address low, the byte to store
//   READ  : 03, address high, address low, then one byte for the answer
// A key press while a command is being sent is ignored.
module spiMemoryLeds (
    input  wire       CLOCK_50,
    input  wire [3:0] KEY_N,
    input  wire [9:0] SW,
    output wire [9:0] LEDR,

    output wire       SPI_CS_N,
    output wire       SPI_SCK,
    output wire       SPI_MOSI,
    input  wire       SPI_MISO
);

    localparam [7:0]  WRITE_CMD  = 8'h02;
    localparam [7:0]  READ_CMD   = 8'h03;
    localparam [15:0] ADDRESS    = 16'h0000;
    localparam [1:0]  LAST_BYTE  = 2'd3;
    localparam [1:0]  PAUSE_TIME = 2'd3;  // CS_N must be high for 25 ns between commands

    localparam [1:0] IDLE     = 2'd0,
                     TRANSFER = 2'd1,
                     PAUSE    = 2'd2;
    reg [1:0] State = IDLE;

    // The keys as they were on the previous clock edge: a press is the
    // edge where a key goes from released (1) to pressed (0).
    reg  [1:0] key_prev = 2'b11;
    wire       write_pressed;
    wire       read_pressed;

    // The four bytes of the command, the next one to send at the left end.
    reg [31:0] command    = 32'h0;
    reg        is_read    = 1'b0;
    reg [1:0]  byte_index = 2'd0;
    reg [1:0]  pause_cnt  = 2'd0;

    reg        cs_n     = 1'b1;
    reg        start    = 1'b0;
    wire       done;
    wire [7:0] received;
    reg  [7:0] led_byte = 8'h00;

    SpiMaster #(
        .HALF_PERIOD(2)
    ) Master (
        .Clk(CLOCK_50),
        .Start(start),
        .DataOut(command[31:24]),
        .DataIn(received),
        .Done(done),
        .SCK(SPI_SCK),
        .MOSI(SPI_MOSI),
        .MISO(SPI_MISO)
    );

    assign SPI_CS_N  = cs_n;
    assign LEDR[7:0] = led_byte;
    assign LEDR[9:8] = 2'b00;

    assign write_pressed = (key_prev[0] == 1'b1 && KEY_N[0] == 1'b0);
    assign read_pressed  = (key_prev[1] == 1'b1 && KEY_N[1] == 1'b0);

    always @(posedge CLOCK_50) begin : CommandSender
        key_prev <= KEY_N[1:0];
        start    <= 1'b0;                         // low unless set below

        case (State)

            IDLE: begin
                byte_index <= 2'd0;
                if (write_pressed || read_pressed) begin
                    if (write_pressed)
                        command <= {WRITE_CMD, ADDRESS, SW[7:0]};
                    else
                        command <= {READ_CMD, ADDRESS, 8'h00};
                    is_read <= !write_pressed;
                    cs_n    <= 1'b0;
                    start   <= 1'b1;
                    State   <= TRANSFER;
                end
            end

            TRANSFER: begin
                if (done == 1'b1) begin
                    if (byte_index == LAST_BYTE) begin
                        if (is_read) begin
                            led_byte <= received;
                        end
                        cs_n      <= 1'b1;
                        pause_cnt <= 2'd0;
                        State     <= PAUSE;
                    end else begin
                        byte_index <= byte_index + 2'd1;
                        command    <= {command[23:0], 8'h00};
                        start      <= 1'b1;
                    end
                end
            end

            PAUSE: begin
                if (pause_cnt == PAUSE_TIME)
                    State <= IDLE;
                else
                    pause_cnt <= pause_cnt + 2'd1;
            end

            default: State <= IDLE;

        endcase
    end

endmodule
