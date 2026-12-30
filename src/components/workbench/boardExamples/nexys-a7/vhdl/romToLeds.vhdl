library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use work.pattern_pkg.all;

-- A ROM with 16 bytes: SW(3 downto 0) chooses the address,
-- LED(7 downto 0) shows the byte. The bytes are in pattern.hex, and
-- pattern_pkg.vhd is a copy of them that VHDL can use. To change a byte,
-- open pattern.hex in Files, edit it, press Update, and then Start.
entity romToLeds is
    port (
        SW  : in  std_logic_vector(15 downto 0);
        LED : out std_logic_vector(15 downto 0)
    );
end entity romToLeds;

architecture rtl of romToLeds is
    signal pattern_mem : pattern_mem_t := PATTERN_DATA;

begin

    LED(7 downto 0) <= pattern_mem(to_integer(unsigned(SW(3 downto 0))));
    LED(15 downto 8) <= (others => '0');           -- unused LEDs off

end architecture rtl;
