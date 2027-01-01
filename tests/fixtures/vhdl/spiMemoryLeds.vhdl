library ieee;
use ieee.std_logic_1164.all;

-- Writes a byte to an SPI memory and reads it back.
--   KEY0 : writes SW7..SW0 to address 0
--   KEY1 : reads address 0 and shows the byte on LEDR7..LEDR0
-- A test design: the SPI memory's integration tests write and read with it.
--
-- Both commands are four bytes, with CS_N low for all of them:
--   WRITE : 02, address high, address low, the byte to store
--   READ  : 03, address high, address low, then one byte for the answer
-- A key press while a command is being sent is ignored.
entity spiMemoryLeds is
    port (
        CLOCK_50 : in  std_logic;
        KEY_N    : in  std_logic_vector(3 downto 0);
        SW       : in  std_logic_vector(9 downto 0);
        LEDR     : out std_logic_vector(9 downto 0);

        SPI_CS_N : out std_logic;
        SPI_SCK  : out std_logic;
        SPI_MOSI : out std_logic;
        SPI_MISO : in  std_logic
    );
end entity spiMemoryLeds;

architecture rtl of spiMemoryLeds is

    constant WRITE_CMD  : std_logic_vector(7 downto 0)  := x"02";
    constant READ_CMD   : std_logic_vector(7 downto 0)  := x"03";
    constant ADDRESS    : std_logic_vector(15 downto 0) := x"0000";
    constant LAST_BYTE  : natural := 3;
    constant PAUSE_TIME : natural := 3;  -- CS_N must be high for 25 ns between commands

    type StateType is (IDLE, TRANSFER, PAUSE);
    signal State : StateType := IDLE;

    -- The keys as they were on the previous clock edge: a press is the
    -- edge where a key goes from released ('1') to pressed ('0').
    signal key_prev      : std_logic_vector(1 downto 0) := "11";
    signal write_pressed : boolean;
    signal read_pressed  : boolean;

    -- The four bytes of the command, the next one to send at the left end.
    signal command    : std_logic_vector(31 downto 0) := (others => '0');
    signal is_read    : boolean := false;
    signal byte_index : natural range 0 to LAST_BYTE := 0;
    signal pause_cnt  : natural range 0 to PAUSE_TIME := 0;

    signal cs_n     : std_logic := '1';
    signal start    : std_logic := '0';
    signal done     : std_logic;
    signal received : std_logic_vector(7 downto 0);
    signal led_byte : std_logic_vector(7 downto 0) := (others => '0');

begin

    Master : entity work.SpiMaster
        generic map (
            HALF_PERIOD => 2
        )
        port map (
            Clk     => CLOCK_50,
            Start   => start,
            DataOut => command(31 downto 24),
            DataIn  => received,
            Done    => done,
            SCK     => SPI_SCK,
            MOSI    => SPI_MOSI,
            MISO    => SPI_MISO
        );

    SPI_CS_N         <= cs_n;
    LEDR(7 downto 0) <= led_byte;
    LEDR(9 downto 8) <= "00";

    write_pressed <= key_prev(0) = '1' and KEY_N(0) = '0';
    read_pressed  <= key_prev(1) = '1' and KEY_N(1) = '0';

    CommandSender : process (CLOCK_50)
    begin
        if rising_edge(CLOCK_50) then
            key_prev <= KEY_N(1 downto 0);
            start    <= '0';                      -- low unless set below

            case State is

                when IDLE =>
                    byte_index <= 0;
                    if write_pressed or read_pressed then
                        if write_pressed then
                            command <= WRITE_CMD & ADDRESS & SW(7 downto 0);
                        else
                            command <= READ_CMD & ADDRESS & x"00";
                        end if;
                        is_read <= not write_pressed;
                        cs_n    <= '0';
                        start   <= '1';
                        State   <= TRANSFER;
                    end if;

                when TRANSFER =>
                    if done = '1' then
                        if byte_index = LAST_BYTE then
                            if is_read then
                                led_byte <= received;
                            end if;
                            cs_n      <= '1';
                            pause_cnt <= 0;
                            State     <= PAUSE;
                        else
                            byte_index <= byte_index + 1;
                            command    <= command(23 downto 0) & x"00";
                            start      <= '1';
                        end if;
                    end if;

                when PAUSE =>
                    if pause_cnt = PAUSE_TIME then
                        State <= IDLE;
                    else
                        pause_cnt <= pause_cnt + 1;
                    end if;

            end case;
        end if;
    end process CommandSender;

end architecture rtl;
