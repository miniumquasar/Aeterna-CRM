/** SQL fragments every migration uses, so tables agree on how times and dates look, and the lists' word search in SQL. */

/** The current instant as stored: ISO 8601 UTC with milliseconds, '2026-10-20T15:36:18.992Z'. */
export const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"

/**
 * A CHECK that `column` is null or a real calendar date, 'YYYY-MM-DD'.
 *
 * The comparison is `IS`, not `=`: SQLite's date() is NULL for a value of the
 * right shape whose month or day is out of range ('2024-13-01', '2026-00-10',
 * '2026-01-32'), so `=` would be NULL there, and a CHECK passes a NULL
 * result. `IS` is never NULL, so the condition is always 1 or 0 (GAP-SC-17).
 * Tables made before this fix keep the CHECK text they were made with.
 */
export function dateCheck(column: string): string {
  return `CHECK (${column} IS NULL OR (${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${column}) IS ${column}))`
}

/** A CHECK that `column` is 0 or 1. */
export function boolCheck(column: string): string {
  return `CHECK (${column} IN (0, 1))`
}

/** A CHECK that `column` is null or a value sealed by field-crypto ('v1:…'). */
export function encryptedCheck(column: string): string {
  return `CHECK (${column} IS NULL OR ${column} GLOB 'v[0-9]*:*')`
}

/** `created_at` and `updated_at` columns. */
export const TIMESTAMPS = `created_at TEXT NOT NULL DEFAULT ${NOW},
  updated_at TEXT NOT NULL DEFAULT ${NOW}`

/** The current instant in the stored form, from JavaScript. */
export function nowIso(now: Date = new Date()): string {
  return now.toISOString()
}

// ── The lists' word search, in SQL ──────────────────────────────────────────

/**
 * The SQL function every app connection has (`registerSqlFunctions()` in
 * connection.ts): `aeterna_words(a, b, …)` is `searchWords()` of its
 * arguments joined with spaces, a NULL counting as empty text. It is
 * deterministic and direct-only, so it can't be used in a view, trigger,
 * index, CHECK, DEFAULT or generated column: a backup's copy, the read-only
 * probe at start-up and any outside tool open the file without it.
 */
export const WORDS_FUNCTION = 'aeterna_words'

/**
 * The lists' search form of a text: lower case, every run of characters that
 * are not letters or digits made one space, trimmed. 'Smith & Sons (No. 2)'
 * becomes 'smith sons no 2'. The same rule as `words()` in
 * `src/main/records/work/common.ts` (tests/main/connection.test.ts holds the
 * two equal); applying it twice changes nothing.
 */
export const searchWords = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** A WHERE condition and the values for its `?` placeholders, in order. */
export interface SqlCondition {
  sql: string
  params: string[]
}

/**
 * The lists' search as a WHERE condition: true when every word of `query` is
 * inside `aeterna_words(…)` of `exprs`, as `matches()` does in JavaScript.
 * `exprs` is one SQL expression or several (each may be NULL, read as empty);
 * the query is put in search form first, so typed or normalised text gives
 * the same result. No words give `'1'` (every row), and each word is a
 * placeholder, never part of the SQL text.
 *
 *   wordsMatchSql(['c.name', 'c.code'], 'smi 2')
 *   // { sql: '(instr(aeterna_words(c.name, c.code), ?) > 0 AND instr(aeterna_words(c.name, c.code), ?) > 0)', params: ['smi', '2'] }
 */
export function wordsMatchSql(exprs: string | readonly string[], query: string): SqlCondition {
  const list = typeof exprs === 'string' ? [exprs] : exprs
  if (list.length === 0) throw new Error('wordsMatchSql needs at least one SQL expression to search.')
  const params = searchWords(query).split(' ').filter(Boolean)
  if (params.length === 0) return { sql: '1', params }
  const hay = `${WORDS_FUNCTION}(${list.join(', ')})`
  return { sql: `(${params.map(() => `instr(${hay}, ?) > 0`).join(' AND ')})`, params }
}
