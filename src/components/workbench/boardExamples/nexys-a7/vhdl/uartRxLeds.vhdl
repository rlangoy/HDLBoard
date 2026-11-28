library ieee;
use ieee.std_logic_1164.all;

-- Shows each byte the RS232 terminal (Settings > Board & I/O; opening this
-- example turns it on) sends on the LEDs. Start, and send from the
-- terminal's Send field: every character arrives on UART_RXD as one RS-232
-- frame (8N1, 115200 baud), and UART_Rx hands it over as a byte. On a real
-- Nexys A7, give UART_RXD the pin the master XDC calls UART_TXD_IN: the
-- board's own USB-UART.
--   LED7..LED0 : the last byte received, LED0 its least significant
--                bit: 'A' (x"41") lights LED6 and LED0
--   LED8       : lit after a frame whose stop bit was 0 (a framing
--                error: the sender uses another baud rate)
--   LED9       : toggles at every byte, so the same byte twice shows too
entity uartRxLeds is
    generic (
        CLOCK_FREQ : positive := 100_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        CLK100MHZ : in  std_logic;
        UART_RXD  : in  std_logic;
        LED       : out std_logic_vector(15 downto 0)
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
            Clk        => CLK100MHZ,
            Reset      => '0',
            Rx         => UART_RXD,
            Data       => rx_data,
            Valid      => rx_valid,
            FrameError => rx_error
        );

    -- How the last frame went: a good byte toggles byte_seen and clears
    -- the error; a framing error sets it.
    FrameStatus : process (CLK100MHZ)
    begin
        if rising_edge(CLK100MHZ) then
            if rx_valid = '1' then
                byte_seen <= not byte_seen;
                bad_frame <= '0';
            elsif rx_error = '1' then
                bad_frame <= '1';
            end if;
        end if;
    end process FrameStatus;

    LED(7 downto 0)   <= rx_data;
    LED(8)            <= bad_frame;
    LED(9)            <= byte_seen;
    LED(15 downto 10) <= (others => '0');

end architecture rtl;
