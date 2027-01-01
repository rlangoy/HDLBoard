# Memory files (`.hex`)

A memory file holds the bytes of a ROM, a small program for your own CPU, or a lookup table. You edit the bytes in HDLBoard's HEX editor, and your VHDL or Verilog design reads them. From HDLBoard 1.10.0.

**Quick look:** open **Examples › ROM to LEDs** and press **Start**. The switches choose an address in `pattern.hex`, and the LEDs show the byte stored there.

## Make one

1. Press **+** (New File) in Files and choose **Memory .hex**.
2. Give it a name, such as `program`, and a size from 1 to 65,536 bytes. All bytes start as `00`, and you can change the size later.
3. Click a byte and type two hex digits. In the **ASCII** column you type text instead.
4. Choose **Generate HDL** and follow the box that opens. It shows what to paste, and where.
5. Press **Start**.

You can also upload a `.hex` file or drop it on the editor.

## What is in the file

A `.hex` file is plain text. HDLBoard writes one byte per line, as two hex digits:

```text
01
02
04
08
```

The first byte is address 0, the next byte is address 1, and so on. Empty lines are skipped. This format is called **RAW HEX**.

| In the file | Works? |
|---|---|
| One byte per line (`4F`) | **Yes.** This is what HDLBoard writes. |
| Several bytes on a line (`41 42 43`) | Yes |
| Small letters, or a single digit (`4f`, `7`) | Yes |
| Empty lines, also at the top | Yes, but they are not needed. **Start the file with the first byte.** |
| Windows or Linux line endings | Yes |
| `0x4F`, `4Fh` or `x"4F"` | No. Write only the digits: `4F`. |
| Comments (`//`), addresses (`@10`), or words of more than two digits (`1A2B`) | Verilog's `$readmemh` can read these, but the HEX editor shows the file as text instead of bytes. They cannot be made into a VHDL package. |
| **Intel HEX** (lines that start with `:`) | Not directly. Press **Convert to RAW HEX** when you open the file. |

Two different formats use the ending `.hex`. `$readmemh` reads RAW HEX, but not Intel HEX. **Export** in the HEX editor saves the bytes as either one.

## Use it in VHDL

**Generate HDL › Create VHDL memory package** makes `program_pkg.vhd` from `program.hex`. Your own file then needs two lines.

Just above your entity:

```vhdl
use work.program_pkg.all;
```

Between `architecture … is` and `begin`:

```vhdl
signal program_mem : program_mem_t := PROGRAM_DATA;
```

With 256 bytes, read one with a line like this after `begin`. It needs `use ieee.numeric_std.all;` at the top of the file. In a smaller memory, use fewer address bits, so that the address is never outside it: 16 bytes need `SW(3 downto 0)`.

```vhdl
LEDR(7 downto 0) <= program_mem(to_integer(unsigned(SW(7 downto 0))));
```

The package is a **copy** of the bytes. When you change `program.hex`, press **Update** below the bytes, and then Start.

## Use it in Verilog

**Generate HDL › Copy Verilog $readmemh code** copies this, for a file of 256 bytes. Paste it inside the module, after the ports:

```verilog
reg [7:0] program_mem [0:255];

initial begin
    $readmemh("program.hex", program_mem);
end
```

Read a byte with a line like this:

```verilog
assign LEDR[7:0] = program_mem[SW[7:0]];
```

When you change a byte, just press Start again. When you change the **size**, copy the code again, because the size is written in it.

## Put the bytes in the SPI memory

**Fill SPI memory** copies the bytes into the [SPI Memory](spi_memory.md) panel on the board, from address `0000`. The rest of the memory becomes `00`. The panel is turned on if it was off.

This is a **copy** too. When you change the file after that, HDLBoard says that your changes are not in the SPI memory yet, until you close or reload the page. Press **Fill SPI memory** again, and then Start. **Ctrl+Z** in the panel brings back the bytes it had, until a run changes the memory.

## On a real board

Both ways are written to work in FPGA tools as well as in simulation, but HDLBoard's generated code has not been tested in Quartus or Vivado yet.

- **VHDL:** add the package file to your project. The tool does not need the `.hex` file.
- **Verilog:** the tool must find the `.hex` file, so put it in the project folder.

A VHDL function that opens and reads the `.hex` file itself works in simulation only. Use the package for the board.

## If something is wrong

| What you see | What to do |
|---|---|
| *… reads "program.hex", which is not in the project* in the console | Add or upload the file. In the code, write only the file name, with no folder and spelled as in Files. |
| *program_pkg.vhd is out of date* | Press **Update**, then Start. |
| *Your changes are not in the SPI memory yet* | Press Stop, then **Fill SPI memory**, then Start. |
| Text instead of a grid of bytes | The message above the text names the first line that is not a byte. Correct it there, or convert the file if it is Intel HEX. |
| All values are `X` in Verilog | Check that the file was read, that it is RAW HEX, and that the address is known and inside the memory. Look for a message from `$readmemh` in the console. |

## Keys in the HEX editor

| Key | What it does |
|---|---|
| Arrows, Home, End, Page Up, Page Down | Move |
| Shift + arrows, or drag | Select several bytes |
| Ctrl+C, Ctrl+V | Copy and paste. Paste writes over the bytes; it never moves the ones after them. |
| Delete | Set to `00` |
| Ctrl+Z, Ctrl+Y | Undo and redo |
| Ctrl+Space | Switch between the hex and ASCII columns |

How the editor is built: [impl_hex_editor.md](impl_hex_editor.md).
