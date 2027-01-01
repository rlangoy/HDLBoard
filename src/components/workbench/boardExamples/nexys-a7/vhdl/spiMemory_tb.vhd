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

    signal CLK100MHZ : std_logic := '0';
    signal BTNC      : std_logic := '0';
    signal BTNU      : std_logic := '0';
    signal SW        : std_logic_vector(15 downto 0) := (others => '0');
    signal LED       : std_logic_vector(15 downto 0);
    signal data      : std_logic_vector(7 downto 0);  -- the byte on the LEDs

begin

    uut : entity work.spiMemory
        port map (
            CLK100MHZ => CLK100MHZ,
            BTNC      => BTNC,
            BTNU      => BTNU,
            SW        => SW,
            LED       => LED,
            SPI_CS_N  => SPI_CS_N,
            SPI_SCK   => SPI_SCK,
            SPI_MOSI  => SPI_MOSI,
            SPI_MISO  => SPI_MISO
        );

    CLK100MHZ <= not CLK100MHZ after 5 ns;  -- 100 MHz
    data <= LED(7 downto 0);

    Stimulus : process

        procedure press (signal button : out std_logic) is
        begin
            button <= '1';
            wait for 40 us;
            button <= '0';
            wait for 20 us;
        end procedure press;

    begin
        -- BTNC reads the five letters of HELLO.
        for i in 1 to 5 loop
            press(BTNC);
        end loop;

        -- BTNC with SW8 on writes the character on the switches: !
        SW <= x"01" & x"21";
        press(BTNC);

        std.env.finish;
    end process Stimulus;

end architecture sim;
