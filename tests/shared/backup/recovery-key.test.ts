import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  BACKUP_TIME_CHOICES,
  RECOVERY_ALPHABET,
  RECOVERY_GROUPS,
  RECOVERY_GROUP_LENGTH,
  checkRecoveryGroup,
  normaliseRecoveryText,
  parseBackupTime,
  parseRecoveryKey,
  recoveryGroups
} from '@shared/contracts/backup'

const KEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f000112233445566778899aabbccddeeff'

describe('the recovery key on the sheet', () => {
  it('prints 13 groups of 5 characters from the sheet’s alphabet, and reads them back', () => {
    for (let i = 0; i < 200; i++) {
      const hex = randomBytes(32).toString('hex')
      const groups = recoveryGroups(hex)
      expect(groups).toHaveLength(RECOVERY_GROUPS)
      for (const g of groups) {
        expect(g).toHaveLength(RECOVERY_GROUP_LENGTH)
        for (const ch of g) expect(RECOVERY_ALPHABET).toContain(ch)
      }
      expect(parseRecoveryKey(groups.join(' '))).toEqual({ ok: true, hexKey: hex })
    }
  })

  it('reads the key in any spacing and case, with O as nought and I or L as one', () => {
    const groups = recoveryGroups(KEY)
    const typed = groups.join('-').toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l')
    expect(parseRecoveryKey(typed)).toEqual({ ok: true, hexKey: KEY })
    expect(parseRecoveryKey(`  ${groups.join('  ')}\n`)).toEqual({ ok: true, hexKey: KEY })
    expect(normaliseRecoveryText('ab-c d.e')).toBe('ABCDE')
  })

  it('catches every single-character slip and names its group', () => {
    const groups = recoveryGroups(KEY)
    const text = groups.join('')
    for (let pos = 0; pos < text.length; pos++) {
      for (const ch of RECOVERY_ALPHABET) {
        if (ch === text[pos]) continue
        const typed = text.slice(0, pos) + ch + text.slice(pos + 1)
        const r = parseRecoveryKey(typed)
        expect(r.ok, `${typed} was accepted`).toBe(false)
        if (!r.ok) {
          expect(r.reason).toBe('group')
          expect(r.group).toBe(Math.floor(pos / RECOVERY_GROUP_LENGTH) + 1)
          expect(r.message).toContain(`group ${r.group}`)
        }
      }
    }
  })

  it('catches two groups typed in each other’s places', () => {
    const groups = recoveryGroups(KEY)
    const swapped = [...groups]
    ;[swapped[2], swapped[3]] = [swapped[3], swapped[2]]
    const r = parseRecoveryKey(swapped.join(' '))
    expect(r).toMatchObject({ ok: false, reason: 'group', group: 3 })
  })

  it('names where a character went missing, and says how much has been typed', () => {
    const groups = recoveryGroups(KEY)
    const missing = [...groups]
    missing[4] = missing[4].slice(1)
    const r = parseRecoveryKey(missing.join(''))
    expect(r).toMatchObject({ ok: false, reason: 'group', group: 5 })
    expect(parseRecoveryKey(groups.slice(0, 3).join(' '))).toMatchObject({ ok: false, reason: 'length', group: 4, message: expect.stringContaining('3 groups typed so far') })
    expect(parseRecoveryKey(`${groups.join('')}A`)).toMatchObject({ ok: false, reason: 'length' })
    expect(parseRecoveryKey('')).toMatchObject({ ok: false, reason: 'empty' })
  })

  it('refuses a character the sheet never uses, naming its group', () => {
    const groups = recoveryGroups(KEY)
    const typed = [...groups]
    typed[6] = `U${typed[6].slice(1)}`
    expect(parseRecoveryKey(typed.join(' '))).toMatchObject({ ok: false, reason: 'not_on_sheet', group: 7, message: expect.stringContaining('“U”') })
  })

  it('checks each group as it is typed', () => {
    const [first, second] = recoveryGroups(KEY)
    expect(checkRecoveryGroup(1, '')).toBe('empty')
    expect(checkRecoveryGroup(1, first.slice(0, 3))).toBe('incomplete')
    expect(checkRecoveryGroup(1, first)).toBe('ok')
    expect(checkRecoveryGroup(1, first.toLowerCase())).toBe('ok')
    expect(checkRecoveryGroup(2, first)).toBe('slip')
    expect(checkRecoveryGroup(2, second)).toBe('ok')
    expect(checkRecoveryGroup(1, `${first.slice(0, 4)}U`)).toBe('not_on_sheet')
    expect(checkRecoveryGroup(1, `${first}A`)).toBe('slip')
  })

  it('refuses a key that isn’t 64 hexadecimal characters', () => {
    expect(() => recoveryGroups('abc')).toThrow()
  })
})

describe('backup times', () => {
  it('offers every half hour and reads HH:MM', () => {
    expect(BACKUP_TIME_CHOICES).toHaveLength(48)
    expect(BACKUP_TIME_CHOICES[0]).toBe('00:00')
    expect(BACKUP_TIME_CHOICES[25]).toBe('12:30')
    expect(parseBackupTime('12:30')).toEqual({ hour: 12, minute: 30 })
    expect(parseBackupTime('24:00')).toBeNull()
    expect(parseBackupTime('9:30')).toBeNull()
    expect(parseBackupTime(930)).toBeNull()
  })
})
