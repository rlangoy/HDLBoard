library ieee;
use ieee.std_logic_1164.all;

-- Sends one byte to an SPI device and receives one at the same time, in SPI
-- mode 0, most significant bit first.
--
-- The four steps of SPI mode 0, as the states below do them:
--   IDLE     : SCK is low. Start puts the first bit on MOSI.
--   SCK_LOW  : the bit on MOSI is given time to settle.
--   SCK_HIGH : SCK went high: the device reads MOSI, and we read MISO.
--              When SCK goes low again, the next bit is put on MOSI.
--   FINISH   : all 8 bits are sent. SCK is kept low for half an SCK period
--              more, so that CS_N may go high at Done.
--
--   Start : one-clock pulse; DataOut is stored when Start is seen in IDLE.
--   Done  : one-clock pulse when the byte is sent and DataIn holds the one
--           received. Start the next byte, or take CS_N high.
--
-- CS_N belongs to the design that uses SpiMaster, because one command is
-- several bytes: CS_N stays low for all of them.
entity SpiMaster is
    generic (
        -- Clocks SCK is low, and clocks it is high: 2 clocks of 20 ns are 40 ns.
        -- The 23LC512 needs at least 25 ns of each.
        HALF_PERIOD : positive := 2
    );
    port (
        Clk     : in  std_logic;
        Start   : in  std_logic;
        DataOut : in  std_logic_vector(7 downto 0);

        DataIn  : out std_logic_vector(7 downto 0);
        Done    : out std_logic;

        SCK     : out std_logic;
        MOSI    : out std_logic;
        MISO    : in  std_logic
    );
end entity SpiMaster;

architecture rtl of SpiMaster is

    type StateType is (IDLE, SCK_LOW, SCK_HIGH, FINISH);
    signal State : StateType := IDLE;

    signal ClkCnt   : natural range 0 to HALF_PERIOD - 1 := 0;
    signal TimeIsUp : boolean;                    -- SCK has been low, or high, long enough
    signal BitCnt   : natural range 0 to 7 := 0;  -- bits sent so far

    signal SendReg    : std_logic_vector(7 downto 0) := (others => '0');  -- its left bit is on MOSI
    signal ReceiveReg : std_logic_vector(7 downto 0) := (others => '0');  -- MISO comes in at the right

begin

    SCK      <= '1' when State = SCK_HIGH else '0';
    MOSI     <= SendReg(7);
    DataIn   <= ReceiveReg;
    TimeIsUp <= ClkCnt = HALF_PERIOD - 1;

    ByteTransfer : process (Clk)
    begin
        if rising_edge(Clk) then
            Done <= '0';                          -- low unless set below

            if State = IDLE or TimeIsUp then
                ClkCnt <= 0;
            else
                ClkCnt <= ClkCnt + 1;
            end if;

            case State is

                when IDLE =>
                    if Start = '1' then
                        SendReg <= DataOut;       -- the first bit is now on MOSI
                        BitCnt  <= 0;
                        State   <= SCK_LOW;
                    end if;

                when SCK_LOW =>
                    if TimeIsUp then              -- SCK goes high: read MISO
                        ReceiveReg <= ReceiveReg(6 downto 0) & MISO;
                        State      <= SCK_HIGH;
                    end if;

                when SCK_HIGH =>
                    if TimeIsUp then              -- SCK goes low: on to the next bit
                        SendReg <= SendReg(6 downto 0) & '0';
                        if BitCnt = 7 then
                            State <= FINISH;
                        else
                            BitCnt <= BitCnt + 1;
                            State  <= SCK_LOW;
                        end if;
                    end if;

                when FINISH =>
                    if TimeIsUp then
                        Done  <= '1';
                        State <= IDLE;
                    end if;

            end case;
        end if;
    end process ByteTransfer;

end architecture rtl;
