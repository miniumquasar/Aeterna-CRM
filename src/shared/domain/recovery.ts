/**
 * The backup domain's small rules, for both processes: the daily backup's
 * time ('HH:MM' and the half-hour choices), and the recovery sheet's codec,
 * which writes the database key in 13 groups of 5 characters, each ending in
 * a check character, and reads it back as typed, naming the group to look at
 * again. Shared so the screens check as you type and the main process checks
 * again. Pure, with no channels: the request and response shapes and the
 * channels stay in the contract (src/shared/contracts/backup.ts), which
 * re-exports everything here.
 */
// ── Times ───────────────────────────────────────────────────────────────────

/** 'HH:MM' on the 24-hour clock, or null. */
export function parseBackupTime(time: unknown): { hour: number; minute: number } | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof time === 'string' ? time : '')
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null
}

/** The times offered for the daily backup: every half hour. */
export const BACKUP_TIME_CHOICES: readonly string[] = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

// ── The recovery key on the sheet ───────────────────────────────────────────
//
// The 32-byte key and a 4-bit check of the whole key make 260 bits: 52
// characters of Crockford's base 32 (no I, L, O or U, so nothing looks like
// anything else). They are printed in 13 numbered groups of 4, each followed
// by its check character (Luhn mod 32 over the group's number and its four
// characters), so every single-character slip is caught and its group named,
// and a group typed in the wrong place fails too.

export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const RECOVERY_GROUPS = 13
/** Characters in a group, its check character included. */
export const RECOVERY_GROUP_LENGTH = 5
export const RECOVERY_KEY_LENGTH = RECOVERY_GROUPS * RECOVERY_GROUP_LENGTH

const DATA_PER_GROUP = RECOVERY_GROUP_LENGTH - 1
const KEY_BYTES = 32

/** A typed character as the sheet's alphabet reads it: case ignored, O as 0, I and L as 1; null when it isn't one. */
export function recoverySymbol(ch: string): number | null {
  const c = ch.toUpperCase()
  const mapped = c === 'O' ? '0' : c === 'I' || c === 'L' ? '1' : c
  const i = RECOVERY_ALPHABET.indexOf(mapped)
  return mapped.length === 1 && i >= 0 ? i : null
}

/** What was typed, with spaces, dashes and dots taken out and the look-alikes read as the sheet means them. */
export function normaliseRecoveryText(text: string): string {
  let out = ''
  for (const ch of String(text ?? '')) {
    if (/[\s\-.·_]/.test(ch)) continue
    const v = recoverySymbol(ch)
    out += v === null ? ch.toUpperCase() : RECOVERY_ALPHABET[v]
  }
  return out
}

function luhnCheck(values: readonly number[]): number {
  const n = RECOVERY_ALPHABET.length
  let factor = 2
  let sum = 0
  for (let i = values.length - 1; i >= 0; i--) {
    let addend = factor * values[i]
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / n) + (addend % n)
    sum += addend
  }
  return (n - (sum % n)) % n
}

/** The check character's value for a group's four characters (`group` counts from 1). */
export function groupCheckSymbol(group: number, data: readonly number[]): number {
  return luhnCheck([group, ...data])
}

/** A 4-bit check over the whole key (FNV-1a), carried in the bits the 52 characters have spare. */
function wholeKeyCheck(bytes: readonly number[]): number {
  let h = 0x811c9dc5
  for (const b of bytes) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return (h ^ (h >>> 4) ^ (h >>> 8) ^ (h >>> 16) ^ (h >>> 24)) & 0xf
}

function hexBytes(hex: string): number[] | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null
  const out: number[] = []
  for (let i = 0; i < 64; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16))
  return out
}

/** The key's 13 groups as printed on the sheet ('7KQFM'), for a 64-hex key. */
export function recoveryGroups(hexKey: string): string[] {
  const bytes = hexBytes(hexKey)
  if (!bytes) throw new Error('A database key is 64 hexadecimal characters.')
  const bits: number[] = []
  for (const b of bytes) for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1)
  const check = wholeKeyCheck(bytes)
  for (let i = 3; i >= 0; i--) bits.push((check >> i) & 1)
  const symbols: number[] = []
  for (let i = 0; i < bits.length; i += 5) symbols.push((bits[i] << 4) | (bits[i + 1] << 3) | (bits[i + 2] << 2) | (bits[i + 3] << 1) | bits[i + 4])
  const groups: string[] = []
  for (let g = 0; g < RECOVERY_GROUPS; g++) {
    const data = symbols.slice(g * DATA_PER_GROUP, (g + 1) * DATA_PER_GROUP)
    groups.push([...data, groupCheckSymbol(g + 1, data)].map((v) => RECOVERY_ALPHABET[v]).join(''))
  }
  return groups
}

/** empty, partly typed, right, a slip (it fails its check), or a character the sheet never uses. */
export type GroupState = 'empty' | 'incomplete' | 'ok' | 'slip' | 'not_on_sheet'

/** One group as typed so far (`group` counts from 1). */
export function checkRecoveryGroup(group: number, typed: string): GroupState {
  const text = normaliseRecoveryText(typed)
  if (!text) return 'empty'
  const values = Array.from(text, recoverySymbol)
  if (values.some((v) => v === null)) return 'not_on_sheet'
  if (text.length < RECOVERY_GROUP_LENGTH) return 'incomplete'
  if (text.length > RECOVERY_GROUP_LENGTH) return 'slip'
  const v = values as number[]
  return groupCheckSymbol(group, v.slice(0, DATA_PER_GROUP)) === v[DATA_PER_GROUP] ? 'ok' : 'slip'
}

export type RecoveryKeyCheck =
  | { ok: true; hexKey: string }
  | {
      ok: false
      /** Nothing typed, a character the sheet never uses, the wrong length, a group that fails its check, or the whole key failing. */
      reason: 'empty' | 'not_on_sheet' | 'length' | 'group' | 'whole'
      /** The group to look at, counting from 1. */
      group: number | null
      message: string
    }

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth']

/** The key typed from the sheet, in any spacing: the 64-hex key, or which group to look at again. */
export function parseRecoveryKey(typed: string): RecoveryKeyCheck {
  const text = normaliseRecoveryText(typed)
  if (!text) return { ok: false, reason: 'empty', group: null, message: 'Type the key from the recovery sheet: 13 groups of 5 characters.' }
  const bad = Array.from(text).findIndex((ch) => recoverySymbol(ch) === null)
  if (bad >= 0) {
    const group = Math.min(RECOVERY_GROUPS, Math.floor(bad / RECOVERY_GROUP_LENGTH) + 1)
    return { ok: false, reason: 'not_on_sheet', group, message: `“${text[bad]}” isn’t used on the recovery sheet. Check group ${group} against the sheet.` }
  }
  // Every complete group is checked first, so a missing or extra character is named where it happened.
  const complete = Math.min(RECOVERY_GROUPS, Math.floor(text.length / RECOVERY_GROUP_LENGTH))
  for (let g = 1; g <= complete; g++) {
    if (checkRecoveryGroup(g, text.slice((g - 1) * RECOVERY_GROUP_LENGTH, g * RECOVERY_GROUP_LENGTH)) !== 'ok') {
      return {
        ok: false,
        reason: 'group',
        group: g,
        message: `There’s a typing slip in group ${g} (the ${ORDINAL[g - 1]} group). Check its five characters against the sheet.`
      }
    }
  }
  if (text.length !== RECOVERY_KEY_LENGTH) {
    const groups = Math.floor(text.length / RECOVERY_GROUP_LENGTH)
    const extra = text.length % RECOVERY_GROUP_LENGTH
    const typedWords = `${groups} group${groups === 1 ? '' : 's'}${extra ? ` and ${extra} character${extra === 1 ? '' : 's'}` : ''}`
    return {
      ok: false,
      reason: 'length',
      group: text.length < RECOVERY_KEY_LENGTH ? Math.min(RECOVERY_GROUPS, groups + 1) : RECOVERY_GROUPS,
      message:
        text.length < RECOVERY_KEY_LENGTH
          ? `The key is 13 groups of 5 characters; ${typedWords} typed so far.`
          : 'The key is 13 groups of 5 characters, and more than that has been typed. Check nothing was typed twice.'
    }
  }
  const symbols: number[] = []
  for (let g = 0; g < RECOVERY_GROUPS; g++) {
    for (let i = 0; i < DATA_PER_GROUP; i++) symbols.push(recoverySymbol(text[g * RECOVERY_GROUP_LENGTH + i]) as number)
  }
  const bits: number[] = []
  for (const s of symbols) for (let i = 4; i >= 0; i--) bits.push((s >> i) & 1)
  const bytes: number[] = []
  for (let i = 0; i < KEY_BYTES * 8; i += 8) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]
    bytes.push(b)
  }
  const check = (bits[256] << 3) | (bits[257] << 2) | (bits[258] << 1) | bits[259]
  if (check !== wholeKeyCheck(bytes)) {
    return {
      ok: false,
      reason: 'whole',
      group: null,
      message: 'Each group looks right, but the key as a whole doesn’t. Check the groups are typed in the order they are numbered on the sheet.'
    }
  }
  return { ok: true, hexKey: bytes.map((b) => b.toString(16).padStart(2, '0')).join('') }
}

/** A fingerprint as the sheet prints it ('4415-DECD'). */
export function isFingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(value)
}
