library ieee;
use ieee.std_logic_1164.all;

-- Press KEY0 to send 'A', KEY1 to send 'B' over RS-232 (8N1, 115200 baud)
-- on UART_TXD, to the RS232 terminal (Settings > Board & I/O; opening this
-- example turns it on): Start, and read the characters there. On real
-- hardware, route UART_TXD to a GPIO pin with a USB-UART adapter.
-- A button press while a frame is still being sent is ignored.
-- On a busy server the simulation runs slowly, so quick button presses can
-- reach the design while a frame is still being sent: they are ignored too.
entity keyUartTx is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        MAX10_CLK1_50 : in  std_logic;
        KEY           : in  std_logic_vector(1 downto 0);
        UART_TXD      : out std_logic
    );
end entity keyUartTx;

architecture rtl of keyUartTx is

    constant CHAR_A : std_logic_vector(7 downto 0) := x"41";  -- ASCII 'A'
    constant CHAR_B : std_logic_vector(7 downto 0) := x"42";  -- ASCII 'B'

    -- The buttons as they were on the previous clock edge: a press is the
    -- edge where a button goes from released ('1') to pressed ('0').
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
            Clk      => MAX10_CLK1_50,
            Reset    => '0',
            Data     => tx_data,
            Start    => tx_start,
            Tx       => UART_TXD,
            Busy     => tx_busy,
            Complete => open
        );

    key0_pressed <= key_prev(0) = '1' and KEY(0) = '0';
    key1_pressed <= key_prev(1) = '1' and KEY(1) = '0';

    -- Picks the character for the pressed button and gives the transmitter
    -- a one-clock Start pulse, but only when it is idle.
    CharacterSelector : process (MAX10_CLK1_50)
    begin
        if rising_edge(MAX10_CLK1_50) then
            key_prev <= KEY(1 downto 0);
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
