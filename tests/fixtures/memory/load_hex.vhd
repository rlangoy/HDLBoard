    -- Paste between "architecture ... is" and "begin".
    use std.textio.all;
    type pattern_mem_t is array (0 to 15) of std_logic_vector(7 downto 0);

    -- Reads one byte per line from a memory file (simulation only).
    impure function load_hex(file_name : string) return pattern_mem_t is
        file     hex_file : text open read_mode is file_name;
        variable row      : line;
        variable value    : std_logic_vector(7 downto 0);
        variable is_hex   : boolean;
        variable memory   : pattern_mem_t := (others => x"00");
        variable address  : natural := 0;
    begin
        while not endfile(hex_file) and address < memory'length loop
            readline(hex_file, row);
            hread(row, value, is_hex);
            assert is_hex report file_name & ": no hex byte for address " & integer'image(address) severity failure;
            memory(address) := value;
            address := address + 1;
        end loop;
        assert endfile(hex_file) report file_name & " has more bytes than the memory" severity warning;
        return memory;
    end function;

    signal pattern_mem : pattern_mem_t := load_hex("pattern.hex");
