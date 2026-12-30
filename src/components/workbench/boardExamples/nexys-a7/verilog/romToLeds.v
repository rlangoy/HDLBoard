// A ROM with 16 bytes from pattern.hex: SW[3:0] chooses the address,
// LED[7:0] shows the byte. Open pattern.hex in Files, change a byte
// and press Start again.
module romToLeds (
    input  wire [15:0] SW,
    output wire [15:0] LED
);
    reg [7:0] pattern_mem [0:15];

    initial begin
        $readmemh("pattern.hex", pattern_mem);
    end

    assign LED[7:0] = pattern_mem[SW[3:0]];
    assign LED[15:8] = 0;          // unused LEDs off
endmodule
