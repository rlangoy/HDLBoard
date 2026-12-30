    // Paste inside the module, after its ports.
    reg [7:0] pattern_mem [0:15];

    initial begin
        $readmemh("pattern.hex", pattern_mem);
    end
