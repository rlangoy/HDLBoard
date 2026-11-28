-- Receives one byte at a time as RS-232 8N1: a start bit ('0'), 8 data
-- bits (LSB first) and a stop bit ('1'). The line is high when idle.
--   Valid      : one-clock pulse when Data holds a new byte
--   FrameError : one-clock pulse when the stop bit was '0'
library ieee;
use ieee.std_logic_1164.all;

entity UART_Rx is
    generic (
        CLOCK_FREQ : positive := 50_000_000;
        BAUD_RATE  : positive := 115_200
    );
    port (
        Clk        : in  std_logic;
        Reset      : in  std_logic;
        Rx         : in  std_logic;

        Data       : out std_logic_vector(7 downto 0) := (others => '0');
        Valid      : out std_logic := '0';
        FrameError : out std_logic := '0'
    );
end entity UART_Rx;


architecture RTL of UART_Rx is

    -- Number of clock cycles in one UART bit
    constant CLKS_PER_BIT  : positive := CLOCK_FREQ / BAUD_RATE;
    constant CLKS_HALF_BIT : positive := CLKS_PER_BIT / 2;

    type StateType is (IDLE, START_BIT, DATA_BITS, STOP_BIT);
    signal State : StateType := IDLE;

    -- Synchronize the asynchronous Rx input to Clk
    signal RxMeta : std_logic := '1';
    signal RxSync : std_logic := '1';

    signal ClkCnt   : natural range 0 to CLKS_PER_BIT - 1 := 0;
    signal BitIndex : natural range 0 to 7 := 0;

    signal ReceivedByte : std_logic_vector(7 downto 0) := (others => '0');

begin

    -- Two flip-flops reduce the risk of metastability affecting the receiver.
    Synchronizer : process (Clk)
    begin
        if rising_edge(Clk) then
            RxMeta <= Rx;
            RxSync <= RxMeta;
        end if;
    end process Synchronizer;


    Receiver : process (Clk)
    begin
        if rising_edge(Clk) then

            -- Valid and FrameError are pulses lasting one clock cycle.
            Valid      <= '0';
            FrameError <= '0';

            if Reset = '1' then
                State <= IDLE;
                ClkCnt <= 0;

            else
                case State is

                    -- Wait for the start bit.
                    when IDLE =>
                        ClkCnt <= 0;

                        if RxSync = '0' then
                            State <= START_BIT;
                        end if;


                    -- Check the middle of the start bit.
                    when START_BIT =>
                        if ClkCnt = CLKS_HALF_BIT - 1 then
                            ClkCnt <= 0;

                            if RxSync = '0' then
                                BitIndex <= 0;
                                State <= DATA_BITS;
                            else
                                State <= IDLE;  -- False start
                            end if;
                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;


                    -- Read one data bit every bit period, LSB first.
                    when DATA_BITS =>
                        if ClkCnt = CLKS_PER_BIT - 1 then
                            ClkCnt <= 0;

                            ReceivedByte(BitIndex) <= RxSync;

                            if BitIndex = 7 then
                                State <= STOP_BIT;
                            else
                                BitIndex <= BitIndex + 1;
                            end if;

                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;


                    -- A high stop bit means that the byte is complete.
                    when STOP_BIT =>
                        if ClkCnt = CLKS_PER_BIT - 1 then
                            ClkCnt <= 0;
                            State <= IDLE;

                            if RxSync = '1' then
                                Data  <= ReceivedByte;
                                Valid <= '1';
                            else
                                FrameError <= '1';
                            end if;

                        else
                            ClkCnt <= ClkCnt + 1;
                        end if;

                end case;
            end if;
        end if;
    end process Receiver;

end architecture RTL;
