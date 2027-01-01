# SPI Memory

*How it is built: [impl_spi_memory.md](impl_spi_memory.md).*

The **SPI Memory** panel is a memory chip connected to your design with four wires. Your design
reads and writes its bytes, and you see them change. It behaves like a real chip you can buy,
the Microchip **23LC512**: 65,536 bytes of SRAM.

## Try it

1. Open **Examples › SPI Memory**. The panel appears beside the switches and LEDs, filled with the
   bytes of `spi_data.hex`: `00` to `07` at the addresses `00` to `07`, and then the text `HELLO`. (If the memory
   already had other bytes they are kept; press *Fill it from spi_data.hex* in the console.)
2. Press **Start**, and then **KEY0**. The design reads the byte at address `00` and goes to the next address. *Last* in the panel says `READ at 0000`, and the LEDs show
   the byte, `0x00`. Press again: `0x01`, and so on. The ninth byte is `0x48`, the letter `H`.
3. Now write: turn on **SW8** and set SW7 to SW0 to `0x21`. **KEY1** goes back to address `00`, and **KEY0** writes the byte there. The panel marks it, and the LEDs show it.
4. Read it back: turn off SW8, press **KEY1** and then **KEY0**. The LEDs show `0x21`.
5. Press **Stop** and open `spi_data.hex` in Files. Click the first `00` and type `4A`. Press **Fill SPI memory**, **Start** and **KEY0**. The LEDs show `0x4A`, the letter `J`.

On a Basys 3 the buttons are btnC and btnU, and on a Nexys A7 BTNC and BTNU. With **Bouncy** contacts, in the **•••** menu of the Pushbuttons panel, one press may read or write several bytes.
So may a real button, if neither the board nor the design filters it.

The example sets the switches and the LEDs to **Group by 8** and **Hex**. Choose **Binary** in the **•••** menu of a
panel to see the eight bits.

**With a testbench:** open **Examples › SPI Memory Testbench**. This fills the memory with the text `HELLO`, from `spi_hello.hex`.
Press **Start**. The testbench presses the buttons for you: the design reads the five letters and writes a `!` after them.

- The **SPI Memory** panel now shows `HELLO!`, with the new byte marked.
- **Waveform** shows the letters as ASCII above the four SPI signals. (The two Ls are one long `'L'`, since the byte stays the same.)

The memory is not in the testbench file: it is the chip in the panel. A testbench of your own gets it in the same way, when
the four SPI signals are its only ports:

```vhdl
entity my_tb is
    port (
        SPI_CS_N : out std_logic;
        SPI_SCK  : out std_logic;
        SPI_MOSI : out std_logic;
        SPI_MISO : in  std_logic
    );
end entity my_tb;
```

To use the panel with your own design, turn on **Settings › Board & I/O › Show the SPI memory**.

## The panel

```text
┌ ⠿ SPI Memory ─────────────────────────── ••• ┐
│ ◉ Connected │ 23LC512 · 64 KB · SPI mode 0    │
│ Last: WRITE at 0002, 1 byte                   │
│ Addr │ 00 01 02 03 04 05 06 07 │ ASCII        │
│ 0000 │ 48 69 21 00 00 00 00 00 │ Hi!.....     │
│ 0008 │ 00 00 00 00 00 00 00 00 │ ........     │
│ 0010 │ 00 00 00 00 00 00 00 00 │ ........     │
│ Address [0002]  0x21 = 33 = …  [Clear memory] │
│ (one line with a hint, empty when all is well)│
└───────────────────────────────────────────────┘
```

- **Change a byte:** press Stop, click it and type two hex digits, or click in the ASCII column
  and type text. The keys are those of the [HEX editor](MEMORY_FILES.md#keys-in-the-hex-editor).
- **Fill it from a file:** open a [`.hex` file](MEMORY_FILES.md) and press **Fill SPI memory** above the bytes. They are
  copied to address `0000` and on, and the rest becomes `00`. It is a copy, as when a real chip is programmed: when you
  change the file, press the button again.
- **While the simulation runs** you can look, but not type. Bytes your design has changed since Start are marked.
- **Last** shows the newest command the chip understood. Look here first when something is wrong.
- **Address** goes to an address: type it in hex. Beside it is the byte there in hex, decimal and binary, and as a character.
- **The bytes stay** when you press Stop and Start, as if the chip kept its power while you
  reprogrammed the FPGA. They are saved with the project.
  The next Start begins with the bytes you see in the panel. **Clear memory** sets them all to `00`.

## The four wires

| Port | In your design | What it does |
|---|---|---|
| `SPI_CS_N` | output | Chip select: low during a command, high between commands |
| `SPI_SCK` | output | Clock: low when idle |
| `SPI_MOSI` | output | Bits from your design to the memory |
| `SPI_MISO` | input | Bits from the memory to your design |

```vhdl
SPI_CS_N : out std_logic;
SPI_SCK  : out std_logic;
SPI_MOSI : out std_logic;
SPI_MISO : in  std_logic
```
```verilog
output SPI_CS_N,
output SPI_SCK,
output SPI_MOSI,
input  SPI_MISO
```

If your ports have other names, choose **••• › SPI signals…**. All four must be in your design.

## The two commands

Take `SPI_CS_N` low, send the bytes, and take it high again. Each byte goes most significant bit first.

| Command | Send | Then |
|---|---|---|
| **READ** | `03`, address high byte, address low byte | Each 8 clocks more give one byte on `SPI_MISO` |
| **WRITE** | `02`, address high byte, address low byte | Each byte you send is stored |

The address moves on by itself, so one command can read or write many bytes. After `FFFF` comes `0000`.

| Example | Bytes on MOSI |
|---|---|
| Write `21` at address `0002` | `02 00 02 21` |
| Read two bytes from address `0000` | `03 00 00`, then 16 clocks |

```text
            command 03       address         first byte read
CS_N  ‾‾\____________________________________________________/‾‾
SCK   ____/‾\_/‾\_ … _/‾\_/‾\_ …   _/‾\____/‾\_/‾\_ … _/‾\______
clock      1   2       8   9         24     25  26      32
MOSI     < 0 >< 0 > … < 1 >< A15 > … < A0 >   (not used)
MISO  ------------- not driven ----------< D7 >< D6 > … < D0 >--
```

The rules of **SPI mode 0**:

- **First**, put the first bit on `SPI_MOSI` while SCK is still low.
- **Change** `SPI_MOSI` when SCK goes **low**. The memory reads it when SCK goes high.
- **Read** `SPI_MISO` when SCK goes **high**. The memory changes it when SCK goes low.
- **Last**, keep SCK low for half a clock before you take `SPI_CS_N` high.

## If it does not work

| The panel says | What to check |
|---|---|
| *Not connected: SPI_MISO is not in your design* | Add the port, or choose your own names under ••• › SPI signals… |
| *SPI_CS_N has not been high yet* | It must be high before the first command. Give it a start value of `'1'`. |
| *Ready. No command yet* | Your design has not taken `SPI_CS_N` low. |
| *CS_N went low, but SCK did not move* | Is the clock being made while `SPI_CS_N` is low? |
| *CS_N went high after 7 clocks. A command needs 24* | `SPI_CS_N` must stay low for the whole command. |
| *Unknown command 06* | The first byte must be `02` or `03`. `01`, `04` or `06` often means that the bits are one clock early or late. |
| *READ at 0000, 1 byte and 7 bits* | The last byte was cut short. Count the clocks. |
| *MOSI changes as SCK goes high* | Change `SPI_MOSI` when SCK goes low. The simulator may still give the right answer; a real chip may not. |
| *Too fast for the real chip* | SCK may be at most 20 MHz: 25 ns high and 25 ns low. With a 50 MHz clock, let SCK change every second clock cycle. The first SCK must also come at least 25 ns after `SPI_CS_N` goes low. |
| *SCK was high when CS_N went low* | In mode 0, SCK is low when idle. |
| *A signal was not 0 or 1* | Is every SPI output given a value, also at reset? |
| *Too many writes to show* | The memory still works, but the panel no longer follows it. The next Start begins with the bytes shown, without the later writes. Let your design write less often. |

The last five hints stay until the next Start. Your design keeps running.

## On a real board

Connect a 23LC512 to a header with 3.3 V pins. Use 3.3 V, never 5 V, since FPGA pins do not tolerate it.

| Pin | Name | Connect to |
|---|---|---|
| 1 | CS | `SPI_CS_N` |
| 2 | SO | `SPI_MISO` |
| 3 | SIO2 | 3.3 V, through a resistor (10 kΩ, say). It is not used in SPI mode, but must not be left open |
| 4 | VSS | GND |
| 5 | SI | `SPI_MOSI` |
| 6 | SCK | `SPI_SCK` |
| 7 | HOLD | 3.3 V |
| 8 | VCC | 3.3 V |

Four things differ from the panel:

- A real SRAM forgets its bytes without power, and starts with unknown ones. Write before you read.
- The chip has more commands, such as the one for its mode register (`01`). The panel has only READ and WRITE.
- The panel has the limits of the 23LC512-I. The 23LC512-E, for a wider temperature range, takes at most 16 MHz: 32 ns high and 32 ns low.
  The examples use 1 MHz, which suits both.
- The panel checks the SCK speed and when MOSI changes. It does not check how long `SPI_CS_N` stays low after the last clock (50 ns)
  or high between two commands (25 ns), nor the chip's delay before `SPI_MISO` is right (up to 25 ns). For the 23LC512-E both are 32 ns. See the
  [data sheet](https://ww1.microchip.com/downloads/aemDocuments/documents/MPD/ProductDocuments/DataSheets/23A512-23LC512-512-Kbit-SPI-Serial-SRAM-with-SDI-and-SQI-Interface-20005155C.pdf).
