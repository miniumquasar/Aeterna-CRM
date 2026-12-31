/** Migration 0803's template, the onboarding reminder (block 11G, 08 §9): pinned, held to the wording that templates.reset puts back, and filled with what a client still owes. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ONBOARDING_REMINDER_TEMPLATE, isMergeKey, placeholdersIn } from '@shared/domain/comms'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { compareMigrationIds, migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { createTestDb } from '../../../helpers/db'
import { practice, staff, type Practice } from '../../comms/helpers'

describe("migration 0803's template seed", () => {
  const read = (db: Db): unknown => db.prepare("SELECT key, name, channel, subject, body, built_in FROM email_templates WHERE key = 'onboarding_reminder'").get()
  const SEEDED = {
    key: 'onboarding_reminder',
    name: 'Onboarding reminder',
    channel: 'both',
    subject: '{firm_name}: what we still need from you',
    body: [
      '{greeting}', '', 'Thank you for choosing {firm_name}. Before we can start, we still need the following from you:', '', '{onboarding_items}', '',
      "Photos or scans are fine: just reply to this message with them. If something isn't clear, or you have sent it already, please let us know or call us on {firm_phone}.", '', 'Kind regards', '', '{your_name}', '{firm_name}', '{firm_phone}'
    ].join('\n'),
    built_in: 1
  }

  it('is the reminder, built in, in the wording a reset puts back', () => {
    const { db } = createTestDb()
    expect(read(db)).toEqual(SEEDED)
    expect(SEEDED).toEqual({ ...ONBOARDING_REMINDER_TEMPLATE, built_in: 1 })
  })

  it('leaves a template the practice already has under that key as it is', () => {
    const db = openMemoryDatabase()
    migrate(db, MIGRATIONS.filter((m) => compareMigrationIds(m.id, '0803_onboarding_template') < 0))
    db.prepare("INSERT INTO email_templates (key, name, channel, subject, body, built_in) VALUES ('onboarding_reminder', 'Ours', 'email', 'Hello', 'Hello', 0)").run()
    migrate(db, MIGRATIONS)
    expect(read(db)).toMatchObject({ name: 'Ours', built_in: 0 })
  })
})

describe('the onboarding reminder', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => p.close())

  it('is filled with what is still needed, one to a line', async () => {
    const fields = placeholdersIn(`${ONBOARDING_REMINDER_TEMPLATE.subject}\n${ONBOARDING_REMINDER_TEMPLATE.body}`)
    for (const f of fields) expect(isMergeKey(f.slice(1, -1)), f).toBe(true)
    const alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, email: 'office@alder.example' })
    const values = { onboarding_items: '- Photo ID and proof of address\n- Records and prior-year papers' }
    const m = await p.ok('staff', 'templates.merge', { clientId: alder, templateKey: 'onboarding_reminder', values })
    expect(m.body).toContain('from you:\n\n- Photo ID and proof of address\n- Records and prior-year papers\n\nPhotos')
    expect((await p.ok('staff', 'templates.merge', { clientId: alder, templateKey: 'onboarding_reminder' })).unfilled).toContain('{onboarding_items}')
    expect((await p.refused('staff', 'templates.merge', { clientId: alder, templateKey: 'onboarding_reminder', values: { client_name: 'x' } as never })).message).toMatch(/not \{client_name\}/)
  })
})
