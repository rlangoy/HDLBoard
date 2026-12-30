// A ROM with 16 bytes from pattern.hex: SW[3:0] chooses the address,
// LEDR[7:0] shows the byte. Open pattern.hex in Files, change a byte
// and press Start again.
module romToLeds (
    input  wire [9:0]  SW,
    output wire [9:0]  LEDR
);
    reg [7:0] pattern_mem [0:15];

    initial begin
        $readmemh("pattern.hex", pattern_mem);
    end

    assign LEDR[7:0] = pattern_mem[SW[3:0]];
    assign LEDR[9:8] = 0;          // unused LEDs off
endmodule
