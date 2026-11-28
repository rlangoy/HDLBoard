-- SPDX-License-Identifier: GPL-2.0-only
-- The textbook first UART echo (docs/impl_rs232_terminal.md § 13), for the RS232 terminal's
-- integration tests: what arrives on UART_RXD goes back out on UART_TXD, and the last byte
-- received is shown on LEDR(7 downto 0). No FIFO, on purpose.
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

-- 115200 baud from a 50 MHz clock: 434 clock cycles per bit.
entity uart_echo is
  port (
    CLOCK_50 : in  std_logic;
    KEY_N    : in  std_logic_vector(3 downto 0);
    UART_RXD : in  std_logic;
    UART_TXD : out std_logic;
    LEDR     : out std_logic_vector(9 downto 0)
  );
end entity;

architecture rtl of uart_echo is
  constant CLKS_PER_BIT : integer := 434;
  type rx_state_t is (IDLE, START, DATA, STOP);
  signal rx_state : rx_state_t := IDLE;
  signal rx_sync  : std_logic_vector(1 downto 0) := "11";
  signal rx_count : integer range 0 to CLKS_PER_BIT := 0;
  signal rx_bit   : integer range 0 to 7 := 0;
  signal rx_shift : std_logic_vector(7 downto 0) := (others => '0');
  signal rx_done  : std_logic := '0';

  type tx_state_t is (T_IDLE, T_START, T_DATA, T_STOP);
  signal tx_state : tx_state_t := T_IDLE;
  signal tx_count : integer range 0 to CLKS_PER_BIT := 0;
  signal tx_bit   : integer range 0 to 7 := 0;
  signal tx_shift : std_logic_vector(7 downto 0) := (others => '0');
  signal tx_line  : std_logic := '1';
begin
  UART_TXD <= tx_line;

  receiver : process (CLOCK_50)
  begin
    if rising_edge(CLOCK_50) then
      rx_sync <= rx_sync(0) & UART_RXD;
      rx_done <= '0';
      case rx_state is
        when IDLE =>
          if rx_sync(1) = '0' then
            rx_state <= START;
            rx_count <= 0;
          end if;
        when START =>
          if rx_count = CLKS_PER_BIT / 2 then
            if rx_sync(1) = '0' then
              rx_state <= DATA;
              rx_count <= 0;
              rx_bit <= 0;
            else
              rx_state <= IDLE;
            end if;
          else
            rx_count <= rx_count + 1;
          end if;
        when DATA =>
          if rx_count = CLKS_PER_BIT - 1 then
            rx_count <= 0;
            rx_shift <= rx_sync(1) & rx_shift(7 downto 1);
            if rx_bit = 7 then
              rx_state <= STOP;
            else
              rx_bit <= rx_bit + 1;
            end if;
          else
            rx_count <= rx_count + 1;
          end if;
        when STOP =>
          if rx_count = CLKS_PER_BIT - 1 then
            rx_state <= IDLE;
            rx_done <= '1';
          else
            rx_count <= rx_count + 1;
          end if;
      end case;
    end if;
  end process;

  LEDR <= "00" & rx_shift;

  transmitter : process (CLOCK_50)
  begin
    if rising_edge(CLOCK_50) then
      case tx_state is
        when T_IDLE =>
          tx_line <= '1';
          if rx_done = '1' then
            tx_shift <= rx_shift;
            tx_state <= T_START;
            tx_count <= 0;
          end if;
        when T_START =>
          tx_line <= '0';
          if tx_count = CLKS_PER_BIT - 1 then
            tx_count <= 0;
            tx_bit <= 0;
            tx_state <= T_DATA;
          else
            tx_count <= tx_count + 1;
          end if;
        when T_DATA =>
          tx_line <= tx_shift(tx_bit);
          if tx_count = CLKS_PER_BIT - 1 then
            tx_count <= 0;
            if tx_bit = 7 then
              tx_state <= T_STOP;
            else
              tx_bit <= tx_bit + 1;
            end if;
          else
            tx_count <= tx_count + 1;
          end if;
        when T_STOP =>
          tx_line <= '1';
          if tx_count = CLKS_PER_BIT - 1 then
            tx_state <= T_IDLE;
          else
            tx_count <= tx_count + 1;
          end if;
      end case;
    end if;
  end process;
end architecture;
