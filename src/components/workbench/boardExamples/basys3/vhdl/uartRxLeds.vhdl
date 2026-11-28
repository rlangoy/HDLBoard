library ieee;
use ieee.std_logic_1164.all;

-- Shows each byte the RS232 terminal (Settings > Board & I/O; opening this
-- example turns it on) sends on the LEDs. Start, and send from the
-- terminal's Send field: every character arrives on UART_RXD as one RS-232
-- frame (8N1, 115200 baud), and UART_Rx hands it over as a byte. On a real
-- Basys 3, give UART_RXD the pin the master XDC calls RsRx: the board's own
-- USB-UART.
--   led7..led0 : the last byte received, led0 its least significant
--                bit: 'A' (x"41") lights led6 and led0
--   led8       : lit after a frame whose stop bit was 0 (a framing
--                error: the sender uses another baud rate)
--   led9       : toggles at every byte, so the same byte twice shows too
entity uartRxLeds is
    generic (
        CLOCK_FREQ : positive := 100_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        clk      : in  std_logic;
        UART_RXD : in  std_logic;
        led      : out std_logic_vector(15 downto 0)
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
            Clk        => clk,
            Reset      => '0',
            Rx         => UART_RXD,
            Data       => rx_data,
            Valid      => rx_valid,
            FrameError => rx_error
        );

    -- How the last frame went: a good byte toggles byte_seen and clears
    -- the error; a framing error sets it.
    FrameStatus : process (clk)
    begin
        if rising_edge(clk) then
            if rx_valid = '1' then
                byte_seen <= not byte_seen;
                bad_frame <= '0';
            elsif rx_error = '1' then
                bad_frame <= '1';
            end if;
        end if;
    end process FrameStatus;

    led(7 downto 0)   <= rx_data;
    led(8)            <= bad_frame;
    led(9)            <= byte_seen;
    led(15 downto 10) <= (others => '0');

end architecture rtl;
