-- Shows the SPI signals in the waveform when spiMemory reads and writes.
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

    signal clk      : std_logic := '0';
    signal btnC     : std_logic := '0';
    signal btnU     : std_logic := '0';
    signal sw       : std_logic_vector(15 downto 0) := (others => '0');
    signal led      : std_logic_vector(15 downto 0);
    signal data     : std_logic_vector(7 downto 0);  -- the byte on the LEDs

begin

    uut : entity work.spiMemory
        port map (
            clk      => clk,
            btnC     => btnC,
            btnU     => btnU,
            sw       => sw,
            led      => led,
            SPI_CS_N => SPI_CS_N,
            SPI_SCK  => SPI_SCK,
            SPI_MOSI => SPI_MOSI,
            SPI_MISO => SPI_MISO
        );

    clk <= not clk after 5 ns;  -- 100 MHz
    data <= led(7 downto 0);

    Stimulus : process

        procedure press (signal button : out std_logic) is
        begin
            button <= '1';
            wait for 40 us;
            button <= '0';
            wait for 20 us;
        end procedure press;

    begin
        -- btnC reads the five letters of HELLO.
        for i in 1 to 5 loop
            press(btnC);
        end loop;

        -- btnC with sw8 on writes the character on the switches: !
        sw <= x"01" & x"21";
        press(btnC);

        std.env.finish;
    end process Stimulus;

end architecture sim;
