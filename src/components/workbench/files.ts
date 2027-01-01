// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/* ------------------------------------------------------------------ *
 * The built-in source files: the DE1-SoC top-level entity plus a few
 * small example designs, each in VHDL and Verilog (the Verilog ones sit in
 * `verilog/`). A fresh workspace starts with only the two top-level files
 * (STARTER_FILES); the rest are offered by the Examples pane (examples.ts),
 * which copies one into the Files panel when it is opened.
 * ------------------------------------------------------------------ */

/** The folders of the file tree: designs by language, VHDL testbenches kept out of runs, and memory files. */
export type FileFolder = 'vhdl' | 'verilog' | 'work' | 'memory';

export interface VhdlFile {
  id: string;
  name: string;
  /** Folder the file tree groups it under. */
  folder: FileFolder;
  content: string;
}

const DE1_SOC_VHD = `library ieee;
use ieee.std_logic_1164.all;

-- The real DE1-SoC top-level interface: these are the board's own pin
-- names, not a stand-in for them, so this file can go straight into
-- Quartus with only a pin assignment added. Every port here is optional
-- for the simulator — a design that only declares SW and LEDR is a
-- perfectly normal first lab.
entity DE1_SoC is
    port (
        CLOCK_50 : in  std_logic;
        SW       : in  std_logic_vector(9 downto 0);
        KEY_N    : in  std_logic_vector(3 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);
        HEX0_N   : out std_logic_vector(6 downto 0);
        HEX1_N   : out std_logic_vector(6 downto 0);
        HEX2_N   : out std_logic_vector(6 downto 0);
        HEX3_N   : out std_logic_vector(6 downto 0);
        HEX4_N   : out std_logic_vector(6 downto 0);
        HEX5_N   : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of DE1_SoC is
begin
    -- LEDR <= SW; the first thing every student wires up.
    LEDR <= SW;

    -- Blank until you add your own 7-segment logic — active low, so
    -- all-ones is "off".
    HEX0_N <= (others => '1');
    HEX1_N <= (others => '1');
    HEX2_N <= (others => '1');
    HEX3_N <= (others => '1');
    HEX4_N <= (others => '1');
    HEX5_N <= (others => '1');
end architecture;
`;

const BLINK_TEST_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- The real DE1-SoC top-level interface: these are the board's own pin
-- names, not a stand-in for them, so this file can go straight into
-- Quartus with only a pin assignment added. Every port here is optional
-- for the simulator — a design that only declares SW and LEDR is a
-- perfectly normal first lab.
entity blinkTest is
    port (
        CLOCK_500Hz : in  std_logic;
        SW          : in  std_logic_vector(9 downto 0);
        KEY_N       : in  std_logic_vector(3 downto 0);
        LEDR        : out std_logic_vector(9 downto 0);
        HEX0_N      : out std_logic_vector(6 downto 0);
        HEX1_N      : out std_logic_vector(6 downto 0);
        HEX2_N      : out std_logic_vector(6 downto 0);
        HEX3_N      : out std_logic_vector(6 downto 0);
        HEX4_N      : out std_logic_vector(6 downto 0);
        HEX5_N      : out std_logic_vector(6 downto 0)
    );
end entity;

architecture rtl of blinkTest is

    -- 500 Hz clock -> 500 cycles per second
    -- For 2 Hz blink (LED toggles every 250 ms):
    -- Toggle period = 1 / (2 * 2 Hz) = 250 ms
    -- Cycles per toggle = 0.25 s * 500 = 125
    constant TOGGLE_COUNT : integer := 125;

    signal counter   : integer range 0 to TOGGLE_COUNT - 1 := 0;
    signal led_state : std_logic := '0';

begin

    process(CLOCK_500Hz)
    begin
        if rising_edge(CLOCK_500Hz) then
            if counter = TOGGLE_COUNT - 1 then
                counter   <= 0;
                led_state <= not led_state;
            else
                counter <= counter + 1;
            end if;
        end if;
    end process;

    -- Drive all 10 LEDs with the same blinking signal
    LEDR <= (others => led_state);

end architecture;
`;

const KEY_COUNTER_2_LED_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- KEY_N(0) counts up, KEY_N(1) resets; the count is shown on LEDR(7 downto 0).
entity keyCouter2Led is
    port (
        CLOCK_50 : in  std_logic;
        KEY_N    : in  std_logic_vector(3 downto 0);
        LEDR     : out std_logic_vector(9 downto 0)
    );
end entity keyCouter2Led;

architecture rtl of keyCouter2Led is
    signal count : unsigned(7 downto 0) := (others => '0');

begin

    -- A flip-flop is built from one clock edge, plus an optional
    -- asynchronous reset or set tested as a level before it. KEY_N(0) is the
    -- clock (a press is its falling edge); KEY_N(1) is the reset, active low.
    counter : process (KEY_N)
    begin
        if KEY_N(1) = '0' then
            count <= (others => '0');          -- KEY_N(1) held: reset
        elsif falling_edge(KEY_N(0)) then
            count <= count + 1;                -- KEY_N(0) pressed: count up
        end if;
    end process;

    LEDR(7 downto 0) <= std_logic_vector(count);
    LEDR(9 downto 8) <= (others => '0');           -- unused LEDs off

end architecture rtl;
`;

/** Key Counter to LED with two clocks: SIM-only on purpose, it shows what synthesis rejects (docs/impl_sim_only_warnings.md § 3.4). */
const KEY_COUNTER_TWO_CLOCKS_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- KEY0 counts up, KEY1 counts down; the count is shown on LEDR(7 downto 0).
--
-- SIM-ONLY ON PURPOSE: this is what NOT to write for an FPGA. It runs in
-- the simulator, but synthesis rejects it, so HDLBoard labels it SIM-only.
--
-- Why: the process below reacts to two clock edges, one per key. A register
-- (a flip-flop) on the FPGA has ONE clock input. It allows one clock edge,
-- plus an optional asynchronous reset or set, and nothing more. There is no
-- flip-flop that can count on the edges of two different clocks, so
-- synthesis stops with "can't infer register for count ... because its
-- behavior depends on the edges of multiple distinct clocks".
--
-- How to do it on the board: use ONE clock (CLOCK_50), and sample the keys
-- on it: a press is a key that was released one clock ago and is pressed
-- now. keyCounter7Seg.vhdl does exactly that.
entity keyCounterTwoClocks is
    port (
        KEY_N : in  std_logic_vector(3 downto 0);
        LEDR  : out std_logic_vector(9 downto 0)
    );
end entity keyCounterTwoClocks;

architecture rtl of keyCounterTwoClocks is
    signal count : unsigned(7 downto 0) := (others => '0');
    signal up    : std_logic;   -- '1' while KEY0 is pressed
    signal down  : std_logic;   -- '1' while KEY1 is pressed

begin

    up   <= not KEY_N(0);       -- the keys are active low
    down <= not KEY_N(1);

    counter : process (up, down)
    begin
        if rising_edge(up) then         -- first clock: KEY0 pressed
            count <= count + 1;
        elsif rising_edge(down) then    -- second clock: KEY1 pressed -> error
            count <= count - 1;
        end if;
    end process;

    LEDR(7 downto 0) <= std_logic_vector(count);
    LEDR(9 downto 8) <= (others => '0');           -- unused LEDs off

end architecture rtl;
`;

const DE1_SOC_V = `// The real DE1-SoC top-level interface: these are the board's own pin
// names, not a stand-in for them, so this file can go straight into
// Quartus with only a pin assignment added. Every port here is optional
// for the simulator - a design that only declares SW and LEDR is a
// perfectly normal first lab.
module DE1_SoC (
    input  wire        CLOCK_50,
    input  wire [9:0]  SW,
    input  wire [3:0]  KEY_N,
    output wire [9:0]  LEDR,
    output wire [6:0]  HEX0_N,
    output wire [6:0]  HEX1_N,
    output wire [6:0]  HEX2_N,
    output wire [6:0]  HEX3_N,
    output wire [6:0]  HEX4_N,
    output wire [6:0]  HEX5_N
);
    // LEDR = SW; the first thing every student wires up.
    assign LEDR = SW;

    // Blank until you add your own 7-segment logic - active low, so
    // all-ones is "off".
    assign HEX0_N = 7'b1111111;
    assign HEX1_N = 7'b1111111;
    assign HEX2_N = 7'b1111111;
    assign HEX3_N = 7'b1111111;
    assign HEX4_N = 7'b1111111;
    assign HEX5_N = 7'b1111111;
endmodule
`;

const BLINK_TEST_V = `// The real DE1-SoC top-level interface: these are the board's own pin
// names, not a stand-in for them, so this file can go straight into
// Quartus with only a pin assignment added. Every port here is optional
// for the simulator - a design that only declares SW and LEDR is a
// perfectly normal first lab.
module blinkTest (
    input  wire        CLOCK_500Hz,
    input  wire [9:0]  SW,
    input  wire [3:0]  KEY_N,
    output wire [9:0]  LEDR,
    output wire [6:0]  HEX0_N,
    output wire [6:0]  HEX1_N,
    output wire [6:0]  HEX2_N,
    output wire [6:0]  HEX3_N,
    output wire [6:0]  HEX4_N,
    output wire [6:0]  HEX5_N
);
    // 500 Hz clock -> 500 cycles per second
    // For 2 Hz blink (LED toggles every 250 ms):
    // Toggle period = 1 / (2 * 2 Hz) = 250 ms
    // Cycles per toggle = 0.25 s * 500 = 125
    localparam TOGGLE_COUNT = 125;
    // Wide enough for any TOGGLE_COUNT: a fixed [6:0] would stop at 127 and never
    // reach a larger count, so the LEDs would not blink (the VHDL integer range
    // sizes itself; a Verilog reg does not).
    localparam COUNTER_WIDTH = $clog2(TOGGLE_COUNT + 1);

    reg [COUNTER_WIDTH-1:0] counter = 0;   // counts 0 .. TOGGLE_COUNT-1
    reg       led_state = 1'b0;

    always @(posedge CLOCK_500Hz) begin
        if (counter == TOGGLE_COUNT - 1) begin
            counter   <= 0;
            led_state <= ~led_state;
        end else begin
            counter <= counter + 1'b1;
        end
    end

    // Drive all 10 LEDs with the same blinking signal
    assign LEDR = {10{led_state}};

    // The VHDL original leaves these outputs undriven; Verilog would read
    // them as high-impedance, so they are blanked explicitly (active low).
    assign HEX0_N = 7'b1111111;
    assign HEX1_N = 7'b1111111;
    assign HEX2_N = 7'b1111111;
    assign HEX3_N = 7'b1111111;
    assign HEX4_N = 7'b1111111;
    assign HEX5_N = 7'b1111111;
endmodule
`;

/** ROM to LEDs: the bytes of a memory file, in VHDL through its package (docs/impl_hex_editor.md § 7). */
const ROM_TO_LEDS_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.pattern_pkg.all;

-- A ROM with 16 bytes: SW(3 downto 0) chooses the address,
-- LEDR(7 downto 0) shows the byte. The bytes are in pattern.hex, and
-- pattern_pkg.vhd is a copy of them that VHDL can use. To change a byte,
-- open pattern.hex in Files, edit it, press Update, and then Start.
entity romToLeds is
    port (
        SW   : in  std_logic_vector(9 downto 0);
        LEDR : out std_logic_vector(9 downto 0)
    );
end entity romToLeds;

architecture rtl of romToLeds is
    signal pattern_mem : pattern_mem_t := PATTERN_DATA;

begin

    LEDR(7 downto 0) <= pattern_mem(to_integer(unsigned(SW(3 downto 0))));
    LEDR(9 downto 8) <= (others => '0');           -- unused LEDs off

end architecture rtl;
`;

/** As Generate HDL writes it for pattern.hex, so the HEX editor knows it as its own. */
const PATTERN_PKG_VHD = `-- Generated by HDLBoard from pattern.hex.
-- Change pattern.hex and press Update there: edits in this file are overwritten.
--
-- To use it, write this above your entity:
--     use work.pattern_pkg.all;
-- and this between "architecture ... is" and "begin":
--     signal pattern_mem : pattern_mem_t := PATTERN_DATA;
library ieee;
use ieee.std_logic_1164.all;

package pattern_pkg is
    type pattern_mem_t is array (0 to 15) of std_logic_vector(7 downto 0);

    constant PATTERN_DATA : pattern_mem_t := (
        x"01", x"02", x"04", x"08", x"10", x"20", x"40", x"80",
        x"81", x"42", x"24", x"18", x"18", x"24", x"42", x"81"
    );
end package;
`;

const ROM_TO_LEDS_V = `// A ROM with 16 bytes from pattern.hex: SW[3:0] chooses the address,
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
`;

/** A .hex file of `length` bytes: `bytes`, and then 00. */
const hexFile = (bytes: readonly string[], length: number) => Array.from({ length }, (_, address) => `${bytes[address] ?? '00'}\n`).join('');
const HELLO_BYTES = ['48', '45', '4C', '4C', '4F'];
/** SPI Memory: 00 to 07 at the addresses 00 to 07, then HELLO, and 00 up to the last address of the design. */
const SPI_DATA_HEX = hexFile(['00', '01', '02', '03', '04', '05', '06', '07', ...HELLO_BYTES], 256);
/** SPI Memory Testbench: HELLO, and room for what the design writes after it. */
const SPI_HELLO_HEX = hexFile(HELLO_BYTES, 16);

const PATTERN_HEX = `01
02
04
08
10
20
40
80
81
42
24
18
18
24
42
81
`;

const KEY_COUNTER_2_LED_V = `// KEY_N[0] counts up, KEY_N[1] resets; the count is shown on LEDR[7:0].
module keyCouter2Led (
    input  wire        CLOCK_50,
    input  wire [3:0]  KEY_N,
    output wire [9:0]  LEDR
);
    reg [7:0] count = 8'd0;

    // A flip-flop is built from one clock edge, plus an optional
    // asynchronous reset or set tested first. KEY_N[0] is the clock (a press
    // is its falling edge); KEY_N[1] is the reset, active low.
    always @(negedge KEY_N[0] or negedge KEY_N[1]) begin
        if (!KEY_N[1])
            count <= 8'd0;                 // KEY_N[1] held: reset
        else
            count <= count + 8'd1;         // KEY_N[0] pressed: count up
    end

    assign LEDR[7:0] = count;
    assign LEDR[9:8] = 2'b00;          // unused LEDs off
endmodule
`;

const KEY_COUNTER_TWO_CLOCKS_V = `// KEY0 counts up, KEY1 counts down; the count is shown on LEDR[7:0].
//
// SIM-ONLY ON PURPOSE: this is what NOT to write for an FPGA. It runs in
// the simulator, but synthesis rejects it, so HDLBoard labels it SIM-only.
//
// Why: count is written by two always blocks, each on its own clock edge,
// one per key. A register (a flip-flop) on the FPGA has ONE clock input. It
// allows one clock edge, plus an optional asynchronous reset or set, and
// nothing more. No flip-flop can count on the edges of two different
// clocks, so synthesis stops ("can't resolve multiple constant drivers").
//
// How to do it on the board: use ONE clock (CLOCK_50), and sample the keys
// on it: a press is a key that was released one clock ago and is pressed
// now. keyCounter7Seg.v does exactly that.
module keyCounterTwoClocks (
    input  wire [3:0] KEY_N,
    output wire [9:0] LEDR
);
    reg  [7:0] count = 8'd0;
    wire       up    = ~KEY_N[0];   // 1 while KEY0 is pressed (active low)
    wire       down  = ~KEY_N[1];   // 1 while KEY1 is pressed

    always @(posedge up)                // first clock: KEY0 pressed
        count <= count + 8'd1;

    always @(posedge down)              // second clock: KEY1 pressed -> error
        count <= count - 8'd1;

    assign LEDR[7:0] = count;
    assign LEDR[9:8] = 2'b00;           // unused LEDs off
endmodule
`;

const KEY_COUNTER_7SEG_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- Press KEY0 to count up, KEY1 to reset. The count (00..99) is shown in
-- decimal on HEX1_N (tens) and HEX0_N (ones); the other displays stay blank.
entity keyCounter7Seg is
    port (
        CLOCK_50 : in  std_logic;
        KEY_N    : in  std_logic_vector(3 downto 0);
        HEX0_N   : out std_logic_vector(6 downto 0);
        HEX1_N   : out std_logic_vector(6 downto 0);
        HEX2_N   : out std_logic_vector(6 downto 0);
        HEX3_N   : out std_logic_vector(6 downto 0);
        HEX4_N   : out std_logic_vector(6 downto 0);
        HEX5_N   : out std_logic_vector(6 downto 0)
    );
end entity keyCounter7Seg;

architecture rtl of keyCounter7Seg is

    -- One digit (0..9) to its segments, active low: bit 0 is segment a,
    -- bit 6 is segment g, and '0' lights a segment.
    function to_segments(digit : integer range 0 to 9) return std_logic_vector is
    begin
        case digit is
            when 0 => return "1000000";
            when 1 => return "1111001";
            when 2 => return "0100100";
            when 3 => return "0110000";
            when 4 => return "0011001";
            when 5 => return "0010010";
            when 6 => return "0000010";
            when 7 => return "1111000";
            when 8 => return "0000000";
            when 9 => return "0010000";
        end case;
    end function;

    signal ones     : integer range 0 to 9 := 0;
    signal tens     : integer range 0 to 9 := 0;
    -- The keys as they were on the previous clock edge: a press is the
    -- edge where a key goes from released ('1') to pressed ('0').
    signal key_prev : std_logic_vector(1 downto 0) := "11";

begin

    process (CLOCK_50)
    begin
        if rising_edge(CLOCK_50) then
            key_prev <= KEY_N(1 downto 0);

            if key_prev(1) = '1' and KEY_N(1) = '0' then         -- KEY1: reset
                ones <= 0;
                tens <= 0;
            elsif key_prev(0) = '1' and KEY_N(0) = '0' then      -- KEY0: count up
                if ones = 9 then
                    ones <= 0;
                    if tens = 9 then
                        tens <= 0;                               -- 99 wraps to 00
                    else
                        tens <= tens + 1;
                    end if;
                else
                    ones <= ones + 1;
                end if;
            end if;
        end if;
    end process;

    HEX0_N <= to_segments(ones);
    HEX1_N <= to_segments(tens);

    -- Unused displays: all segments off (active low).
    HEX2_N <= (others => '1');
    HEX3_N <= (others => '1');
    HEX4_N <= (others => '1');
    HEX5_N <= (others => '1');

end architecture rtl;
`;

const KEY_COUNTER_7SEG_V = `// Press KEY0 to count up, KEY1 to reset. The count (00..99) is shown in
// decimal on HEX1_N (tens) and HEX0_N (ones); the other displays stay blank.
module keyCounter7Seg (
    input  wire        CLOCK_50,
    input  wire [3:0]  KEY_N,
    output wire [6:0]  HEX0_N,
    output wire [6:0]  HEX1_N,
    output wire [6:0]  HEX2_N,
    output wire [6:0]  HEX3_N,
    output wire [6:0]  HEX4_N,
    output wire [6:0]  HEX5_N
);
    // One digit (0..9) to its segments, active low: bit 0 is segment a,
    // bit 6 is segment g, and 0 lights a segment.
    function [6:0] to_segments(input [3:0] digit);
        case (digit)
            4'd0: to_segments = 7'b1000000;
            4'd1: to_segments = 7'b1111001;
            4'd2: to_segments = 7'b0100100;
            4'd3: to_segments = 7'b0110000;
            4'd4: to_segments = 7'b0011001;
            4'd5: to_segments = 7'b0010010;
            4'd6: to_segments = 7'b0000010;
            4'd7: to_segments = 7'b1111000;
            4'd8: to_segments = 7'b0000000;
            4'd9: to_segments = 7'b0010000;
            default: to_segments = 7'b1111111;
        endcase
    endfunction

    reg [3:0] ones = 4'd0;
    reg [3:0] tens = 4'd0;
    // The keys as they were on the previous clock edge: a press is the
    // edge where a key goes from released (1) to pressed (0).
    reg [1:0] key_prev = 2'b11;

    always @(posedge CLOCK_50) begin
        key_prev <= KEY_N[1:0];

        if (key_prev[1] && !KEY_N[1]) begin              // KEY1: reset
            ones <= 4'd0;
            tens <= 4'd0;
        end else if (key_prev[0] && !KEY_N[0]) begin     // KEY0: count up
            if (ones == 4'd9) begin
                ones <= 4'd0;
                tens <= (tens == 4'd9) ? 4'd0 : tens + 4'd1; // 99 wraps to 00
            end else begin
                ones <= ones + 4'd1;
            end
        end
    end

    assign HEX0_N = to_segments(ones);
    assign HEX1_N = to_segments(tens);

    // Unused displays: all segments off (active low).
    assign HEX2_N = 7'b1111111;
    assign HEX3_N = 7'b1111111;
    assign HEX4_N = 7'b1111111;
    assign HEX5_N = 7'b1111111;
endmodule
`;

const AND_GATE_VHD = `library ieee;
use ieee.std_logic_1164.all;

entity and_gate is
    port (
        a : in  std_logic;
        b : in  std_logic;
        y : out std_logic
    );
end entity and_gate;

architecture rtl of and_gate is
begin
    y <= a and b;
end architecture rtl;
`;

const AND_GATE_TB_VHD = `library ieee;
use ieee.std_logic_1164.all;

entity and_gate_tb is
end entity and_gate_tb;

architecture sim of and_gate_tb is

    signal a : std_logic := '0';
    signal b : std_logic := '0';
    signal y : std_logic;

begin

    -- Unit Under Test
    uut : entity work.and_gate(rtl)
        port map (
            a => a,
            b => b,
            y => y
        );

    -- Test stimulus and verification
    process
    begin

        -- Test 1: 0 AND 0 = 0
        a <= '0';
        b <= '0';
        wait for 10 ns;

        assert y = '0'
            report "Test 1 failed: 0 AND 0 should be 0"
            severity error;


        -- Test 2: 0 AND 1 = 0
        a <= '0';
        b <= '1';
        wait for 10 ns;

        assert y = '0'
            report "Test 2 failed: 0 AND 1 should be 0"
            severity error;


        -- Test 3: 1 AND 0 = 0
        a <= '1';
        b <= '0';
        wait for 10 ns;

        assert y = '0'
            report "Test 3 failed: 1 AND 0 should be 0"
            severity error;


        -- Test 4: 1 AND 1 = 1
        a <= '1';
        b <= '1';
        wait for 10 ns;

        assert y = '1'
            report "Test 4 failed: 1 AND 1 should be 1"
            severity error;


        report "All tests passed" severity note;

        wait;
    end process;

end architecture sim;
`;

const AND_GATE_V = `module and_gate (
    input  wire a,
    input  wire b,
    output wire y
);
    assign y = a & b;
endmodule
`;

const AND_GATE_TB_V = `// Self-checking testbench: no ports, so it runs on its own (batch mode).
module and_gate_tb;

    reg  a = 1'b0;
    reg  b = 1'b0;
    wire y;

    // Unit Under Test
    and_gate uut (
        .a(a),
        .b(b),
        .y(y)
    );

    integer errors = 0;

    // Test stimulus and verification
    initial begin

        // Test 1: 0 AND 0 = 0
        a = 1'b0;
        b = 1'b0;
        #10;
        if (y !== 1'b0) begin
            $display("ERROR: Test 1 failed: 0 AND 0 should be 0");
            errors = errors + 1;
        end

        // Test 2: 0 AND 1 = 0
        a = 1'b0;
        b = 1'b1;
        #10;
        if (y !== 1'b0) begin
            $display("ERROR: Test 2 failed: 0 AND 1 should be 0");
            errors = errors + 1;
        end

        // Test 3: 1 AND 0 = 0
        a = 1'b1;
        b = 1'b0;
        #10;
        if (y !== 1'b0) begin
            $display("ERROR: Test 3 failed: 1 AND 0 should be 0");
            errors = errors + 1;
        end

        // Test 4: 1 AND 1 = 1
        a = 1'b1;
        b = 1'b1;
        #10;
        if (y !== 1'b1) begin
            $display("ERROR: Test 4 failed: 1 AND 1 should be 1");
            errors = errors + 1;
        end

        if (errors == 0) $display("All tests passed");
        else             $display("%0d test(s) failed", errors);

        $finish;
    end

endmodule
`;

const AND_GATE_TRUTHTABLE_TB_VHD = `-- Tests the AND gate and prints its truth table.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity and_gate_truthtable_tb is
end entity and_gate_truthtable_tb;

architecture sim of and_gate_truthtable_tb is

    signal a : std_logic := '0';
    signal b : std_logic := '0';
    signal y : std_logic;

begin

    -- Device Under Test
    uut : entity work.and_gate
        port map (
            a => a,
            b => b,
            y => y
        );

    -- Test process
    process
        variable pattern : std_logic_vector(1 downto 0);
        variable expected : std_logic;
    begin

        report "AND Truth Table" severity note;
        report "--------------"  severity note;
        report " A   B  |  Y  "  severity note;
        report "--------+-----"  severity note;

        -- Test all four input combinations
        for i in 0 to 3 loop

            -- Generate A and B
            pattern := std_logic_vector(to_unsigned(i, 2));

            a <= pattern(1);
            b <= pattern(0);

            -- Wait for the DUT to respond
            wait for 10 ns;

            -- Calculate expected result
            expected := a and b;

            -- Print truth table row
            report
                std_logic'image(a) & " " &
                std_logic'image(b) & " | " &
                std_logic'image(y)
                severity note;

            -- Check result
            assert y = expected
                report
                    "ERROR: " &
                    std_logic'image(a) & " AND " &
                    std_logic'image(b) & " should be " &
                    std_logic'image(expected) &
                    ", but got " &
                    std_logic'image(y)
                severity error;

        end loop;

        report "--------------" severity note;
        report "All tests passed!" severity note;

        wait;
    end process;

end architecture sim;
`;

const AND_GATE_TRUTHTABLE_TB_V = `// Tests the AND gate and prints its truth table.
\`timescale 1ns/1ps

module and_gate_truthtable_tb;

    reg a;
    reg b;
    wire y;

    // Device Under Test
    and_gate uut (
        .a(a),
        .b(b),
        .y(y)
    );

    integer i;
    integer j;
    reg expected;

    initial begin

        $display("");
        $display("AND Truth Table");
        $display("---------------");
        $display("A B | Y");
        $display("---+---");

        // Test all four input combinations
        for (i = 0; i <= 1; i = i + 1) begin
            for (j = 0; j <= 1; j = j + 1) begin

                a = i;
                b = j;

                #10;

                expected = a & b;

                // Print truth table row
                $display("%d %d | %d", a, b, y);

                // Check result
                if (y !== expected) begin
                    $display(
                        "ERROR: %d AND %d should be %d, but got %d",
                        a, b, expected, y
                    );
                end

            end
        end

        $display("---------------");
        $display("All tests passed!");

        $finish;
    end

endmodule
`;

// Key to UART Tx: a board design that sends a character per key press through an RS-232
// transmitter, and a testbench that shows one frame in the waveform.
const KEY_UART_TX_VHD = `library ieee;
use ieee.std_logic_1164.all;

-- Press KEY0 to send 'A', KEY1 to send 'B' over RS-232 (8N1, 115200 baud)
-- on UART_TXD, to the RS232 terminal (Settings > Board & I/O; opening this
-- example turns it on): Start, and read the characters there. On real
-- hardware, route UART_TXD to a GPIO pin with a USB-UART adapter.
-- A key press while a frame is still being sent is ignored.
-- On a busy server the simulation runs slowly, so quick key presses can
-- reach the design while a frame is still being sent: they are ignored too.
entity keyUartTx is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        CLOCK_50 : in  std_logic;
        KEY_N    : in  std_logic_vector(3 downto 0);
        UART_TXD : out std_logic
    );
end entity keyUartTx;

architecture rtl of keyUartTx is

    constant CHAR_A : std_logic_vector(7 downto 0) := x"41";  -- ASCII 'A'
    constant CHAR_B : std_logic_vector(7 downto 0) := x"42";  -- ASCII 'B'

    -- The keys as they were on the previous clock edge: a press is the
    -- edge where a key goes from released ('1') to pressed ('0').
    signal key_prev     : std_logic_vector(1 downto 0) := "11";
    signal key0_pressed : boolean;
    signal key1_pressed : boolean;

    signal tx_data  : std_logic_vector(7 downto 0) := (others => '0');
    signal tx_start : std_logic := '0';
    signal tx_busy  : std_logic;

begin

    Transmitter : entity work.UART_Tx
        generic map (
            CLOCK_FREQ => CLOCK_FREQ,
            BAUD_RATE  => BAUD_RATE
        )
        port map (
            Clk      => CLOCK_50,
            Reset    => '0',
            Data     => tx_data,
            Start    => tx_start,
            Tx       => UART_TXD,
            Busy     => tx_busy,
            Complete => open
        );

    key0_pressed <= key_prev(0) = '1' and KEY_N(0) = '0';
    key1_pressed <= key_prev(1) = '1' and KEY_N(1) = '0';

    -- Picks the character for the pressed key and gives the transmitter
    -- a one-clock Start pulse, but only when it is idle.
    CharacterSelector : process (CLOCK_50)
    begin
        if rising_edge(CLOCK_50) then
            key_prev <= KEY_N(1 downto 0);
            tx_start <= '0';

            if tx_busy = '0' then
                if key0_pressed then
                    tx_data  <= CHAR_A;
                    tx_start <= '1';
                elsif key1_pressed then
                    tx_data  <= CHAR_B;
                    tx_start <= '1';
                end if;
            end if;
        end if;
    end process CharacterSelector;

end architecture rtl;
`;

const UART_TX_VHD = `-- The transmitter's states, in a package so that a testbench can show
-- them too (UART_Tx_tb copies uut's State into its own signal).
--   IDLE      : line high, wait for Start and then for BitTimer
--   START_BIT : '0' on Tx for one bit period
--   DATA_BITS : the 8 data bits on Tx, LSB first
--   STOP_BIT  : '1' on Tx for one bit period
package UART_Tx_pkg is
    type StateType is (IDLE, START_BIT, DATA_BITS, STOP_BIT);
end package UART_Tx_pkg;

library ieee;
use ieee.std_logic_1164.all;
use work.UART_Tx_pkg.all;

-- Transmits one byte as RS-232 8N1: a frame of 10 bits on the Tx line.
--   BitIndex 0    : start bit ('0')
--   BitIndex 1..8 : data bits, LSB first (Data(0) .. Data(7))
--   BitIndex 9    : stop bit ('1')
--
-- BitTimer is a free-running baud tick: a one-clock pulse once every bit
-- period. Tx only changes on the clock edge that ends a BitTimer pulse,
-- so every bit - the start bit included - is placed on Tx by BitTimer.
--
--   Start    : one-clock pulse; Data is latched when Start is seen in IDLE.
--              The start bit is sent on the next BitTimer tick.
--   Busy     : high from Start until the frame has been sent.
--   Complete : one-clock pulse at the end of the stop bit.
entity UART_Tx is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        Clk      : in  std_logic;
        Reset    : in  std_logic;
        Data     : in  std_logic_vector(7 downto 0);
        Start    : in  std_logic;

        Tx       : out std_logic;
        Busy     : out std_logic;
        Complete : out std_logic
    );
end entity UART_Tx;

architecture RTL of UART_Tx is

    constant CLKS_PER_BIT : positive := CLOCK_FREQ / BAUD_RATE;

    -- The states are in UART_Tx_pkg, at the top of this file.
    signal State : StateType := IDLE;

    -- Position of the current bit in the 10-bit frame
    constant START_BIT_INDEX      : natural := 0;
    constant FIRST_DATA_BIT_INDEX : natural := 1;
    constant LAST_DATA_BIT_INDEX  : natural := 8;
    constant STOP_BIT_INDEX       : natural := 9;

    -- ClkCnt counts the clocks within one bit period. BitTimer is a
    -- one-clock tick on the last clock of the period: on the next clock
    -- edge the next bit is placed on Tx.
    signal ClkCnt      : natural range 0 to CLKS_PER_BIT - 1 := 0;
    signal BitTimer    : std_logic;

    signal BitIndex    : natural range START_BIT_INDEX to STOP_BIT_INDEX := START_BIT_INDEX;
    signal DataReg     : std_logic_vector(7 downto 0) := (others => '0');
    signal SendRequest : std_logic := '0';  -- Start seen, waiting for BitTimer
    signal TxReg       : std_logic := '1';
    signal CompleteReg : std_logic := '0';

    -- The data bit sent at frame position Index (1..8): Data(0)..Data(7)
    function Data_Bit(Byte : std_logic_vector(7 downto 0); Index : natural)
        return std_logic is
    begin
        return Byte(Index - FIRST_DATA_BIT_INDEX);
    end function Data_Bit;

begin

    Tx       <= TxReg;
    Busy     <= '0' when State = IDLE and SendRequest = '0' else '1';
    Complete <= CompleteReg;

    BitTimer <= '1' when ClkCnt = CLKS_PER_BIT - 1 else '0';

    -- Free-running clock counter that sets the baud rate.
    BitTimerGenerator : process (Clk)
    begin
        if rising_edge(Clk) then
            if Reset = '1' or BitTimer = '1' then
                ClkCnt <= 0;
            else
                ClkCnt <= ClkCnt + 1;
            end if;
        end if;
    end process BitTimerGenerator;

    -- Tx, State and BitIndex change together on the clock edge that ends
    -- a BitTimer pulse: that edge is where the next bit is placed on Tx.
    FrameTransmitter : process (Clk)
    begin
        if rising_edge(Clk) then
            -- Single-cycle pulse: low unless set below
            CompleteReg <= '0';

            if Reset = '1' then
                State       <= IDLE;
                TxReg       <= '1';
                BitIndex    <= START_BIT_INDEX;
                SendRequest <= '0';
            else
                case State is

                    when IDLE =>
                        if Start = '1' then
                            DataReg     <= Data;
                            SendRequest <= '1';
                        end if;

                        if SendRequest = '1' and BitTimer = '1' then
                            SendRequest <= '0';
                            BitIndex    <= START_BIT_INDEX;
                            TxReg       <= '0';               -- start bit
                            State       <= START_BIT;
                        end if;

                    when START_BIT =>
                        if BitTimer = '1' then
                            BitIndex <= FIRST_DATA_BIT_INDEX;
                            TxReg    <= Data_Bit(DataReg, FIRST_DATA_BIT_INDEX);
                            State    <= DATA_BITS;
                        end if;

                    when DATA_BITS =>
                        if BitTimer = '1' then
                            if BitIndex = LAST_DATA_BIT_INDEX then
                                BitIndex <= STOP_BIT_INDEX;
                                TxReg    <= '1';              -- stop bit
                                State    <= STOP_BIT;
                            else
                                BitIndex <= BitIndex + 1;
                                TxReg    <= Data_Bit(DataReg, BitIndex + 1);
                            end if;
                        end if;

                    when STOP_BIT =>
                        if BitTimer = '1' then
                            BitIndex    <= START_BIT_INDEX;
                            TxReg       <= '1';               -- line idle
                            CompleteReg <= '1';
                            State       <= IDLE;
                        end if;

                end case;
            end if;
        end if;
    end process FrameTransmitter;

end architecture RTL;
`;

const UART_TX_TB_VHD = `-- Presses KEY0 once so UART_Tx sends 'A' (0x41) as one RS-232 frame.
-- Not self-checking: open the waveform and follow the transmitter's FSM
-- through IDLE -> START_BIT -> DATA_BITS -> STOP_BIT -> IDLE.
--
-- The baud rate is raised to 5 Mbaud so one bit lasts only 10 clocks
-- (200 ns) and the whole frame fits in a short, readable waveform.
-- Expected Tx: idle 1, start 0, data 1 0 0 0 0 0 1 0 (LSB first), stop 1.
-- BitIndex in UART_Tx counts the frame: 0 = start, 1..8 = data, 9 = stop.
-- BitTimer is a free-running baud tick; every bit, the start bit included,
-- is placed on Tx at the clock edge that ends a BitTimer pulse.
library ieee;
use ieee.std_logic_1164.all;
use work.UART_Tx_pkg.all;

entity UART_Tx_tb is
end entity UART_Tx_tb;

architecture sim of UART_Tx_tb is

    constant CLOCK_FREQ   : positive := 50_000_000;
    constant BAUD_RATE    : positive := 5_000_000;  -- Make it simple 10clks per txBit
    constant CLOCK_PERIOD : time     := 20 ns;
    constant CHAR_A       : std_logic_vector(7 downto 0) := x"41";  -- ASCII 'A'

    signal clock_50 : std_logic := '0';
    signal key0_n   : std_logic := '1';  -- KEY0, active low
    signal start    : std_logic;
    signal tx       : std_logic;
    signal busy     : std_logic;
    signal complete : std_logic;
    signal sim_done : boolean := false;
    signal state    : StateType;  -- uut's State, shown with the testbench's signals

begin

    uut : entity work.UART_Tx
        generic map (
            CLOCK_FREQ => CLOCK_FREQ,
            BAUD_RATE  => BAUD_RATE
        )
        port map (
            Clk      => clock_50,
            Reset    => '0',
            Data     => CHAR_A,
            Start    => start,
            Tx       => tx,
            Busy     => busy,
            Complete => complete
        );

    -- Pressing KEY0 starts a frame; UART_Tx only reacts to Start in IDLE.
    start <= not key0_n;

    -- The transmitter's state, read from inside uut (a VHDL-2008 external name).
    state <= <<signal .UART_Tx_tb.uut.State : StateType>>;

    -- Stops once the stimulus is done, so the simulation ends by itself.
    clock_50 <= not clock_50 after CLOCK_PERIOD / 2 when not sim_done;

    Stimulus : process
    begin
        report "IDLE: Tx line is high, waiting for KEY0" severity note;
        wait for 5 * CLOCK_PERIOD;

        report "KEY0 pressed: sending 'A' (0x41)" severity note;
        key0_n <= '0';
        wait for 5 * CLOCK_PERIOD;
        key0_n <= '1';

        wait until complete = '1';
        report "Frame sent: back in IDLE" severity note;
        wait for 5 * CLOCK_PERIOD;

        sim_done <= true;
        wait;
    end process Stimulus;

end architecture sim;
`;

const KEY_UART_TX_V = `// Press KEY0 to send 'A', KEY1 to send 'B' over RS-232 (8N1, 115200 baud)
// on UART_TXD, to the RS232 terminal (Settings > Board & I/O; opening this
// example turns it on): Start, and read the characters there. On real
// hardware, route UART_TXD to a GPIO pin with a USB-UART adapter.
// A key press while a frame is still being sent is ignored.
// On a busy server the simulation runs slowly, so quick key presses can
// reach the design while a frame is still being sent: they are ignored too.
module keyUartTx #(
    parameter CLOCK_FREQ = 50_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       CLOCK_50,
    input  wire [3:0] KEY_N,
    output wire       UART_TXD
);

    localparam [7:0] CHAR_A = 8'h41;  // ASCII 'A'
    localparam [7:0] CHAR_B = 8'h42;  // ASCII 'B'

    // The keys as they were on the previous clock edge: a press is the
    // edge where a key goes from released (1) to pressed (0).
    reg  [1:0] key_prev = 2'b11;
    wire       key0_pressed;
    wire       key1_pressed;

    reg  [7:0] tx_data  = 8'h00;
    reg        tx_start = 1'b0;
    wire       tx_busy;

    UART_Tx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) Transmitter (
        .Clk(CLOCK_50),
        .Reset(1'b0),
        .Data(tx_data),
        .Start(tx_start),
        .Tx(UART_TXD),
        .Busy(tx_busy),
        .Complete()
    );

    assign key0_pressed = (key_prev[0] == 1'b1 && KEY_N[0] == 1'b0);
    assign key1_pressed = (key_prev[1] == 1'b1 && KEY_N[1] == 1'b0);

    // Picks the character for the pressed key and gives the transmitter
    // a one-clock Start pulse, but only when it is idle.
    always @(posedge CLOCK_50) begin : CharacterSelector
        key_prev <= KEY_N[1:0];
        tx_start <= 1'b0;

        if (tx_busy == 1'b0) begin
            if (key0_pressed) begin
                tx_data  <= CHAR_A;
                tx_start <= 1'b1;
            end else if (key1_pressed) begin
                tx_data  <= CHAR_B;
                tx_start <= 1'b1;
            end
        end
    end

endmodule
`;

const UART_TX_V = `// Transmits one byte as RS-232 8N1: a frame of 10 bits on the Tx line.
//   BitIndex 0    : start bit (0)
//   BitIndex 1..8 : data bits, LSB first (Data[0] .. Data[7])
//   BitIndex 9    : stop bit (1)
//
// BitTimer is a free-running baud tick: a one-clock pulse once every bit
// period. Tx only changes on the clock edge that ends a BitTimer pulse,
// so every bit - the start bit included - is placed on Tx by BitTimer.
//
//   Start    : one-clock pulse; Data is latched when Start is seen in IDLE.
//              The start bit is sent on the next BitTimer tick.
//   Busy     : high from Start until the frame has been sent.
//   Complete : one-clock pulse at the end of the stop bit.
module UART_Tx #(
    parameter CLOCK_FREQ = 50_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       Clk,
    input  wire       Reset,
    input  wire [7:0] Data,
    input  wire       Start,

    output wire       Tx,
    output wire       Busy,
    output wire       Complete
);

    localparam CLKS_PER_BIT = CLOCK_FREQ / BAUD_RATE;

    // The states of the transmitter. The waveform shows State by these names.
    // IDLE      : line high, wait for Start and then for BitTimer
    // START_BIT : 0 on Tx for one bit period
    // DATA_BITS : the 8 data bits on Tx, LSB first
    // STOP_BIT  : 1 on Tx for one bit period
    localparam [1:0] IDLE      = 2'd0,
                     START_BIT = 2'd1,
                     DATA_BITS = 2'd2,
                     STOP_BIT  = 2'd3;
    reg [1:0] State = IDLE;

    // Position of the current bit in the 10-bit frame
    localparam START_BIT_INDEX      = 0;
    localparam FIRST_DATA_BIT_INDEX = 1;
    localparam LAST_DATA_BIT_INDEX  = 8;
    localparam STOP_BIT_INDEX       = 9;

    // ClkCnt counts the clocks within one bit period. BitTimer is a
    // one-clock tick on the last clock of the period: on the next clock
    // edge the next bit is placed on Tx.
    integer   ClkCnt      = 0;
    wire      BitTimer;

    reg [3:0] BitIndex    = START_BIT_INDEX;
    reg [7:0] DataReg     = 8'h00;
    reg       SendRequest = 1'b0;  // Start seen, waiting for BitTimer
    reg       TxReg       = 1'b1;
    reg       CompleteReg = 1'b0;

    // The data bit sent at frame position Index (1..8): Data[0]..Data[7]
    function Data_Bit(input [7:0] Byte, input integer Index);
        Data_Bit = Byte[Index - FIRST_DATA_BIT_INDEX];
    endfunction

    assign Tx       = TxReg;
    assign Busy     = (State == IDLE && SendRequest == 1'b0) ? 1'b0 : 1'b1;
    assign Complete = CompleteReg;

    assign BitTimer = (ClkCnt == CLKS_PER_BIT - 1) ? 1'b1 : 1'b0;

    // Free-running clock counter that sets the baud rate.
    always @(posedge Clk) begin : BitTimerGenerator
        if (Reset == 1'b1 || BitTimer == 1'b1)
            ClkCnt <= 0;
        else
            ClkCnt <= ClkCnt + 1;
    end

    // Tx, State and BitIndex change together on the clock edge that ends
    // a BitTimer pulse: that edge is where the next bit is placed on Tx.
    always @(posedge Clk) begin : FrameTransmitter
        // Single-cycle pulse: low unless set below
        CompleteReg <= 1'b0;

        if (Reset == 1'b1) begin
            State       <= IDLE;
            TxReg       <= 1'b1;
            BitIndex    <= START_BIT_INDEX;
            SendRequest <= 1'b0;
        end else begin
            case (State)

                IDLE: begin
                    if (Start == 1'b1) begin
                        DataReg     <= Data;
                        SendRequest <= 1'b1;
                    end

                    if (SendRequest == 1'b1 && BitTimer == 1'b1) begin
                        SendRequest <= 1'b0;
                        BitIndex    <= START_BIT_INDEX;
                        TxReg       <= 1'b0;              // start bit
                        State       <= START_BIT;
                    end
                end

                START_BIT: begin
                    if (BitTimer == 1'b1) begin
                        BitIndex <= FIRST_DATA_BIT_INDEX;
                        TxReg    <= Data_Bit(DataReg, FIRST_DATA_BIT_INDEX);
                        State    <= DATA_BITS;
                    end
                end

                DATA_BITS: begin
                    if (BitTimer == 1'b1) begin
                        if (BitIndex == LAST_DATA_BIT_INDEX) begin
                            BitIndex <= STOP_BIT_INDEX;
                            TxReg    <= 1'b1;             // stop bit
                            State    <= STOP_BIT;
                        end else begin
                            BitIndex <= BitIndex + 1;
                            TxReg    <= Data_Bit(DataReg, BitIndex + 1);
                        end
                    end
                end

                STOP_BIT: begin
                    if (BitTimer == 1'b1) begin
                        BitIndex    <= START_BIT_INDEX;
                        TxReg       <= 1'b1;              // line idle
                        CompleteReg <= 1'b1;
                        State       <= IDLE;
                    end
                end

            endcase
        end
    end

endmodule
`;

const UART_TX_TB_V = `// Presses KEY0 once so UART_Tx sends 'A' (0x41) as one RS-232 frame.
// Not self-checking: open the waveform and follow the transmitter's FSM
// through IDLE -> START_BIT -> DATA_BITS -> STOP_BIT -> IDLE.
//
// The baud rate is raised to 5 Mbaud so one bit lasts only 10 clocks
// (200 ns) and the whole frame fits in a short, readable waveform.
// Expected Tx: idle 1, start 0, data 1 0 0 0 0 0 1 0 (LSB first), stop 1.
// BitIndex in UART_Tx counts the frame: 0 = start, 1..8 = data, 9 = stop.
// BitTimer is a free-running baud tick; every bit, the start bit included,
// is placed on Tx at the clock edge that ends a BitTimer pulse.
module UART_Tx_tb;

    localparam CLOCK_FREQ   = 50_000_000;
    localparam BAUD_RATE    = 5_000_000;  // Make it simple: 10 clocks per Tx bit
    localparam CLOCK_PERIOD = 20;         // ns
    localparam [7:0] CHAR_A = 8'h41;      // ASCII 'A'

    reg        clock_50 = 1'b0;
    reg        key0_n   = 1'b1;  // KEY0, active low
    wire       start;
    wire       tx;
    wire       busy;
    wire       complete;
    wire [1:0] state;            // uut's State, shown with the testbench's signals

    UART_Tx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) uut (
        .Clk(clock_50),
        .Reset(1'b0),
        .Data(CHAR_A),
        .Start(start),
        .Tx(tx),
        .Busy(busy),
        .Complete(complete)
    );

    // Pressing KEY0 starts a frame; UART_Tx only reacts to Start in IDLE.
    assign start = !key0_n;

    // The transmitter's state, read from inside uut (a hierarchical name).
    assign state = uut.State;

    always #(CLOCK_PERIOD / 2) clock_50 = !clock_50;

    // Ends the simulation once the frame has been sent.
    initial begin : Stimulus
        $display("IDLE: Tx line is high, waiting for KEY0");
        #(5 * CLOCK_PERIOD);

        $display("KEY0 pressed: sending 'A' (0x41)");
        key0_n = 1'b0;
        #(5 * CLOCK_PERIOD);
        key0_n = 1'b1;

        @(posedge complete);
        $display("Frame sent: back in IDLE");
        #(5 * CLOCK_PERIOD);

        $finish;
    end

endmodule
`;

// UART Rx to LEDs: a board design that shows each byte the RS232 terminal sends on the
// LEDs, through an RS-232 receiver.
const UART_RX_LEDS_VHD = `library ieee;
use ieee.std_logic_1164.all;

-- Shows each byte the RS232 terminal (Settings > Board & I/O; opening this
-- example turns it on) sends on the LEDs. Start, and send from the
-- terminal's Send field: every character arrives on UART_RXD as one RS-232
-- frame (8N1, 115200 baud), and UART_Rx hands it over as a byte. On real
-- hardware, route UART_RXD from a USB-UART adapter to a GPIO pin.
--   LEDR7..LEDR0 : the last byte received, LEDR0 its least significant
--                  bit: 'A' (x"41") lights LEDR6 and LEDR0
--   LEDR8        : lit after a frame whose stop bit was 0 (a framing
--                  error: the sender uses another baud rate)
--   LEDR9        : toggles at every byte, so the same byte twice shows too
entity uartRxLeds is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        CLOCK_50 : in  std_logic;
        UART_RXD : in  std_logic;
        LEDR     : out std_logic_vector(9 downto 0)
    );
end entity uartRxLeds;

architecture rtl of uartRxLeds is

    signal rx_data   : std_logic_vector(7 downto 0);
    signal rx_valid  : std_logic;
    signal rx_error  : std_logic;

    signal byte_seen : std_logic := '0';  -- toggles at every byte received
    signal bad_frame : std_logic := '0';  -- the last frame had a framing error

begin

    Receiver : entity work.UART_Rx
        generic map (
            CLOCK_FREQ => CLOCK_FREQ,
            BAUD_RATE  => BAUD_RATE
        )
        port map (
            Clk        => CLOCK_50,
            Reset      => '0',
            Rx         => UART_RXD,
            Data       => rx_data,
            Valid      => rx_valid,
            FrameError => rx_error
        );

    -- How the last frame went: a good byte toggles byte_seen and clears
    -- the error; a framing error sets it.
    FrameStatus : process (CLOCK_50)
    begin
        if rising_edge(CLOCK_50) then
            if rx_valid = '1' then
                byte_seen <= not byte_seen;
                bad_frame <= '0';
            elsif rx_error = '1' then
                bad_frame <= '1';
            end if;
        end if;
    end process FrameStatus;

    LEDR(7 downto 0) <= rx_data;
    LEDR(8)          <= bad_frame;
    LEDR(9)          <= byte_seen;

end architecture rtl;
`;

const UART_RX_VHD = `-- Receives one byte at a time as RS-232 8N1: a start bit ('0'), 8 data
-- bits (LSB first) and a stop bit ('1'). The line is high when idle.
--   Valid      : one-clock pulse when Data holds a new byte
--   FrameError : one-clock pulse when the stop bit was '0'
library ieee;
use ieee.std_logic_1164.all;

entity UART_Rx is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        Clk        : in  std_logic;
        Reset      : in  std_logic;
        Rx         : in  std_logic;

        Data       : out std_logic_vector(7 downto 0) := (others => '0');
        Valid      : out std_logic := '0';
        FrameError : out std_logic := '0'
    );
end entity UART_Rx;


architecture RTL of UART_Rx is

    -- Number of clock cycles in one UART bit
    constant CLKS_PER_BIT  : positive := CLOCK_FREQ / BAUD_RATE;
    constant CLKS_HALF_BIT : positive := CLKS_PER_BIT / 2;

    type StateType is (IDLE, START_BIT, DATA_BITS, STOP_BIT);
    signal State : StateType := IDLE;

    -- Synchronize the asynchronous Rx input to Clk
    signal RxMeta : std_logic := '1';
    signal RxSync : std_logic := '1';

    signal ClkCnt   : natural range 0 to CLKS_PER_BIT - 1 := 0;
    signal BitIndex : natural range 0 to 7 := 0;

    signal ReceivedByte : std_logic_vector(7 downto 0) := (others => '0');

begin

    -- Two flip-flops reduce the risk of metastability affecting the receiver.
    Synchronizer : process (Clk)
    begin
        if rising_edge(Clk) then
            RxMeta <= Rx;
            RxSync <= RxMeta;
        end if;
    end process Synchronizer;


    Receiver : process (Clk)
    begin
        if rising_edge(Clk) then

            -- Valid and FrameError are pulses lasting one clock cycle.
            Valid      <= '0';
            FrameError <= '0';

            if Reset = '1' then
                State <= IDLE;
                ClkCnt <= 0;

            else
                case State is

                    -- Wait for the start bit.
                    when IDLE =>
                        ClkCnt <= 0;

                        if RxSync = '0' then
                            State <= START_BIT;
                        end if;


                    -- Check the middle of the start bit.
                    when START_BIT =>
                        if ClkCnt = CLKS_HALF_BIT - 1 then
                            ClkCnt <= 0;

                            if RxSync = '0' then
                                BitIndex <= 0;
                                State <= DATA_BITS;
                            else
                                State <= IDLE;  -- False start
                            end if;
                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;


                    -- Read one data bit every bit period, LSB first.
                    when DATA_BITS =>
                        if ClkCnt = CLKS_PER_BIT - 1 then
                            ClkCnt <= 0;

                            ReceivedByte(BitIndex) <= RxSync;

                            if BitIndex = 7 then
                                State <= STOP_BIT;
                            else
                                BitIndex <= BitIndex + 1;
                            end if;

                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;


                    -- A high stop bit means that the byte is complete.
                    when STOP_BIT =>
                        if ClkCnt = CLKS_PER_BIT - 1 then
                            ClkCnt <= 0;
                            State <= IDLE;

                            if RxSync = '1' then
                                Data  <= ReceivedByte;
                                Valid <= '1';
                            else
                                FrameError <= '1';
                            end if;

                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;

                end case;
            end if;
        end if;
    end process Receiver;

end architecture RTL;
`;

const UART_RX_LEDS_V = `// Shows each byte the RS232 terminal (Settings > Board & I/O; opening this
// example turns it on) sends on the LEDs. Start, and send from the
// terminal's Send field: every character arrives on UART_RXD as one RS-232
// frame (8N1, 115200 baud), and UART_Rx hands it over as a byte. On real
// hardware, route UART_RXD from a USB-UART adapter to a GPIO pin.
//   LEDR7..LEDR0 : the last byte received, LEDR0 its least significant
//                  bit: 'A' (8'h41) lights LEDR6 and LEDR0
//   LEDR8        : lit after a frame whose stop bit was 0 (a framing
//                  error: the sender uses another baud rate)
//   LEDR9        : toggles at every byte, so the same byte twice shows too
module uartRxLeds #(
    parameter CLOCK_FREQ = 50_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       CLOCK_50,
    input  wire       UART_RXD,
    output wire [9:0] LEDR
);

    wire [7:0] rx_data;
    wire       rx_valid;
    wire       rx_error;

    reg        byte_seen = 1'b0;  // toggles at every byte received
    reg        bad_frame = 1'b0;  // the last frame had a framing error

    UART_Rx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) Receiver (
        .Clk(CLOCK_50),
        .Reset(1'b0),
        .Rx(UART_RXD),
        .Data(rx_data),
        .Valid(rx_valid),
        .FrameError(rx_error)
    );

    // How the last frame went: a good byte toggles byte_seen and clears
    // the error; a framing error sets it.
    always @(posedge CLOCK_50) begin : FrameStatus
        if (rx_valid == 1'b1) begin
            byte_seen <= ~byte_seen;
            bad_frame <= 1'b0;
        end else if (rx_error == 1'b1) begin
            bad_frame <= 1'b1;
        end
    end

    assign LEDR[7:0] = rx_data;
    assign LEDR[8]   = bad_frame;
    assign LEDR[9]   = byte_seen;

endmodule
`;

const UART_RX_V = `// Receives one byte at a time as RS-232 8N1: a start bit (0), 8 data
// bits (LSB first) and a stop bit (1). The line is high when idle.
//   Valid      : one-clock pulse when Data holds a new byte
//   FrameError : one-clock pulse when the stop bit was 0
module UART_Rx #(
    parameter CLOCK_FREQ = 50_000_000,
    parameter BAUD_RATE  = 115_200
) (
    input  wire       Clk,
    input  wire       Reset,
    input  wire       Rx,

    output reg  [7:0] Data       = 8'h00,
    output reg        Valid      = 1'b0,
    output reg        FrameError = 1'b0
);

    // Number of clock cycles in one UART bit
    localparam CLKS_PER_BIT  = CLOCK_FREQ / BAUD_RATE;
    localparam CLKS_HALF_BIT = CLKS_PER_BIT / 2;

    localparam [1:0] IDLE      = 2'd0,
                     START_BIT = 2'd1,
                     DATA_BITS = 2'd2,
                     STOP_BIT  = 2'd3;
    reg [1:0] State = IDLE;

    // Synchronize the asynchronous Rx input to Clk
    reg RxMeta = 1'b1;
    reg RxSync = 1'b1;

    integer   ClkCnt   = 0;
    reg [2:0] BitIndex = 3'd0;

    reg [7:0] ReceivedByte = 8'h00;

    // Two flip-flops reduce the risk of metastability affecting the receiver.
    always @(posedge Clk) begin : Synchronizer
        RxMeta <= Rx;
        RxSync <= RxMeta;
    end

    always @(posedge Clk) begin : Receiver
        // Valid and FrameError are pulses lasting one clock cycle.
        Valid      <= 1'b0;
        FrameError <= 1'b0;

        if (Reset == 1'b1) begin
            State  <= IDLE;
            ClkCnt <= 0;
        end else begin
            case (State)

                // Wait for the start bit.
                IDLE: begin
                    ClkCnt <= 0;

                    if (RxSync == 1'b0)
                        State <= START_BIT;
                end

                // Check the middle of the start bit.
                START_BIT: begin
                    if (ClkCnt == CLKS_HALF_BIT - 1) begin
                        ClkCnt <= 0;

                        if (RxSync == 1'b0) begin
                            BitIndex <= 3'd0;
                            State    <= DATA_BITS;
                        end else begin
                            State <= IDLE;  // False start
                        end
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

                // Read one data bit every bit period, LSB first.
                DATA_BITS: begin
                    if (ClkCnt == CLKS_PER_BIT - 1) begin
                        ClkCnt <= 0;

                        ReceivedByte[BitIndex] <= RxSync;

                        if (BitIndex == 3'd7)
                            State <= STOP_BIT;
                        else
                            BitIndex <= BitIndex + 1;
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

                // A high stop bit means that the byte is complete.
                STOP_BIT: begin
                    if (ClkCnt == CLKS_PER_BIT - 1) begin
                        ClkCnt <= 0;
                        State  <= IDLE;

                        if (RxSync == 1'b1) begin
                            Data  <= ReceivedByte;
                            Valid <= 1'b1;
                        end else begin
                            FrameError <= 1'b1;
                        end
                    end else begin
                        ClkCnt <= ClkCnt + 1;
                    end
                end

            endcase
        end
    end

endmodule
`;

const UART_RX_TB_VHD = `-- Sends 'A' (0x41) to UART_Rx as one RS-232 frame, then 'B' (0x42) with a
-- stop bit of 0. Open the waveform and follow the receiver's FSM through
-- IDLE -> START_BIT -> DATA_BITS -> STOP_BIT -> IDLE: Valid pulses after
-- 'A', FrameError after 'B', and Data keeps 'A'.
--
-- The baud rate is raised to 5 Mbaud so one bit lasts only 10 clocks
-- (200 ns) and both frames fit in a short, readable waveform.
library ieee;
use ieee.std_logic_1164.all;

entity UART_Rx_tb is
end entity UART_Rx_tb;

architecture sim of UART_Rx_tb is

    constant CLOCK_FREQ   : positive := 50_000_000;
    constant BAUD_RATE    : positive := 5_000_000;  -- 10 clocks per bit
    constant CLOCK_PERIOD : time     := 20 ns;
    constant BIT_PERIOD   : time     := 10 * CLOCK_PERIOD;
    constant CHAR_A       : std_logic_vector(7 downto 0) := x"41";  -- ASCII 'A'
    constant CHAR_B       : std_logic_vector(7 downto 0) := x"42";  -- ASCII 'B'

    signal clock_50    : std_logic := '0';
    signal rx          : std_logic := '1';  -- the line is high when idle
    signal data        : std_logic_vector(7 downto 0);
    signal valid       : std_logic;
    signal frame_error : std_logic;
    signal valid_count : natural := 0;  -- Valid pulses seen so far
    signal error_count : natural := 0;  -- FrameError pulses seen so far
    signal sim_done    : boolean := false;

begin

    uut : entity work.UART_Rx
        generic map (
            CLOCK_FREQ => CLOCK_FREQ,
            BAUD_RATE  => BAUD_RATE
        )
        port map (
            Clk        => clock_50,
            Reset      => '0',
            Rx         => rx,
            Data       => data,
            Valid      => valid,
            FrameError => frame_error
        );

    -- Stops once the stimulus is done, so the simulation ends by itself.
    clock_50 <= not clock_50 after CLOCK_PERIOD / 2 when not sim_done;

    -- Counts the one-clock pulses, so the stimulus can check each frame gave one.
    PulseCounter : process (clock_50)
    begin
        if rising_edge(clock_50) then
            if valid = '1' then
                valid_count <= valid_count + 1;
            end if;
            if frame_error = '1' then
                error_count <= error_count + 1;
            end if;
        end if;
    end process PulseCounter;

    Stimulus : process

        -- One frame on rx: the start bit, 8 data bits LSB first, the stop bit.
        procedure send_frame(value : std_logic_vector(7 downto 0); stop_bit : std_logic) is
        begin
            rx <= '0';
            wait for BIT_PERIOD;
            for i in 0 to 7 loop
                rx <= value(i);
                wait for BIT_PERIOD;
            end loop;
            rx <= stop_bit;
            wait for BIT_PERIOD;
            rx <= '1';
            wait for 2 * BIT_PERIOD;
        end procedure send_frame;

    begin
        wait for 5 * CLOCK_PERIOD;

        report "Sending 'A' (0x41) with a stop bit of 1" severity note;
        send_frame(CHAR_A, '1');
        assert data = CHAR_A and valid_count = 1 and error_count = 0
            report "FAIL: 'A' should give one Valid pulse and Data = 'A'" severity error;

        report "Sending 'B' (0x42) with a stop bit of 0: a framing error" severity note;
        send_frame(CHAR_B, '0');
        assert data = CHAR_A and valid_count = 1 and error_count = 1
            report "FAIL: 'B' should give one FrameError pulse and leave Data at 'A'" severity error;

        report "Done: Data still holds 'A', the last good byte" severity note;
        sim_done <= true;
        wait;
    end process Stimulus;

end architecture sim;
`;

const UART_RX_TB_V = `// Sends 'A' (0x41) to UART_Rx as one RS-232 frame, then 'B' (0x42) with a
// stop bit of 0. Open the waveform and follow the receiver's FSM through
// IDLE -> START_BIT -> DATA_BITS -> STOP_BIT -> IDLE: Valid pulses after
// 'A', FrameError after 'B', and Data keeps 'A'.
//
// The baud rate is raised to 5 Mbaud so one bit lasts only 10 clocks
// (200 ns) and both frames fit in a short, readable waveform.
module UART_Rx_tb;

    localparam CLOCK_FREQ   = 50_000_000;
    localparam BAUD_RATE    = 5_000_000;  // 10 clocks per bit
    localparam CLOCK_PERIOD = 20;         // ns
    localparam BIT_PERIOD   = 10 * CLOCK_PERIOD;
    localparam [7:0] CHAR_A = 8'h41;      // ASCII 'A'
    localparam [7:0] CHAR_B = 8'h42;      // ASCII 'B'

    reg        clock_50 = 1'b0;
    reg        rx       = 1'b1;  // the line is high when idle
    wire [7:0] data;
    wire       valid;
    wire       frame_error;
    integer    valid_count = 0;  // Valid pulses seen so far
    integer    error_count = 0;  // FrameError pulses seen so far

    UART_Rx #(
        .CLOCK_FREQ(CLOCK_FREQ),
        .BAUD_RATE(BAUD_RATE)
    ) uut (
        .Clk(clock_50),
        .Reset(1'b0),
        .Rx(rx),
        .Data(data),
        .Valid(valid),
        .FrameError(frame_error)
    );

    always #(CLOCK_PERIOD / 2) clock_50 = !clock_50;

    // Counts the one-clock pulses, so the stimulus can check each frame gave one.
    always @(posedge clock_50) begin : PulseCounter
        if (valid == 1'b1)
            valid_count <= valid_count + 1;
        if (frame_error == 1'b1)
            error_count <= error_count + 1;
    end

    // One frame on rx: the start bit, 8 data bits LSB first, the stop bit.
    task send_frame(input [7:0] value, input stop_bit);
        integer i;
        begin
            rx = 1'b0;
            #(BIT_PERIOD);
            for (i = 0; i < 8; i = i + 1) begin
                rx = value[i];
                #(BIT_PERIOD);
            end
            rx = stop_bit;
            #(BIT_PERIOD);
            rx = 1'b1;
            #(2 * BIT_PERIOD);
        end
    endtask

    initial begin : Stimulus
        #(5 * CLOCK_PERIOD);

        $display("Sending 'A' (0x41) with a stop bit of 1");
        send_frame(CHAR_A, 1'b1);
        if (data !== CHAR_A || valid_count != 1 || error_count != 0)
            $display("FAIL: 'A' should give one Valid pulse and Data = 'A'");

        $display("Sending 'B' (0x42) with a stop bit of 0: a framing error");
        send_frame(CHAR_B, 1'b0);
        if (data !== CHAR_A || valid_count != 1 || error_count != 1)
            $display("FAIL: 'B' should give one FrameError pulse and leave Data at 'A'");

        $display("Done: Data still holds 'A', the last good byte");
        $finish;
    end

endmodule
`;

const SPI_MEMORY_VHD = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- Reads and writes an SPI memory, one byte for each press.
--
-- KEY0 with SW8 off: reads the byte at the address.
-- KEY0 with SW8 on:  writes SW7..SW0 to the address.
-- LEDR7..LEDR0 show the byte, and the address goes to the next one.
-- KEY1 goes back to address 00.
--
-- The memory is a chip outside the design: on the board it is
-- the SPI Memory panel, a 23LC512. It names the last address,
-- and its first bytes come from spi_data.hex.
--
-- For each byte, CS_N goes low and 32 bits are sent, one for
-- each SCK: the command, 00, the address and the byte.
--   READ :  03  00  address  00     the byte comes back on MISO
--                                   during the last 00
--   WRITE:  02  00  address  byte
entity spiMemory is
    port (
        CLOCK_50 : in  std_logic;
        KEY_N    : in  std_logic_vector(3 downto 0);
        SW       : in  std_logic_vector(9 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);

        SPI_CS_N : out std_logic;
        SPI_SCK  : out std_logic;
        SPI_MOSI : out std_logic;
        SPI_MISO : in  std_logic
    );
end entity spiMemory;

architecture rtl of spiMemory is

    -- SCK changes every 25 clocks: 50 MHz / (2 * 25) = 1 MHz.
    constant HALF_PERIOD : integer := 25;
    signal count : integer range 0 to HALF_PERIOD - 1 := 0;

    signal cs_n : std_logic := '1';              -- '0' while a command is sent
    signal sck  : std_logic := '0';

    -- The switches and the buttons, in step with the clock.
    signal switches        : std_logic_vector(7 downto 0) := x"00";
    signal write_mode      : std_logic := '0';  -- SW8
    signal step_key        : std_logic := '0';  -- '1' while KEY0 is pressed
    signal step_key_before : std_logic := '0';  -- as it was the last time
    signal reset_key       : std_logic := '0';  -- '1' while KEY1 is pressed

    signal address : unsigned(7 downto 0) := x"00"; -- of the next byte
    signal reading : boolean := false;           -- the command is READ

    signal send    : std_logic_vector(31 downto 0) := (others => '0'); -- the left bit goes out first
    signal receive : std_logic_vector(7 downto 0)  := x"00"; -- filled from the right
    signal bits    : integer range 0 to 32 := 0; -- how many bits are done
    signal data    : std_logic_vector(7 downto 0)  := x"00"; -- the byte on the LEDs

begin

    process (CLOCK_50)
    begin
        if rising_edge(CLOCK_50) then
            if count < HALF_PERIOD - 1 then
                count <= count + 1;              -- wait
            else
                count <= 0;

                switches   <= SW(7 downto 0);
                write_mode <= SW(8);
                step_key   <= not KEY_N(0);
                reset_key  <= not KEY_N(1);

                if cs_n = '1' then
                    -- Between two commands: look at the buttons.
                    bits <= 0;
                    step_key_before <= step_key;

                    if reset_key = '1' then
                        address <= x"00";
                    elsif step_key = '1' and step_key_before = '0' then
                        -- KEY0 was just pressed: start to read or write.
                        cs_n <= '0';
                        if write_mode = '1' then
                            reading <= false;
                            send    <= x"02" & x"00" & std_logic_vector(address) & switches;
                            data    <= switches;
                        else
                            reading <= true;
                            send    <= x"03" & x"00" & std_logic_vector(address) & x"00";
                        end if;
                    end if;

                elsif sck = '1' then
                    -- SCK goes low: put the next bit on MOSI.
                    sck  <= '0';
                    send <= send(30 downto 0) & '0';

                elsif bits < 32 then
                    -- SCK goes high: the memory takes the bit on MOSI, and we take the bit on MISO.
                    sck     <= '1';
                    receive <= receive(6 downto 0) & SPI_MISO;
                    bits    <= bits + 1;

                else
                    -- All 32 bits are done.
                    cs_n    <= '1';
                    address <= address + 1;      -- 00 comes after FF
                    if reading then
                        data <= receive;         -- the last 8 bits
                    end if;
                end if;
            end if;
        end if;
    end process;

    SPI_CS_N <= cs_n;
    SPI_SCK  <= sck;
    SPI_MOSI <= send(31);

    LEDR <= "00" & data;  -- the LEDs to the left are off

end architecture rtl;
`;

const SPI_MEMORY_TB_VHD = `-- Shows the SPI signals in the waveform when spiMemory reads and writes.
--
-- The SPI memory is the one in the SPI Memory panel, and is not in this file.
-- It starts with the text HELLO, from spi_hello.hex.
--
-- Press Start, and then Waveform. The panel then shows HELLO!
library ieee;
use ieee.std_logic_1164.all;

entity spiMemory_tb is
    port (
        -- The wires to the SPI memory.
        SPI_CS_N : out std_logic;
        SPI_SCK  : out std_logic;
        SPI_MOSI : out std_logic;
        SPI_MISO : in  std_logic
    );
end entity spiMemory_tb;

architecture sim of spiMemory_tb is

    signal CLOCK_50 : std_logic := '0';
    signal KEY_N    : std_logic_vector(3 downto 0) := (others => '1');  -- '0' is pressed
    signal SW       : std_logic_vector(9 downto 0) := (others => '0');
    signal LEDR     : std_logic_vector(9 downto 0);
    signal data     : std_logic_vector(7 downto 0);  -- the byte on the LEDs

begin

    uut : entity work.spiMemory
        port map (
            CLOCK_50 => CLOCK_50,
            KEY_N    => KEY_N,
            SW       => SW,
            LEDR     => LEDR,
            SPI_CS_N => SPI_CS_N,
            SPI_SCK  => SPI_SCK,
            SPI_MOSI => SPI_MOSI,
            SPI_MISO => SPI_MISO
        );

    CLOCK_50 <= not CLOCK_50 after 10 ns;  -- 50 MHz
    data <= LEDR(7 downto 0);

    Stimulus : process

        procedure press (signal button : out std_logic) is
        begin
            button <= '0';
            wait for 40 us;
            button <= '1';
            wait for 20 us;
        end procedure press;

    begin
        -- KEY0 reads the five letters of HELLO.
        for i in 1 to 5 loop
            press(KEY_N(0));
        end loop;

        -- KEY0 with SW8 on writes the character on the switches: !
        SW <= "01" & x"21";
        press(KEY_N(0));

        std.env.finish;
    end process Stimulus;

end architecture sim;
`;

const SPI_MEMORY_V = `// Reads and writes an SPI memory, one byte for each press.
//
// KEY0 with SW8 off: reads the byte at the address.
// KEY0 with SW8 on:  writes SW7..SW0 to the address.
// LEDR7..LEDR0 show the byte, and the address goes to the next one.
// KEY1 goes back to address 00.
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
    input  wire        CLOCK_50,
    input  wire [3:0]  KEY_N,
    input  wire [9:0]  SW,
    output wire [9:0]  LEDR,

    output wire        SPI_CS_N,
    output wire        SPI_SCK,
    output wire        SPI_MOSI,
    input  wire        SPI_MISO
);

    // SCK changes every 25 clocks: 50 MHz / (2 * 25) = 1 MHz.
    localparam HALF_PERIOD = 25;
    reg [5:0] count = 0;

    reg cs_n = 1;             // 0 while a command is sent
    reg sck  = 0;

    // The switches and the buttons, in step with the clock.
    reg [7:0] switches        = 0;
    reg       write_mode      = 0;  // SW8
    reg       step_key        = 0;  // 1 while KEY0 is pressed
    reg       step_key_before = 0;  // as it was the last time
    reg       reset_key       = 0;  // 1 while KEY1 is pressed

    reg [7:0]  address = 0;   // of the next byte
    reg        reading = 0;   // the command is READ

    reg [31:0] send    = 0;   // the left bit goes out first
    reg [7:0]  receive = 0;   // filled from the right
    reg [5:0]  bits    = 0;   // how many bits are done
    reg [7:0]  data    = 0;   // the byte on the LEDs

    always @(posedge CLOCK_50) begin
        if (count < HALF_PERIOD - 1) begin
            count <= count + 1;               // wait
        end else begin
            count <= 0;

            switches   <= SW[7:0];
            write_mode <= SW[8];
            step_key   <= ~KEY_N[0];
            reset_key  <= ~KEY_N[1];

            if (cs_n) begin
                // Between two commands: look at the buttons.
                bits <= 0;
                step_key_before <= step_key;

                if (reset_key) begin
                    address <= 0;
                end else if (step_key && !step_key_before) begin
                    // KEY0 was just pressed: start to read or write.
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

    assign LEDR = {2'b00, data};  // the LEDs to the left are off

endmodule
`;

const SPI_MEMORY_TB_V = `// Shows the SPI signals in the waveform when spiMemory reads and writes.
//
// The SPI memory is the one in the SPI Memory panel, and is not in this file.
// It starts with the text HELLO, from spi_hello.hex.
//
// Press Start, and then Waveform. The panel then shows HELLO!
\`timescale 1ns/1ps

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
`;

export const EXAMPLE_FILES: VhdlFile[] = [
  { id: 'pattern_hex', name: 'pattern.hex', folder: 'memory', content: PATTERN_HEX },
  { id: 'spi_data_hex', name: 'spi_data.hex', folder: 'memory', content: SPI_DATA_HEX },
  { id: 'spi_hello_hex', name: 'spi_hello.hex', folder: 'memory', content: SPI_HELLO_HEX },
  { id: 'de1_soc', name: 'DE1_SoC.vhdl', folder: 'vhdl', content: DE1_SOC_VHD },
  { id: 'blink_test', name: 'blinkTest.vhdl', folder: 'vhdl', content: BLINK_TEST_VHD },
  { id: 'key_counter_2_led', name: 'keyCouter2Led.vhdl', folder: 'vhdl', content: KEY_COUNTER_2_LED_VHD },
  { id: 'key_counter_two_clocks', name: 'keyCounterTwoClocks.vhdl', folder: 'vhdl', content: KEY_COUNTER_TWO_CLOCKS_VHD },
  { id: 'key_counter_7seg', name: 'keyCounter7Seg.vhdl', folder: 'vhdl', content: KEY_COUNTER_7SEG_VHD },
  { id: 'and_gate', name: 'and_gate.vhdl', folder: 'vhdl', content: AND_GATE_VHD },
  { id: 'and_gate_tb', name: 'and_gate_tb.vhd', folder: 'vhdl', content: AND_GATE_TB_VHD },
  { id: 'and_gate_truthtable_tb', name: 'and_gate_truthtable_tb.vhd', folder: 'vhdl', content: AND_GATE_TRUTHTABLE_TB_VHD },
  { id: 'rom_to_leds', name: 'romToLeds.vhdl', folder: 'vhdl', content: ROM_TO_LEDS_VHD },
  { id: 'pattern_pkg', name: 'pattern_pkg.vhd', folder: 'vhdl', content: PATTERN_PKG_VHD },
  { id: 'key_uart_tx', name: 'keyUartTx.vhdl', folder: 'vhdl', content: KEY_UART_TX_VHD },
  { id: 'uart_tx', name: 'UART_Tx.vhdl', folder: 'vhdl', content: UART_TX_VHD },
  { id: 'uart_tx_tb', name: 'UART_Tx_tb.vhd', folder: 'vhdl', content: UART_TX_TB_VHD },
  { id: 'uart_rx_leds', name: 'uartRxLeds.vhdl', folder: 'vhdl', content: UART_RX_LEDS_VHD },
  { id: 'uart_rx', name: 'UART_Rx.vhdl', folder: 'vhdl', content: UART_RX_VHD },
  { id: 'uart_rx_tb', name: 'UART_Rx_tb.vhd', folder: 'vhdl', content: UART_RX_TB_VHD },
  { id: 'spi_memory', name: 'spiMemory.vhdl', folder: 'vhdl', content: SPI_MEMORY_VHD },
  { id: 'spi_memory_tb', name: 'spiMemory_tb.vhd', folder: 'vhdl', content: SPI_MEMORY_TB_VHD },
  { id: 'de1_soc_v', name: 'DE1_SoC.v', folder: 'verilog', content: DE1_SOC_V },
  { id: 'blink_test_v', name: 'blinkTest.v', folder: 'verilog', content: BLINK_TEST_V },
  { id: 'key_counter_2_led_v', name: 'keyCouter2Led.v', folder: 'verilog', content: KEY_COUNTER_2_LED_V },
  { id: 'key_counter_two_clocks_v', name: 'keyCounterTwoClocks.v', folder: 'verilog', content: KEY_COUNTER_TWO_CLOCKS_V },
  { id: 'key_counter_7seg_v', name: 'keyCounter7Seg.v', folder: 'verilog', content: KEY_COUNTER_7SEG_V },
  { id: 'and_gate_v', name: 'and_gate.v', folder: 'verilog', content: AND_GATE_V },
  { id: 'and_gate_tb_v', name: 'and_gate_tb.v', folder: 'verilog', content: AND_GATE_TB_V },
  { id: 'and_gate_truthtable_tb_v', name: 'and_gate_truthtable_tb.v', folder: 'verilog', content: AND_GATE_TRUTHTABLE_TB_V },
  { id: 'rom_to_leds_v', name: 'romToLeds.v', folder: 'verilog', content: ROM_TO_LEDS_V },
  { id: 'key_uart_tx_v', name: 'keyUartTx.v', folder: 'verilog', content: KEY_UART_TX_V },
  { id: 'uart_tx_v', name: 'UART_Tx.v', folder: 'verilog', content: UART_TX_V },
  { id: 'uart_tx_tb_v', name: 'UART_Tx_tb.v', folder: 'verilog', content: UART_TX_TB_V },
  { id: 'uart_rx_leds_v', name: 'uartRxLeds.v', folder: 'verilog', content: UART_RX_LEDS_V },
  { id: 'uart_rx_v', name: 'UART_Rx.v', folder: 'verilog', content: UART_RX_V },
  { id: 'uart_rx_tb_v', name: 'UART_Rx_tb.v', folder: 'verilog', content: UART_RX_TB_V },
  { id: 'spi_memory_v', name: 'spiMemory.v', folder: 'verilog', content: SPI_MEMORY_V },
  { id: 'spi_memory_tb_v', name: 'spiMemory_tb.v', folder: 'verilog', content: SPI_MEMORY_TB_V },
];

/** What a first start shows in the Files panel: the board's top level, in both languages. */
export const STARTER_FILES: VhdlFile[] = EXAMPLE_FILES.filter((f) => f.id === 'de1_soc' || f.id === 'de1_soc_v');

/** The file shown on a first start. */
export const DEFAULT_SHOWN_FILE = 'de1_soc';

/** The top-level entity a simulation run elaborates — shown in the Simulation card. */
export const TOP_LEVEL_ENTITY = 'DE1_SoC.vhdl';
