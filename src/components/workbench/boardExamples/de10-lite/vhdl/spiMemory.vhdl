library ieee;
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
        MAX10_CLK1_50 : in  std_logic;
        KEY           : in  std_logic_vector(1 downto 0);
        SW            : in  std_logic_vector(9 downto 0);
        LEDR          : out std_logic_vector(9 downto 0);

        SPI_CS_N      : out std_logic;
        SPI_SCK       : out std_logic;
        SPI_MOSI      : out std_logic;
        SPI_MISO      : in  std_logic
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

    process (MAX10_CLK1_50)
    begin
        if rising_edge(MAX10_CLK1_50) then
            if count < HALF_PERIOD - 1 then
                count <= count + 1;              -- wait
            else
                count <= 0;

                switches   <= SW(7 downto 0);
                write_mode <= SW(8);
                step_key   <= not KEY(0);
                reset_key  <= not KEY(1);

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
