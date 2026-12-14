/**
 * The licence domain's small rules, for both processes: the shape of a key
 * as it is typed (its alphabet, lengths and the sentence for a key box that
 * can't hold a whole key yet), a key found in a pasted email, the words both
 * sides use (day counts and whose licence this is), and file names that
 * carry the licence holder's name. Pure, with no channels: the policy's
 * numbers, the request and response shapes and the channels stay in the
 * contract (src/shared/contracts/licence.ts), which re-exports everything
 * here. The signature is checked in the main process (src/main/licence/).
 */
import type { LicenceStatus } from '../contracts/licence'
import type { CivilDate } from './dates'

// ── Key text, shared by the key box (as you type) and the main process ─────

/** Crockford base32: no I, L, O or U. */
export const KEY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** The shortest and longest a whole key can be, in key characters (a firm's name of 2 to 100 bytes). */
export const KEY_MIN_CHARS = 136
export const KEY_MAX_CHARS = 293
/** Keys in the first format, which named no firm, were exactly this long. */
export const OLDER_KEY_CHARS = 128

/** Upper-cases, drops spaces, dashes, dots and line breaks, and reads O as 0 and I or L as 1. */
export function normaliseKeyText(input: string): string {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[\s\-_.,·–—]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

/** A key shown in groups of 8: 'ABCD1234-EFGH5678-…'. */
export function groupKey(normalised: string): string {
  return normalised.match(/.{1,8}/g)?.join('-') ?? ''
}

export type KeyShape =
  | { kind: 'empty' }
  | { kind: 'foreign_characters'; characters: string[] }
  | { kind: 'too_short'; length: number }
  | { kind: 'too_long'; length: number }
  | { kind: 'older_format' }
  | { kind: 'complete'; length: number }

/** What a key box holds so far, judged on its characters and length alone (the signature is checked in the main process). */
export function keyShape(input: string): KeyShape {
  const text = normaliseKeyText(input)
  if (text === '') return { kind: 'empty' }
  const foreign = [...new Set([...text].filter((ch) => !KEY_ALPHABET.includes(ch)))]
  if (foreign.length) return { kind: 'foreign_characters', characters: foreign.slice(0, 5) }
  if (text.length === OLDER_KEY_CHARS) return { kind: 'older_format' }
  if (text.length < KEY_MIN_CHARS) return { kind: 'too_short', length: text.length }
  if (text.length > KEY_MAX_CHARS) return { kind: 'too_long', length: text.length }
  return { kind: 'complete', length: text.length }
}

/** A sentence for a key box that can't hold a whole key yet, or null when it might. */
export function keyShapeProblem(shape: KeyShape): string | null {
  switch (shape.kind) {
    case 'foreign_characters': {
      const shown = shape.characters.map((c) => `“${c}”`).join(', ')
      const verb = shape.characters.length === 1 ? 'isn’t' : 'aren’t'
      return `A licence key has only letters and numbers, and ${shown} ${verb} part of one. Paste the key again from Bitopi’s email.`
    }
    case 'too_short':
      return `That’s ${shape.length} characters, and a whole key has about 170. Paste the whole key from Bitopi’s email; spaces and dashes don’t matter.`
    case 'too_long':
      return 'That’s longer than any licence key. Paste just the key from Bitopi’s email, without the rest of the message.'
    case 'older_format':
      return 'This looks like a key in the first format, which didn’t name the firm. Ask Bitopi for a replacement key; it costs nothing.'
    default:
      return null
  }
}

const KEY_RUN_TOKEN = /^[0-9A-Z]+(?:-[0-9A-Z]+)*-?$/

/**
 * A licence key inside pasted text (a whole email, say), grouped in 8s, or
 * null. The text itself is used when it is nothing but a key; otherwise the
 * longest run of upper-case key groups, as Bitopi's emails print them.
 */
export function findKeyInText(text: string): string | null {
  const whole = normaliseKeyText(text)
  const fits = (s: string): boolean => s.length >= OLDER_KEY_CHARS && s.length <= KEY_MAX_CHARS && [...s].every((ch) => KEY_ALPHABET.includes(ch))
  if (fits(whole)) return groupKey(whole)
  let best = ''
  let run: string[] = []
  const close = (): void => {
    const joined = normaliseKeyText(run.join(''))
    if (joined.length > best.length && fits(joined)) best = joined
    run = []
  }
  for (const token of String(text ?? '').split(/\s+/)) {
    if (token && KEY_RUN_TOKEN.test(token)) run.push(token)
    else close()
  }
  close()
  return best ? groupKey(best) : null
}

// ── Words both sides use ────────────────────────────────────────────────────

/** '1 day', '12 days'. */
export function dayCount(n: number): string {
  return n === 1 ? '1 day' : `${n.toLocaleString('en-GB')} days`
}

/** Whose licence this is, in a few words: 'Licensed to Firm Ltd', 'Free trial', 'Trial ended'. */
export function licenceLabel(s: Pick<LicenceStatus, 'state' | 'licensedTo'>): string {
  if (s.state === 'trial') return 'Free trial'
  if (s.state === 'trial_expired') return 'Trial ended'
  return s.licensedTo ? `Licensed to ${s.licensedTo}` : 'Licence ended'
}

// ── File names that carry the licence holder's name ────────────────────────

const UNSAFE_IN_FILE_NAMES = '\\/:*?"<>|'
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function cleanPart(text: string, max: number): string {
  const safe = Array.from(String(text ?? '').normalize('NFC'), (ch) => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 || UNSAFE_IN_FILE_NAMES.includes(ch) ? ' ' : ch
  }).join('')
  const cleaned = safe.replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\s.]+$/, '')
  return RESERVED_WINDOWS_NAMES.test(cleaned) ? `${cleaned} file` : cleaned
}

/**
 * The name for a saved report or export, carrying the licence holder's
 * name (the policy's answer to one firm's key used by another), safe on
 * Windows and macOS:
 *
 *   licensedFileName('Practice report', 'Alder & Birch LLP', '2026-10-20', 'pdf')
 *     → 'Practice report - Alder & Birch LLP - 2026-10-20.pdf'
 *
 * `holder` is the licence holder (or, on the trial, the firm's own name);
 * null leaves it out. The date is YYYY-MM-DD so saved files sort in order.
 */
export function licensedFileName(title: string, holder: string | null, date: CivilDate, extension: string): string {
  const ext = String(extension ?? '')
    .replace(/^\.+/, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 10)
  const parts = [cleanPart(title, 80) || 'AETERNA CRM', holder ? cleanPart(holder, 80) : '', cleanPart(date, 10)].filter(Boolean)
  const base = parts.join(' - ')
  return ext ? `${base}.${ext}` : base
}
