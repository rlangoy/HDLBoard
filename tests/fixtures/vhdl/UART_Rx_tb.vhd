-- Sends 'A' (0x41) to UART_Rx as one RS-232 frame, then 'B' (0x42) with a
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
