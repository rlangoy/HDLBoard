// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Rune Langøy

/** A pin name as a project may hold it: a plain identifier, at most 32 characters (board names' rule). */
const PIN_NAME = /^[A-Za-z](?:_?[A-Za-z0-9])*$/;
const MAX_PIN_NAME = 32;

export const isPinName = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_PIN_NAME && PIN_NAME.test(value);
