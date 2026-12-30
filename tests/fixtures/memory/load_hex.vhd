library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- A ROM with 16 bytes from pattern.hex: SW(3 downto 0) chooses the address,
-- LEDR(7 downto 0) shows the byte. Open pattern.hex in Files, change a byte
-- and press Start again.
entity romToLeds is
    port (
        SW   : in  std_logic_vector(9 downto 0);
        LEDR : out std_logic_vector(9 downto 0)
    );
end entity romToLeds;

architecture rtl of romToLeds is
    use std.textio.all;
    type pattern_mem_t is array (0 to 15) of std_logic_vector(7 downto 0);

    -- Reads one byte per line from a memory file (simulation only).
    -- For the FPGA, open pattern.hex and choose Generate HDL,
    -- Create VHDL memory package.
    impure function load_hex(file_name : string) return pattern_mem_t is
        file     hex_file : text open read_mode is file_name;
        variable row      : line;
        variable value    : std_logic_vector(7 downto 0);
        variable is_hex   : boolean;
        variable memory   : pattern_mem_t := (others => x"00");
        variable address  : natural := 0;
    begin
        while not endfile(hex_file) and address < memory'length loop
            readline(hex_file, row);
            hread(row, value, is_hex);
            assert is_hex report file_name & ": no hex byte for address " & integer'image(address) severity failure;
            memory(address) := value;
            address := address + 1;
        end loop;
        assert endfile(hex_file) report file_name & " has more bytes than the memory" severity warning;
        return memory;
    end function;

    signal pattern_mem : pattern_mem_t := load_hex("pattern.hex");

begin

    LEDR(7 downto 0) <= pattern_mem(to_integer(unsigned(SW(3 downto 0))));
    LEDR(9 downto 8) <= (others => '0');           -- unused LEDs off

end architecture rtl;
