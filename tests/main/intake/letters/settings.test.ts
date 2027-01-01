/** The practice's fee table and its own wording for letters (block 11H; src/main/intake/letters/settings.ts). The app ships neither. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FEES_MARK, LETTER_LIMITS, STARTING_WORDING } from '@shared/domain/letters'
import type { Db } from '@main/db/connection'
import { setSetting } from '@main/db/settings'
import { letterSettings, saveLetterSettings } from '@main/intake/letters/settings'
import { actorFor, createTestDb } from '../../../helpers/db'
import { day, line, refusalOf } from './kit'

const partner = actorFor('partner')
let db: Db
beforeEach(() => void (db = createTestDb().db))
afterEach(() => void db.close())

const fee = (over: object = {}): Record<string, unknown> => ({ key: 'accounts-1', ...line(), on: true, ...over })
const save = (values: object, who = partner): ReturnType<typeof saveLetterSettings> => saveLetterSettings(db, who, values, day(0))
const said = (values: object): Promise<string> => refusalOf(() => save(values))
const wording = { title: 'Our proposal', body: `Hello {client_name}\n${FEES_MARK}`, email: 'Attached.' }

describe('the settings of letters', () => {
  it('start with no fees, headings alone, thirty days, and VAT where the firm has a number', () => {
    expect(letterSettings(db)).toEqual({ fees: [], wording: STARTING_WORDING, plusVat: false, openDays: 30 })
    db.prepare("INSERT INTO firm (id, name, vat_number) VALUES (1, 'Alder & Birch LLP', '123456789') ON CONFLICT (id) DO UPDATE SET vat_number = excluded.vat_number").run()
    expect(letterSettings(db).plusVat).toBe(true)
    // What the practice says of it stands, whatever its number.
    save({ plusVat: false })
    expect(letterSettings(db).plusVat).toBe(false)
  })

  it('save what is given, leave the rest, and tell the audit log what changed', () => {
    save({ fees: [fee(), fee({ key: undefined, service: 'vat', label: 'VAT returns', frequency: 'quarterly', feePence: null, about: '', on: false })], wording: { proposal: wording } })
    const now = save({ openDays: 14 })
    expect(now.fees.map((f) => [f.key, f.label, f.feePence, f.on])).toEqual([['accounts-1', 'Annual accounts', 60_000, true], [expect.stringMatching(/^[0-9a-f-]{36}$/), 'VAT returns', null, false]])
    expect([now.wording.proposal, now.wording.engagement, now.openDays]).toEqual([wording, STARTING_WORDING.engagement, 14])
    expect(letterSettings(db)).toEqual(now)
    save({ openDays: 14 })
    expect(db.prepare("SELECT summary FROM audit_log WHERE action = 'letters.saveSettings' ORDER BY id").pluck().all()).toEqual(['Changed the fee table, the wording of the proposal', 'Changed how long a proposal stays open'])
  })

  it('are a partner’s to change', async () => {
    for (const role of ['staff', 'manager'] as const) expect(await refusalOf(() => save({ openDays: 14 }, actorFor(role)))).toMatch(/partner/i)
  })

  it('refuse in words what can’t be used', async () => {
    expect(await said({ fees: [fee({ service: 'gardening' })] })).toBe('Choose each service from the list.')
    expect(await said({ fees: [fee({ label: ' ' })] })).toBe('Enter what a service is called.')
    expect(await said({ fees: [fee({ feePence: -1 })] })).toMatch(/The fee for “Annual accounts”/)
    expect(await said({ fees: [fee({ frequency: 'daily' })] })).toMatch(/How often “Annual accounts” is charged/)
    expect(await said({ fees: [fee(), fee()] })).toMatch(/twice/)
    expect(await said({ fees: 'none' })).toBe('Send the whole fee table.')
    expect(await said({ fees: Array.from({ length: LETTER_LIMITS.fees + 1 }, (_, i) => fee({ key: `k${i}` })) })).toBe('The fee table has at most 60 services.')
    expect(await said({ wording: { proposal: { ...wording, body: 'No fees' } } })).toMatch(/on a line of its own where the services and fees go/)
    expect(await said({ wording: { proposal: { ...wording, title: 'Two\nlines' } } })).toBe('The title is one line.')
    expect(await said({ wording: { proposal: { ...wording, email: '{amount_owed}' } } })).toMatch(/isn’t a field/)
    expect(await said({ openDays: 0 })).toMatch(/The days a proposal stays open/)
  })

  it('go back to what a practice starts with where what is stored can’t be read', () => {
    setSetting(db, 'letters', 'fees', [{ service: 'gone' }], null)
    setSetting(db, 'letters', 'wording.proposal', { title: 'x' }, null)
    setSetting(db, 'letters', 'openDays', 9_999, null)
    expect(letterSettings(db)).toEqual({ fees: [], wording: STARTING_WORDING, plusVat: false, openDays: 30 })
  })
})
