// Reads and writes an SPI memory, one byte for each press.
//
// BTNC with SW8 off: reads the byte at the address.
// BTNC with SW8 on:  writes SW7..SW0 to the address.
// LED7..LED0 show the byte, and the address goes to the next one.
// BTNU goes back to address 00.
//
// The memory is a chip outside the design: on the board it is
// the SPI Memory panel, a 23LC512. It names the last address,
// and its first bytes come from spi_data.hex.
//
// For each byte, CS_N goes low and 32 bits are sent, one for
// each SCK: the command, 00, the address and the byte.
//   READ :  03  00  address  00     the byte comes back on MISO
//                                   during the last 00
//   WRITE:  02  00  address  byte
module spiMemory (
    input  wire        CLK100MHZ,
    input  wire        BTNC,
    input  wire        BTNU,
    input  wire [15:0] SW,
    output wire [15:0] LED,

    output wire        SPI_CS_N,
    output wire        SPI_SCK,
    output wire        SPI_MOSI,
    input  wire        SPI_MISO
);

    // SCK changes every 50 clocks: 100 MHz / (2 * 50) = 1 MHz.
    localparam HALF_PERIOD = 50;
    reg [5:0] count = 0;

    reg cs_n = 1;             // 0 while a command is sent
    reg sck  = 0;

    // The switches and the buttons, in step with the clock.
    reg [7:0] switches        = 0;
    reg       write_mode      = 0;  // SW8
    reg       step_key        = 0;  // 1 while BTNC is pressed
    reg       step_key_before = 0;  // as it was the last time
    reg       reset_key       = 0;  // 1 while BTNU is pressed

    reg [7:0]  address = 0;   // of the next byte
    reg        reading = 0;   // the command is READ

    reg [31:0] send    = 0;   // the left bit goes out first
    reg [7:0]  receive = 0;   // filled from the right
    reg [5:0]  bits    = 0;   // how many bits are done
    reg [7:0]  data    = 0;   // the byte on the LEDs

    always @(posedge CLK100MHZ) begin
        if (count < HALF_PERIOD - 1) begin
            count <= count + 1;               // wait
        end else begin
            count <= 0;

            switches   <= SW[7:0];
            write_mode <= SW[8];
            step_key   <= BTNC;
            reset_key  <= BTNU;

            if (cs_n) begin
                // Between two commands: look at the buttons.
                bits <= 0;
                step_key_before <= step_key;

                if (reset_key) begin
                    address <= 0;
                end else if (step_key && !step_key_before) begin
                    // BTNC was just pressed: start to read or write.
                    cs_n <= 0;
                    if (write_mode) begin
                        reading <= 0;
                        send    <= {8'h02, 8'h00, address, switches};
                        data    <= switches;
                    end else begin
                        reading <= 1;
                        send    <= {8'h03, 8'h00, address, 8'h00};
                    end
                end

            end else if (sck) begin
                // SCK goes low: put the next bit on MOSI.
                sck  <= 0;
                send <= {send[30:0], 1'b0};

            end else if (bits < 32) begin
                // SCK goes high: the memory takes the bit on MOSI, and we take the bit on MISO.
                sck     <= 1;
                receive <= {receive[6:0], SPI_MISO};
                bits    <= bits + 1;

            end else begin
                // All 32 bits are done.
                cs_n    <= 1;
                address <= address + 1;       // 00 comes after FF
                if (reading) data <= receive; // the last 8 bits
            end
        end
    end

    assign SPI_CS_N = cs_n;
    assign SPI_SCK  = sck;
    assign SPI_MOSI = send[31];

    assign LED = {8'h00, data};  // the LEDs to the left are off

endmodule
