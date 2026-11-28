library ieee;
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
        MAX10_CLK1_50 : in  std_logic;
        UART_RXD      : in  std_logic;
        LEDR          : out std_logic_vector(9 downto 0)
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
            Clk        => MAX10_CLK1_50,
            Reset      => '0',
            Rx         => UART_RXD,
            Data       => rx_data,
            Valid      => rx_valid,
            FrameError => rx_error
        );

    -- How the last frame went: a good byte toggles byte_seen and clears
    -- the error; a framing error sets it.
    FrameStatus : process (MAX10_CLK1_50)
    begin
        if rising_edge(MAX10_CLK1_50) then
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
