// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/**
 * The VHDL-2008 packages of library `ieee` that GHDL has and Quartus Prime Lite 25.1 has
 * not, in VHDL-1993 and VHDL-2008 mode alike: Error 10481 where code names one
 * (docs/impl_sim_only_warnings.md § 3.6). The one list: the type and the matcher are
 * made from it. Pure.
 */
export const QUARTUS_LACKS = ['numeric_std_unsigned', 'numeric_bit_unsigned', 'fixed_pkg', 'float_pkg', 'fixed_float_types'] as const;
