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

    reg         clk = 0;
    reg         btnC = 0;
    reg         btnU = 0;
    reg  [15:0] sw = 0;
    wire [15:0] led;
    wire [7:0]  data = led[7:0];  // the byte on the LEDs

    spiMemory uut (
        .clk      (clk),
        .btnC     (btnC),
        .btnU     (btnU),
        .sw       (sw),
        .led      (led),
        .SPI_CS_N (SPI_CS_N),
        .SPI_SCK  (SPI_SCK),
        .SPI_MOSI (SPI_MOSI),
        .SPI_MISO (SPI_MISO)
    );

    always #5 clk = ~clk;  // 100 MHz

    task press_btnC;
        begin
            btnC <= 1;
            #40000;  // 40 us
            btnC <= 0;
            #20000;
        end
    endtask

    initial begin
        // btnC reads the five letters of HELLO.
        repeat (5) press_btnC;

        // btnC with sw8 on writes the character on the switches: !
        sw <= {8'h01, "!"};
        press_btnC;

        $finish;
    end

endmodule
