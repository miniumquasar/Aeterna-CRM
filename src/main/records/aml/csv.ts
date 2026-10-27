/**
 * CSV files the practice opens in Excel. A value that starts with = + - @
 * (or a tab or carriage return) is kept as text with a leading apostrophe,
 * so a client's name or a note can never run as a formula when the file is
 * opened. Plain numbers, negative ones included, stay numbers. Ported from
 * the earlier build's shared csv.ts.
 */

/** The longest value an Excel cell holds. */
export const CSV_CELL_LIMIT = 32_000

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let s = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value)
  if (s.length > CSV_CELL_LIMIT) s = `${s.slice(0, CSV_CELL_LIMIT - 1)}…`
  if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d+(\.\d+)?$/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvLine = (cells: readonly unknown[]): string => cells.map(csvCell).join(',')

/** A byte-order mark, so Excel reads £ and accented names correctly. */
export const CSV_BOM = '﻿'
