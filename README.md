# HDLBoard - free VHDL & Verilog simulator with an interactive FPGA board

[![Try Online](https://img.shields.io/badge/Try%20Online-brightgreen)](https://hdlboard.onrender.com/)
[![GitHub Release](https://badgen.net/github/release/rlangoy/HDLBoard)](https://github.com/rlangoy/HDLBoard/releases/latest)
[![hdlboard](https://snapcraft.io/hdlboard/badge.svg)](https://snapcraft.io/hdlboard)
[![License: GPL-2.0](https://img.shields.io/badge/License-GPL--2.0-blue.svg)](LICENSE)

A free VHDL and Verilog simulator with an interactive virtual FPGA board.<br> 

**[Try it online](https://hdlboard.onrender.com/)** or simply **[Download the Windows/Linux/macOS App](https://github.com/rlangoy/HDLBoard/releases)** <br>


[![Animated preview of the HDLBoard demonstration](assets/demo.gif)](https://github.com/rlangoy/HDLBoard/raw/refs/heads/main/assets/demo.mp4)

## Get started

### Try it in one minute

1. Open the [online simulator](https://hdlboard.onrender.com/) or start the Windows, macOS or Linux app.
2. The starter design already connects the switches to the LEDs:

   ```vhdl
   LEDR <= SW;
   ```

3. Press **Start**, then flip a few switches on the board. The matching LEDs light up.
4. Edit the line, for example to `LEDR <= not SW;` or `LEDR(0) <= SW(0) and SW(1);`, and start again.

For something with buttons and displays, open the **[4-bit adder and hex counter example](https://hdlboard.onrender.com/?project=projects/adder-and-counter/adder-and-counter.hdlboard.json)**. In it, KEY0 counts up, KEY1 resets, and the count is shown on the LEDs and in hex on the 7-segment displays. A self-checking testbench for the adder is included.

Every board port is optional, so a first lab can declare only `SW` and `LEDR`.

### Ways to run it

| Option | Best for | How |
|---|---|---|
| **Online** | Trying it out, with nothing to install | [hdlboard.onrender.com](https://hdlboard.onrender.com/) |
| **Windows app** | Working offline on your own PC. GHDL and Icarus Verilog are included. Every installer since 1.2.4 is built by GitHub Actions from this repository. It is not code-signed, so if SmartScreen warns, choose **More info → Run anyway**. | [Releases page](https://github.com/rlangoy/HDLBoard/releases) |
| **Linux app** | Working offline on Ubuntu 22.04/24.04 or Linux Mint 21/22 (64-bit x86). One AppImage file or a snap, GHDL and Icarus Verilog included. See [Installing on Linux](#installing-on-linux). | [Releases page](https://github.com/rlangoy/HDLBoard/releases) |
| **Mac app** | Working offline on a Mac with Apple silicon (macOS 14+) or an Intel processor (macOS 12+). One disk image per kind of Mac, GHDL and Icarus Verilog included, from 1.8.0. It is not notarized by Apple, so allow it once with **Open Anyway**. See [Installing on macOS](#installing-on-macos). | [Releases page](https://github.com/rlangoy/HDLBoard/releases) |
| **Self-hosted** | A classroom, lab or personal server (Docker on Linux, macOS or Windows/WSL) | [HOSTING.md](docs/HOSTING.md) |
| **From source** | Development and contributing | [BUILDING.md](docs/BUILDING.md) |

### Installing on Linux

The Linux app is one file, `HDLBoard-<version>-x86_64.AppImage`, on the [Releases page](https://github.com/rlangoy/HDLBoard/releases). It needs no installation and no administrator rights.

Ubuntu 22.04 compatibility applies to builds from the updated packaging in this repository. The published v1.6.2 AppImage still requires Ubuntu 24.04 or Linux Mint 22; use a release built with the new packaging for Ubuntu 22.04 or Mint 21.

1. Download the `.AppImage` file.
2. Allow it to run. In the file manager, open *Properties → Permissions* and tick *Allow executing file as program* (the wording differs between desktops). Or, in a terminal: `chmod +x HDLBoard-*.AppImage`.
3. Double-click it.

**If it does not start**

- Start it from a terminal (`./HDLBoard-*.AppImage`) to see the error message.
- On a system where AppImages cannot be mounted, extract it and run the extracted copy instead: `./HDLBoard-*.AppImage --appimage-extract`, then `./squashfs-root/AppRun`.
- The AppImage embeds the static [type2-runtime](https://github.com/AppImage/type2-runtime), including libfuse. You do not need to install `libfuse2` or `libfuse2t64`. If kernel FUSE support is unavailable, use the extraction method above.

**Good to know**

- **Made for:** Ubuntu 22.04/24.04 LTS and Linux Mint 21.x/22.x on 64-bit x86. Other distributions and ARM are not supported yet. [linuxAppImage/README.md](linuxAppImage/README.md#tested-on) lists what has been tested.
- **Offline:** Once downloaded, it needs no network, and nothing else to install. It includes GHDL 6.0.0 and Icarus Verilog 13.0, and never uses a GHDL or Icarus installed on the system.
- **Check the download:** Put the `.sha256` file from the release beside the AppImage and run `sha256sum -c HDLBoard-*.AppImage.sha256`. It should print `OK`.
- **Your files:** Settings, saved projects and the logs (`logs/backend.log`, `logs/chromium.log`) are in `~/.config/HDLBoard`.
- **Updating:** Download the new file and delete the old one. Deleting the AppImage leaves your settings and projects in place.
- **Sandbox:** On a default Ubuntu 24.04 or Mint 22 desktop the app starts without Chromium's OS sandbox, because Ubuntu blocks what it needs for programs that are not installed as packages. The window still shows only HDLBoard's own page. [linuxAppImage/README.md](linuxAppImage/README.md#the-chromium-sandbox) explains this and has an AppArmor profile for lab administrators.
- **No menu entry and no automatic updates.** To add HDLBoard to the application menu, use a tool such as Gear Lever or AppImageLauncher. Or install the snap instead.

#### Or install the snap

The same app is also a strictly confined snap, `hdlboard_<version>_amd64.snap`, on the [Releases page](https://github.com/rlangoy/HDLBoard/releases). Unlike the AppImage, it adds HDLBoard to the application menu.

```sh
sudo snap install --dangerous hdlboard_<version>_amd64.snap
```

`--dangerous` is needed because the file does not come from the Snap Store. Start HDLBoard from the application menu, or with `snap run hdlboard`.

- **Your files:** Settings, projects and logs are in `~/snap/hdlboard/current/.config/HDLBoard/`, and are kept when you update.
- **Projects folder:** Any folder in your home folder works. For projects on a USB stick, run `sudo snap connect hdlboard:removable-media` once.
- **GitHub sign-in:** To keep the GitHub token in the desktop keyring, run `sudo snap connect hdlboard:password-manager-service` once.
- **Updating:** Install the new `.snap` file the same way. A snap installed from a file is not updated automatically.
- **Removing:** `sudo snap remove hdlboard`.
- [linuxSnap/README.md](linuxSnap/README.md) has the details.

### Installing on macOS

The Mac app is a disk image on the [Releases page](https://github.com/rlangoy/HDLBoard/releases), one for each kind of Mac, from 1.8.0 on.

| File | For |
|---|---|
| `HDLBoard-<version>-arm64.dmg` | Apple silicon (M1 and later), macOS 14 Sonoma or later |
| `HDLBoard-<version>-x64.dmg` | Intel processors, macOS 12 Monterey or later |

To see which you have, choose Apple menu › **About This Mac**: it shows *Chip* (Apple M…) or *Processor* (Intel).

1. Download the `.dmg` for your Mac and double-click it.
2. Drag **HDLBoard** onto **Applications**, then eject the disk image.
3. Start HDLBoard from Applications or Launchpad.

**The first start.** HDLBoard is not notarized by Apple, since that needs a paid developer account. So macOS blocks it the first time:

- **macOS 15 Sequoia and 26 Tahoe:** macOS says *"HDLBoard" Not Opened*. Click **Done**. Open **System Settings › Privacy & Security**, scroll down to *"HDLBoard" was blocked…*, click **Open Anyway** and confirm with your password.
- **macOS 14 and earlier:** right-click HDLBoard in Applications, choose **Open**, then **Open** again.
- **Or, in Terminal:** `xattr -dr com.apple.quarantine /Applications/HDLBoard.app`

macOS asks again after each update.

**Good to know**

- **Offline:** Once installed, it needs no network and nothing else, not even Xcode or Homebrew. It includes GHDL 6.0.0 and Icarus Verilog 13.0, and never uses a GHDL or Icarus installed with Homebrew.
- **Check the download:** Put the `.sha256` file from the release beside the DMG and run `shasum -a 256 -c HDLBoard-*.dmg.sha256` in Terminal. It should print `OK`.
- **Your files:** Settings, saved projects and the log (`logs/backend.log`) are in `~/Library/Application Support/HDLBoard`. The projects folder is *Documents › HDLBoard Projects* unless you choose another; macOS asks once before HDLBoard opens Documents.
- **GitHub sign-in:** The token is kept in your keychain. When macOS asks whether HDLBoard may use *HDLBoard Safe Storage*, choose **Always Allow**.
- **Updating:** Download the new DMG and drag HDLBoard onto Applications again, choosing **Replace**. Your settings and projects stay.
- **Removing:** Drag HDLBoard from Applications to the Trash.
- [macDmg/README.md](macDmg/README.md) has the details.

## What is HDLBoard?

HDLBoard is a free, open-source **online VHDL and Verilog simulator** for learning digital logic and FPGA design. It combines real HDL simulation with interactive virtual FPGA boards: **Terasic DE1-SoC and DE10-Lite**, **Digilent Basys 3 and Nexys A7**, a generic Default board, and configurable custom boards. Write real HDL, then flip the switches and press the buttons *while the simulation runs*, and watch the LEDs and 7-segment displays respond to your design. It runs in your browser with nothing to install, or as a desktop app for Windows, macOS and Linux. You don't need an FPGA board, a cable or a vendor toolchain.

Built for **students and teachers** in first digital-logic and FPGA courses, and for **hobbyists** who want to try HDL before buying hardware. HDLBoard covers the step between "my code compiles" and "my code does what I meant".

- **Make a mistake. See why in a second.** HDLBoard compiles your design in under a second, while Altera Quartus Prime needs more than five. Mistakes are marked right in your code, with a message that says what is wrong and a hint about how to fix it.
- **Find any signal at a glance.** Rest your mouse on a signal or port, or click it, and it lights up everywhere it appears: where it is declared and every place it is used. No more scrolling up and down to find where `sum` was declared.
- **Live interaction:** edit → Start → flip a switch → watch the LEDs change, all while the simulation is running.
- **Real boards, real pin names:** choose **DE1-SoC**, **DE10-Lite**, **Basys 3** or **Nexys A7** in Settings and the virtual board takes that board's parts and the vendor's own pin names — 16 switches and a 4-digit multiplexed display on the Basys 3, a button cross and a reset button on the Nexys A7, decimal points on the DE10-Lite — so your design is a starting point for Quartus or Vivado. Or keep **Default** (`KEY_N`, `HEX0_N`), which shows the active-low ports in their names. Changing the board renames the ports in your files where it can and lists what to change by hand, and you can design your own board, with the course's own parts and names, right in the app ([docs/BOARDS.md](docs/BOARDS.md)).
- **Real-time pacing:** an LED meant to blink once a second blinks once a second.
- **Real simulators:** [GHDL](https://github.com/ghdl/ghdl) (VHDL-2008) and [Icarus Verilog](https://github.com/steveicarus/iverilog), not a JavaScript approximation.
- **Memories you can edit:** put the bytes of a ROM, a CPU program or a table in a `.hex` file, change them in the built-in HEX editor, and load them in VHDL or Verilog.
- **Testbenches side by side:** a self-checking testbench opens next to the design it drives, and its reports appear live in the console.
- **Waveforms ready for a report:** see what every signal did after a testbench run, jump straight to the first error, and save the traces as a print-ready figure for a lab report.

## Where it fits

| | Compile-and-waveform sites (e.g. EDA Playground) | Vendor tools (Quartus, ModelSim/Questa, Vivado) | **HDLBoard** |
|---|---|---|---|
| Real HDL simulator | Yes | Yes | **Yes** (GHDL, Icarus Verilog) |
| Interact with the design while it runs | No (you read waveforms or the console) | Only on a physical board | **Yes**, on a virtual board |
| Synthesis and bitstream for real hardware | No | Yes | No |
| Setup | None | Large install, licence for some tools | **None** (browser), or a desktop app for Windows, macOS or Linux |

HDLBoard is meant for the first weeks of HDL learning. When a design behaves the way you meant it to, take it to Quartus or Vivado and the real board.

## Built for teaching

HDLBoard was created for **PB1180 Programmerbare logiske kretser**, an introductory FPGA course at the University of South-Eastern Norway (USN). The course is taught in VHDL. Verilog support was added later so that people outside the course could use HDLBoard too.

In the first weeks of an FPGA course, students usually face several obstacles at once: a multi-gigabyte vendor toolchain, a synthesis flow, USB drivers, and a limited number of boards in the lab. HDLBoard puts those aside until later. A student can open a browser at home, write a few lines of VHDL or Verilog, and see right away whether the design behaves the way they meant.

Typical uses:

- **Lab exercises** in VHDL or Verilog, shared as a `?project=` link so everyone starts from the same files.
- **Homework and self-study**, without needing a board at home.
- **Classroom demonstrations:** change a line, press Start, and flip a switch while the class watches.
- **Self-checking testbenches** that students run next to their own design.
- **Lab reports** with waveform figures that are sized and styled for print.

## Features

### An interactive virtual board
- Choose the built-in **DE1-SoC**, **DE10-Lite**, **Basys 3**, **Nexys A7** or generic **Default** board in Settings. Each provides its own selection of switches, buttons, LEDs and 7-segment displays.
- **Design your own board.** Open **Settings › Board & I/O › Manage boards** to make an editable copy of any board and shape it with the board editor: switches, pushbuttons, LEDs and 7-segment displays (any of them can be left out), their port names and polarities, and the clock frequency. The Board pane previews your changes as you type. Built-in boards stay read-only. Boards can also be added in a JSON file; see [BOARDS.md](docs/BOARDS.md).
- Inputs go to the simulation while it runs, and the design's outputs drive the board.
- **Real-time pacing:** simulated time follows the clock on your wall, so an LED meant to blink once a second blinks once a second.
- **RS232 terminal.** Test your own UART without a testbench or a USB adapter: type text or hex bytes, and see what the design sends back, at 115200 baud (8N1). Turn it on in **Settings › Board & I/O**, or open the example *Key to UART Tx* or *UART Rx to LEDs*.
- **SPI memory.** Write your own SPI master and watch it read and write a 64 KB memory that behaves like a real chip, the 23LC512. The panel names the last command it understood and says what to check when something is wrong. Turn it on in **Settings › Board & I/O**, or open the example *SPI Memory*: KEY0 reads the next byte, or writes the one on the switches with SW8 on, and the LEDs show it. The HEX editor fills the memory from a `.hex` file. Guide: [spi_memory.md](docs/spi_memory.md)

### Real simulation, readable errors
- **VHDL** runs on GHDL (VHDL-2008). **Verilog** runs on Icarus Verilog.
- The simulator's own messages, including testbench `report`/`assert` and `$display` output, appear live in the console.
- Compiles in under a second. Errors are marked where they occur in your code, with a message that explains the likely cause and suggests a fix. Many have a **Quick Fix** that changes the code for you.
- **See the values when it stopped.** After a VHDL runtime error, hover a signal in the editor to see its last recorded value, when there is one. (Not after a run that received RS232 input.)
- **Design check.** Code that simulates but will not work on an FPGA, such as `wait for 10 ns;` in a design, is marked `SIM-only` with a warning on the line. It is a help, not a synthesis tool; turn it off in **Settings › Simulation**.

### Testbenches side by side

![A VHDL testbench in the left pane and the design it drives in the right pane, with the testbench's truth-table report in the console below.](docs/images/testbench.png)

When you open a testbench, the editor splits: the testbench is on the left and the design it drives is on the right. Each pane has its own Play button.

A design without a testbench offers **Create testbench**. In one click it makes `<design>_tb` with a signal for each of the design's ports, the design already connected to them, and comments that show where to write the test. If that name is already taken, it asks for another; if the design's ports cannot be read (for example, a port width set by a macro), the testbench starts empty, with the design to connect shown as a comment.

### Memory files and the HEX editor
A CPU, a ROM or a lookup table needs data. Put it in a **memory file** (`.hex`), from HDLBoard 1.10.0.

1. Press **+** (New File) in Files, choose **Memory .hex**, and give it a name and a size (up to 65,536 bytes).
2. Click a byte and type two hex digits, or type text in the ASCII column.
3. Choose **Generate HDL**. For VHDL it makes a package with the bytes; for Verilog it copies the `$readmemh` code. A box shows what to paste, and where.
4. Press **Start**.

The file is plain text with one byte per line, as two hex digits. The first byte is address 0:

```text
01
02
04
08
```

Start the file with the first byte, not with an empty line. Intel HEX files (lines that start with `:`) can be converted, and you can export both formats. To see it work, open **Examples › ROM to LEDs**.

Full guide: [MEMORY_FILES.md](docs/MEMORY_FILES.md)

### Waveforms of testbench runs
**Waveform** beside Clear shows what every signal did, in place of the code. If the testbench on screen has not been run yet, the button runs it first and opens the waveform when it is ready.

- **Testbench and RTL, side by side in colour.** The testbench's own signals are laid out already, with the value of each at the cursor beside its name. Tick a signal in the RTL section to add your design's internal signals.
- **Readable values.** State machines show their states by name (`idle`, `start_bit`, `data_bits`), an uninitialised `U` stands out in red, and hovering a value explains it.
- **Start where it went wrong.** A failing check opens the waveform zoomed in at the first error. A click on a time in the console jumps there, and Go to declaration takes you from a signal back to its line of code.
- **Move around quickly.** Drag across the traces to zoom in, unfold a vector into its bits, step from change to change with ← and →, or type a time (`24.5`, `3 us`) into the cursor field to jump there.
- **Put it in your lab report.** Copy waveform puts the view on the clipboard as it looks on screen. **Figure for a report** turns the traces into a print-ready figure sized for one or two columns (IEEE style, 9 pt text), in black and white or colour, with or without the cursor. Pan and zoom in the figure itself, then copy it or save it as SVG or a 600 dpi PNG.
- **Use other tools too.** VHDL is recorded as GHW, Verilog as VCD; Download waveform saves the file for GTKWave or Surfer.

### A small, focused editor
- Rest the mouse on a signal or port, or click it, to highlight its declaration and every use.
- **Connect a component without the typing.** After `u1 : half_adder port map` the VHDL editor writes every port on the left side for you. You choose what each one is connected to from a list of what fits, or type it yourself, and go from port to port with Tab. `component` is completed the same way. In Verilog the same works after the name of a module, and the list also tells when an input is left empty, a name is misspelled or a width is wrong, which Verilog runs without stopping.
- Syntax highlighting for VHDL and Verilog, one file list with upload and drag-and-drop, and resizable panes.
- Download a single file, or the whole project as a ZIP.
- **Update notice:** when a newer HDLBoard release is out on GitHub, a bell with a red badge appears in the top bar; click it for the release page. **Settings › Updates › Check for updates** turns the check at start-up on or off (on in the Windows app, off in a browser, until you choose), and **About** shows whether you have the latest version.

### Projects and sharing
- A `.hdlboard.json` project file holds the project's name, board and files, with a description for each file.
- **Your board travels with the project.** A custom board's settings are saved in the project file itself, so the project can carry a board design that is not part of HDLBoard's built-in boards. Whoever opens the project, from a file, a link or a Gist, gets the board and its layout automatically, with nothing extra to install.
- Open a project from a file on your computer, a web address, a GitHub Gist or a `?project=` link. You can send that link to a class so everyone starts from the same exercise.
- **Save to GitHub:** sign in once, and each project is kept in a secret Gist on your own account. You can open, update and delete it from any computer, and HDLBoard checks before overwriting changes made somewhere else.

How to: [PROJECTS.md](docs/PROJECTS.md) · [GITHUB.md](docs/GITHUB.md)

## What HDLBoard is not

HDLBoard is a learning and simulation tool, not a replacement for an FPGA toolchain.

- It does **not** do synthesis, place-and-route, timing analysis or bitstream generation. To run on real hardware, add pin assignments and build with the appropriate vendor toolchain, such as Quartus or Vivado.
- The virtual boards model selected inputs and outputs, not every peripheral on the physical boards. Built-in profiles cover **DE1-SoC**, **DE10-Lite**, **Basys 3** and **Nexys A7**, as well as a generic Default board.
- A design that divides the real 50 MHz `CLOCK_50` down to a visible blink needs millions of simulated cycles, which is too slow to watch. For blinking and counting designs, declare the simulator-only `CLOCK_500Hz` port instead, and remove it before you build for the real board. See [Design_Description.md § 10](docs/Design_Description.md#10-known-limitations).
- In the browser, work is not saved automatically. Save the project to a folder, download a ZIP or save to GitHub before you close the page. The desktop app keeps your files between sessions, unless you turn that off in **Settings › General**.

## FAQ

### Is there a free online VHDL simulator?

Yes. [HDLBoard](https://hdlboard.onrender.com/) runs VHDL on GHDL (VHDL-2008) and Verilog on Icarus Verilog, right in your browser. It is free and open source (GPL-2.0).

### Can I learn VHDL, Verilog or FPGA design without an FPGA board?

Write your design using the board's port names (`SW`, `KEY_N`, `LEDR`, `HEX0_N` …, or `KEY` and `HEX0` … on the DE1-SoC board) and press Start. The virtual board's switches, buttons, LEDs and 7-segment displays behave like the real ones, so you can test a design by playing with it.

### What is a DE1-SoC?

The DE1-SoC is a Terasic development board with an Intel (Altera) Cyclone V FPGA. Many universities use it for teaching digital logic. HDLBoard models its switches, pushbuttons, LEDs and 7-segment displays.

### Is HDLBoard suitable for a university or college FPGA course?

Yes. That is what it was built for. Send students a `?project=` link so everyone starts from the same exercise. You can also [host your own copy](docs/HOSTING.md) for a lab, or install the Windows app on lab PCs.

### Can I load a `.hex` file into a ROM or RAM?

Yes. Verilog reads it with `$readmemh`, and for VHDL HDLBoard makes a package with the same bytes. [MEMORY_FILES.md](docs/MEMORY_FILES.md) shows both, and describes the file format.

### Will my design run on a real FPGA?

HDLBoard does not do synthesis. Because it uses the board's real pin names, though, a working design is a good starting point: add pin assignments and build in Quartus or Vivado, as appropriate for the board.

## Documentation

- [BOARDS.md](docs/BOARDS.md) — built-in boards and custom board configuration
- [SETTINGS.md](docs/SETTINGS.md) — start-up defaults for a course or host (`settings.json`)
- [BUILDING.md](docs/BUILDING.md) — build from source, run the dev server, package the Windows app
- [HOSTING.md](docs/HOSTING.md) — self-host with Docker on Linux, macOS or Windows (WSL)
- [PROJECTS.md](docs/PROJECTS.md) — create, open, edit, save and publish projects
- [MEMORY_FILES.md](docs/MEMORY_FILES.md) — `.hex` memory files: the format, the HEX editor, and how to use them in VHDL and Verilog
- [GITHUB.md](docs/GITHUB.md) — GitHub sign-in, Gist storage, syncing, and OAuth App settings for hosts
- [Design_Description.md](docs/Design_Description.md) — how the board components are built, features and known limitations
- [ghdl_implementation_plan.md](docs/ghdl_implementation_plan.md) — how the GHDL backend works
- [Verilog_implementation_plan.md](docs/Verilog_implementation_plan.md) — how the Icarus Verilog backend works
- [Impl_project_file_and_online_storage.md](docs/Impl_project_file_and_online_storage.md) — the `.hdlboard.json` project format
- [waveform_viewer_spec.md](docs/waveform_viewer_spec.md) — the waveform viewer: requirements, formats and implementation
- [winInstaller/README.md](winInstaller/README.md) — the Windows desktop build
- [macDmg/README.md](macDmg/README.md) — the macOS build
- [linuxAppImage/README.md](linuxAppImage/README.md) — the Linux AppImage build
- [linuxSnap/README.md](linuxSnap/README.md) — the Linux snap build

## Support and contributing

- **Found a bug or have an idea?** [Open an issue](https://github.com/rlangoy/HDLBoard/issues). Please include the HDL file and the console output if you can.
- **Want to contribute?** Pull requests are welcome, whether they are fixes, features or example designs for teaching. Start with [BUILDING.md](docs/BUILDING.md).
- Feedback from students and teachers who use HDLBoard in a course is especially valuable.

## Credits

HDLBoard builds on the work of many open-source projects. Thank you to all of them and their contributors.

| Component | Used for | License |
|---|---|---|
| [GHDL](https://github.com/ghdl/ghdl) | Analyses, elaborates and simulates VHDL | GPL-2.0 |
| [Icarus Verilog](https://github.com/steveicarus/iverilog) | Compiles and simulates Verilog. The Windows build uses the [MSYS2](https://www.msys2.org/) packages, with GNU Readline, zlib, bzip2, termcap, winpthreads and the GCC runtime. The Linux build is compiled from the upstream source | GPL-2.0-or-later (Readline GPL-3.0-or-later; GCC runtime with the Runtime Library Exception) |
| [React](https://react.dev/) | The user interface | MIT |
| [ws](https://github.com/websockets/ws) | The WebSocket link between browser and simulator | MIT |
| [Electron](https://www.electronjs.org/) (with Chromium and Node.js) | The Windows, macOS and Linux desktop apps | MIT (Chromium: BSD-style) |
| [AppImage type2-runtime](https://github.com/AppImage/type2-runtime) | Starts the Linux AppImage | MIT |
| [electron-builder](https://www.electron.build/) and [NSIS](https://nsis.sourceforge.io/) | The Windows installer | MIT; zlib/libpng-style |
| [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [esbuild](https://esbuild.github.io/), [Vitest](https://vitest.dev/), [ESLint](https://eslint.org/) | Building and testing | MIT, Apache-2.0 |

The license texts of the bundled simulators are installed with the Windows app and shown by its installer. In the Linux AppImage they are under `resources/` (`resources/licenses/README.txt` lists them); run `./HDLBoard-*.AppImage --appimage-extract` to read them. In the snap they are in `/snap/hdlboard/current/resources/`.

DE1-SoC and DE10-Lite are products of [Terasic Technologies](https://www.terasic.com.tw/). Basys 3 and Nexys A7 are products of [Digilent](https://digilent.com/). HDLBoard is an independent teaching tool and is not affiliated with or endorsed by Terasic or Digilent.

## License

HDLBoard is licensed under the [GNU General Public License v2.0](LICENSE).
