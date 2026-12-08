// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * GHDL's complete stderr for illegal names, measured with `ghdl -a --std=08 t.vhdl`
 * (the user's file is `pwm-1khz`) on GHDL 6.0.0 (6.0.0.r0.ge589c698c.dirty) [Dunoon edition].
 */

export interface IllegalNameCapture {
  readonly id: string;
  readonly content: string;
  readonly output: string;
}

export const ILLEGAL_NAME_CAPTURES: readonly IllegalNameCapture[] = [
  {
    id: "pwm-1khz",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity pwm_1khz is\n    port (\n        CLOCK_50 : in  std_logic;\n        PWM      : out std_logic_vector(2 downto 0)\n    );\nend entity;\n\narchitecture rtl of pwm_1khz is\n    constant HALV_PERIODE : positive := 50_000_000 / (2 * 1_000);\n    signal teller : natural range 0 to HALV_PERIODE - 1 := 0;\n    signal 1KHz  : std_logic := '0';\nbegin\n    process (CLOCK_50)\n    begin\n        if rising_edge(CLOCK_50) then\n            if teller = HALV_PERIODE - 1 then\n                teller <= 0;\n                1KHz  <= not _1KHz;\n            else\n                teller <= teller + 1;\n            end if;\n        end if;\n    end process;\n\n    PWM(0)          <= 1KHz;\n    PWM(2 downto 1) <= \"00\";\nend architecture;\n",
    output: "t.vhdl:14:12:error: an identifier is expected instead of '<integer>'\n    signal 1KHz  : std_logic := '0';\n           ^\nt.vhdl:14:12:error: ':' is expected instead of '<integer>'\n    signal 1KHz  : std_logic := '0';\n           ^\nt.vhdl:14:12:error: type mark expected in a subtype indication\n    signal 1KHz  : std_logic := '0';\n           ^\nt.vhdl:14:11:error: missing \";\" at end of object declaration\n    signal 1KHz  : std_logic := '0';\n          ^\nt.vhdl:21:17:error: 'end' is expected instead of '<integer>'\n                1KHz  <= not _1KHz;\n                ^\nt.vhdl:21:17:error: 'if' is expected instead of '<integer>'\n                1KHz  <= not _1KHz;\n                ^\nt.vhdl:20:29:error: missing \";\" at end of statement\n                teller <= 0;\n                            ^\nt.vhdl:21:30:error: an identifier can't start with '_'\n                1KHz  <= not _1KHz;\n                             ^\nt.vhdl:25:13:error: \"end\" must be followed by 'process'\n        end if;\n            ^\nt.vhdl:26:8:error: missing \";\" at end of architecture\n    end process;\n       ^\nt.vhdl:28:5:error: missing entity, architecture, package or configuration\n    PWM(0)          <= 1KHz;\n    ^\nt.vhdl:29:5:error: missing entity, architecture, package or configuration\n    PWM(2 downto 1) <= \"00\";\n    ^\nt.vhdl:30:1:error: missing entity, architecture, package or configuration\nend architecture;\n^\n",
  },
  {
    id: "starts-with-digit",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal 1KHz : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:12:error: an identifier is expected instead of '<integer>'\n    signal 1KHz : std_logic;\n           ^\nt.vhdl:9:12:error: ':' is expected instead of '<integer>'\n    signal 1KHz : std_logic;\n           ^\nt.vhdl:9:12:error: type mark expected in a subtype indication\n    signal 1KHz : std_logic;\n           ^\nt.vhdl:9:11:error: missing \";\" at end of object declaration\n    signal 1KHz : std_logic;\n          ^\n",
  },
  {
    id: "starts-with-underscore",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal _x : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:12:error: an identifier can't start with '_'\n    signal _x : std_logic;\n           ^\n",
  },
  {
    id: "ends-with-underscore",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal x_ : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:13:error: an identifier cannot finish with '_'\n    signal x_ : std_logic;\n            ^\n",
  },
  {
    id: "double-underscore",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal a__b : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:14:error: two underscores can't be consecutive\n    signal a__b : std_logic;\n             ^\n",
  },
  {
    id: "not-ascii",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal tellerø : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:19:error: character '�' can only be used in strings or comments\n    signal tellerø : std_logic;\n                  ^\n",
  },
  {
    id: "used-starts-with-digit",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal y : std_logic;\nbegin\n    q <= 2y;\nend architecture;\n",
    output: "t.vhdl:11:11:error: space is required between number and unit name\n    q <= 2y;\n          ^\n",
  },
  {
    id: "second-in-list",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal x, 9b : std_logic;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:15:error: an identifier is expected instead of '<integer>'\n    signal x, 9b : std_logic;\n              ^\nt.vhdl:9:15:error: ':' is expected instead of '<integer>'\n    signal x, 9b : std_logic;\n              ^\nt.vhdl:9:15:error: type mark expected in a subtype indication\n    signal x, 9b : std_logic;\n              ^\nt.vhdl:9:14:error: missing \";\" at end of object declaration\n    signal x, 9b : std_logic;\n             ^\n",
  },
  {
    id: "time-without-space",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    constant d : time := 10ns;\nbegin\n    q <= '0';\nend architecture;\n",
    output: "t.vhdl:9:28:error: space is required between number and unit name\n    constant d : time := 10ns;\n                           ^\n",
  },
  {
    id: "missing-semicolon-before-name",
    content: "library ieee;\nuse ieee.std_logic_1164.all;\n\nentity t is\n    port (q : out std_logic);\nend entity;\n\narchitecture rtl of t is\n    signal r : std_logic;\nbegin\n    process begin\n        q <= r\n        _x <= r;\n        wait;\n    end process;\nend architecture;\n",
    output: "t.vhdl:13:9:error: an identifier can't start with '_'\n        _x <= r;\n        ^\nt.vhdl:12:15:error: missing \";\" at end of statement\n        q <= r\n              ^\n",
  },
  {
    id: "custom-unit-without-space",
    content: "package p is\n    type distance is range 0 to 1000000\n        units\n            mm;\n            cm = 10 mm;\n    end units;\n    constant width : distance := 2cm;\nend package;\n",
    output: "t.vhdl:7:35:error: space is required between number and unit name\n    constant width : distance := 2cm;\n                                  ^\n",
  },
];
