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

    reg         CLOCK_50 = 0;
    reg  [3:0]  KEY_N = 4'b1111;  // 0 is pressed
    reg  [9:0]  SW = 0;
    wire [9:0]  LEDR;
    wire [7:0]  data = LEDR[7:0];  // the byte on the LEDs

    spiMemory uut (
        .CLOCK_50 (CLOCK_50),
        .KEY_N    (KEY_N),
        .SW       (SW),
        .LEDR     (LEDR),
        .SPI_CS_N (SPI_CS_N),
        .SPI_SCK  (SPI_SCK),
        .SPI_MOSI (SPI_MOSI),
        .SPI_MISO (SPI_MISO)
    );

    always #10 CLOCK_50 = ~CLOCK_50;  // 50 MHz

    task press(input integer button);
        begin
            KEY_N[button] <= 0;
            #40000;  // 40 us
            KEY_N[button] <= 1;
            #20000;
        end
    endtask

    initial begin
        // KEY0 reads the five letters of HELLO.
        repeat (5) press(0);

        // KEY0 with SW8 on writes the character on the switches: !
        SW <= {2'b01, "!"};
        press(0);

        $finish;
    end

endmodule
