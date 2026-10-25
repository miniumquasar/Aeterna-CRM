import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { formatRecoveryKey, keyFingerprint, parseRecoveryKey, recoverySheetHtml } from '../../src/main/security/recovery-sheet'

describe('recovery sheet', () => {
  it('round-trips any key through the printed groups', () => {
    for (let i = 0; i < 200; i++) {
      const hex = randomBytes(32).toString('hex')
      const groups = formatRecoveryKey(hex)
      expect(groups).toHaveLength(13)
      expect(groups.every((g) => /^[0-9A-HJKMNP-TV-Z]{5}$/.test(g))).toBe(true)
      expect(parseRecoveryKey(groups.join(' '))).toEqual({ ok: true, hexKey: hex, fingerprint: keyFingerprint(hex) })
    }
  })

  it('forgives spacing, case and O/I/L, and names the group with a typing mistake', () => {
    const hex = randomBytes(32).toString('hex')
    const groups = formatRecoveryKey(hex)
    const typed = groups.join('-').toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l')
    expect(parseRecoveryKey(typed)).toMatchObject({ ok: true, hexKey: hex })
    let caught = 0
    for (let g = 0; g < 13; g++) {
      const wrong = [...groups]
      const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
      wrong[g] = wrong[g][0] + A[(A.indexOf(wrong[g][1]) + 1) % 32] + wrong[g].slice(2)
      const r = parseRecoveryKey(wrong.join(' '))
      if (!r.ok && r.error.includes(`Group ${g + 1}`)) caught++
    }
    expect(caught).toBe(13)
    expect(parseRecoveryKey(groups.slice(0, 12).join(' '))).toMatchObject({ ok: false })
    expect(parseRecoveryKey(groups.join(' ') + 'U')).toMatchObject({ ok: false })
  })

  it('makes a script-free page with the key groups and fingerprint', () => {
    const hex = randomBytes(32).toString('hex')
    const html = recoverySheetHtml({ hexKey: hex, firm: 'Test & Co <Ltd>', productName: 'AETERNA CRM', createdFor: 'Partner P', date: '6 October 2026' })
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain("default-src 'none'")
    expect(html).toContain('Test &amp; Co &lt;Ltd&gt;')
    for (const g of formatRecoveryKey(hex)) expect(html).toContain(g)
    expect(html).toContain(keyFingerprint(hex))
    expect(() => formatRecoveryKey('dev-only-change-me')).toThrow()
  })
})
