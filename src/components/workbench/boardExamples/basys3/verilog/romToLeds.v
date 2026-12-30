// A ROM with 16 bytes from pattern.hex: sw[3:0] chooses the address,
// led[7:0] shows the byte. Open pattern.hex in Files, change a byte
// and press Start again.
module romToLeds (
    input  wire [15:0] sw,
    output wire [15:0] led
);
    reg [7:0] pattern_mem [0:15];

    initial begin
        $readmemh("pattern.hex", pattern_mem);
    end

    assign led[7:0] = pattern_mem[sw[3:0]];
    assign led[15:8] = 0;          // unused LEDs off
endmodule
