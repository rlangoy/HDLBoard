// Shows the SPI signals in the waveform when spiMemory reads and writes.
//
// The SPI memory is the one in the SPI Memory panel, and is not in this file.
// It starts with the text HELLO, from spi_hello.hex.
//
// Press Start, and then Waveform. The panel then shows HELLO!
`timescale 1ns/1ps

module spiMemory_tb (
    // The wires to the SPI memory.
    output SPI_CS_N,
    output SPI_SCK,
    output SPI_MOSI,
    input  SPI_MISO
);

    reg         CLK100MHZ = 0;
    reg         BTNC = 0;
    reg         BTNU = 0;
    reg  [15:0] SW = 0;
    wire [15:0] LED;
    wire [7:0]  data = LED[7:0];  // the byte on the LEDs

    spiMemory uut (
        .CLK100MHZ (CLK100MHZ),
        .BTNC      (BTNC),
        .BTNU      (BTNU),
        .SW        (SW),
        .LED       (LED),
        .SPI_CS_N  (SPI_CS_N),
        .SPI_SCK   (SPI_SCK),
        .SPI_MOSI  (SPI_MOSI),
        .SPI_MISO  (SPI_MISO)
    );

    always #5 CLK100MHZ = ~CLK100MHZ;  // 100 MHz

    task press_BTNC;
        begin
            BTNC <= 1;
            #40000;  // 40 us
            BTNC <= 0;
            #20000;
        end
    endtask

    initial begin
        // BTNC reads the five letters of HELLO.
        repeat (5) press_BTNC;

        // BTNC with SW8 on writes the character on the switches: !
        SW <= {8'h01, "!"};
        press_BTNC;

        $finish;
    end

endmodule
