/**
 * P11.17: each client's folder as the database records it
 * (src/main/files/folders.ts; 08 §5.1; docs/05_Schema.md §6.7.4).
 *
 * The record is made in the database first, with `made_at` empty: nothing
 * here touches the disk. Its name is the client's code and name, no two
 * client folders share a name whatever the case of its letters, and a name
 * once given is kept. Clients, codes and people here are made up.
 */
import { describe, expect, it } from 'vitest'
import { ensureFolderRow, ensureFolderRows, folderOfClient } from '@main/files/folders'
import { clientFolderName, MAX_FOLDER_NAME } from '@main/files/names'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { UserFacingError } from '@main/ipc/errors'
import { CLIENT_STATUSES } from '@shared/domain/client-status'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const LATER = new Date('2026-12-27T14:00:00.000Z')
const partner = actorFor('partner')
const staff = actorFor('staff')

type Db = ReturnType<typeof createTestDb>['db']

interface FolderRow {
  id: number
  kind: string
  client_id: number
  folder_name: string
  made_at: string | null
  seen_at: string | null
  missing_since: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

interface AuditRow {
  actor_kind: string
  actor_id: number | null
  actor_name: string
  action: string
  entity: string
  entity_id: string | null
  client_id: number | null
  summary: string | null
  before_json: string | null
  after_json: string | null
}

const rows = (db: Db): FolderRow[] => db.prepare('SELECT * FROM file_folders ORDER BY id').all() as FolderRow[]
const names = (db: Db): string[] => rows(db).map((r) => r.folder_name)
const audits = (db: Db): AuditRow[] => db.prepare("SELECT * FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as AuditRow[]
const count = (text: string): number => Array.from(text).length

describe('a client’s folder record', () => {
  it('is made with the client’s code and name, and nothing about the disk', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const folder = ensureFolderRow(db, id, partner, NOW)

    expect(folder).toEqual({ id: expect.any(Number), clientId: id, folderName: 'CL0042 Harbour Bakery Ltd', madeAt: null, seenAt: null, missingSince: null })
    expect(rows(db)).toEqual([
      {
        id: folder.id,
        kind: 'client',
        client_id: id,
        folder_name: 'CL0042 Harbour Bakery Ltd',
        made_at: null,
        seen_at: null,
        missing_since: null,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
        created_by: partner.id,
        updated_by: partner.id
      }
    ])
  })

  it('is the name clientFolderName() gives, so a character a folder can’t hold never reaches the table', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'KL/7', name: 'Quay: Fish & Chips? "The Plaice".' })

    expect(ensureFolderRow(db, id, partner, NOW).folderName).toBe(clientFolderName('KL/7', 'Quay: Fish & Chips? "The Plaice".'))
    expect(names(db)).toEqual(['KL_7 Quay_ Fish & Chips_ _The Plaice_'])
  })

  it('is made once: asking again gives the same record and writes nothing', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const first = ensureFolderRow(db, id, partner, NOW)

    const again = ensureFolderRow(db, id, staff, LATER)

    expect(again).toEqual(first)
    expect(rows(db)).toHaveLength(1)
    expect(rows(db)[0]).toMatchObject({ updated_at: NOW.toISOString(), updated_by: partner.id })
    expect(audits(db)).toHaveLength(1)
  })

  it('keeps its name when the client’s name changes later', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    ensureFolderRow(db, id, partner, NOW)

    db.prepare('UPDATE clients SET name = ? WHERE id = ?').run('Harbour Artisan Bakers Limited', id)

    expect(ensureFolderRow(db, id, partner, LATER).folderName).toBe('CL0042 Harbour Bakery Ltd')
    expect(ensureFolderRows(db, SYSTEM_ACTOR, LATER)).toBe(0)
    expect(names(db)).toEqual(['CL0042 Harbour Bakery Ltd'])
  })

  it('is found by folderOfClient(), which gives null for a client without one', () => {
    const { db } = createTestDb()
    const withOne = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const without = addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })
    const made = ensureFolderRow(db, withOne, partner, NOW)

    expect(folderOfClient(db, withOne)).toEqual(made)
    expect(folderOfClient(db, without)).toBeNull()
    expect(folderOfClient(db, 999_999)).toBeNull()
  })

  it('gives back what a scan has since recorded on the row', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const made = ensureFolderRow(db, id, partner, NOW)
    db.prepare('UPDATE file_folders SET made_at = ?, seen_at = ?, missing_since = ? WHERE id = ?').run(NOW.toISOString(), NOW.toISOString(), LATER.toISOString(), made.id)

    expect(ensureFolderRow(db, id, partner, LATER)).toEqual({ ...made, madeAt: NOW.toISOString(), seenAt: NOW.toISOString(), missingSince: LATER.toISOString() })
  })

  it('is refused for a client that isn’t there, and nothing is written', () => {
    const { db } = createTestDb()

    let thrown: unknown
    try {
      ensureFolderRow(db, 4_242, partner, NOW)
    } catch (e) {
      thrown = e
    }

    expect(thrown).toBeInstanceOf(UserFacingError)
    expect((thrown as UserFacingError).code).toBe('not_found')
    expect((thrown as UserFacingError).message).toBe('That client no longer exists.')
    expect(rows(db)).toEqual([])
    expect(audits(db)).toEqual([])
  })

  it('is made for the app itself with nobody as its maker', () => {
    const { db } = createTestDb()
    const one = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const two = addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })

    ensureFolderRow(db, one, SYSTEM_ACTOR, NOW)
    ensureFolderRow(db, two, null, NOW)

    expect(rows(db).map((r) => [r.created_by, r.updated_by])).toEqual([
      [null, null],
      [null, null]
    ])
    expect(audits(db).map((a) => [a.actor_kind, a.actor_id])).toEqual([
      ['system', null],
      ['system', null]
    ])
  })
})

describe('the audit entry for a folder record', () => {
  it('names the person, the client and the folder’s name, and never a path', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const folder = ensureFolderRow(db, id, partner, NOW)

    const [entry, ...others] = audits(db)
    expect(others).toEqual([])
    expect(entry).toMatchObject({
      actor_kind: 'user',
      actor_id: partner.id,
      action: 'files.folder.record',
      entity: 'file_folder',
      entity_id: String(folder.id),
      client_id: id,
      summary: 'Named the client’s folder CL0042 Harbour Bakery Ltd',
      before_json: null
    })
    expect(JSON.parse(entry!.after_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery Ltd' })
    expect(`${entry!.summary} ${entry!.after_json}`).not.toMatch(/[/\\]/)
  })

  it('is undone with the record when the change around it fails', () => {
    const { db } = createTestDb()
    const id = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    expect(() =>
      db.transaction(() => {
        ensureFolderRow(db, id, partner, NOW)
        throw new Error('the client’s own change failed')
      })()
    ).toThrow('the client’s own change failed')

    expect(rows(db)).toEqual([])
    expect(audits(db)).toEqual([])
  })
})

describe('two clients whose names would give the same folder name', () => {
  it('get distinct names, the later with its code repeated', () => {
    const { db } = createTestDb()
    const first = addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    const second = addClient(db, { code: 'AB_1', name: 'Smith & Co' })

    expect(ensureFolderRow(db, first, partner, NOW).folderName).toBe('AB_1 Smith & Co')
    expect(ensureFolderRow(db, second, partner, NOW).folderName).toBe('AB_1 Smith & Co (AB_1)')
  })

  it('count on after that, so any number stay apart', () => {
    const { db } = createTestDb()
    const ids = ['AB/1', 'AB_1', 'AB:1', 'AB?1', 'AB*1'].map((code) => addClient(db, { code, name: 'Smith & Co' }))

    const given = ids.map((id) => ensureFolderRow(db, id, partner, NOW).folderName)

    expect(given).toEqual(['AB_1 Smith & Co', 'AB_1 Smith & Co (AB_1)', 'AB_1 Smith & Co (AB_1 2)', 'AB_1 Smith & Co (AB_1 3)', 'AB_1 Smith & Co (AB_1 4)'])
  })

  it('are compared without regard to case, since Windows and macOS keep one folder for both', () => {
    const { db } = createTestDb()
    const first = addClient(db, { code: 'AB/1', name: 'SMITH & CO' })
    const second = addClient(db, { code: 'AB_1', name: 'smith & co' })

    expect(ensureFolderRow(db, first, partner, NOW).folderName).toBe('AB_1 SMITH & CO')
    expect(ensureFolderRow(db, second, partner, NOW).folderName).toBe('AB_1 smith & co (AB_1)')
  })

  it('are compared whole: accented letters by case too, which the table’s own index does not see', () => {
    const { db } = createTestDb()
    // Two codes the table takes as different (its comparison folds A to Z only) and a folder would not.
    const first = addClient(db, { code: 'ÉA1', name: 'Émile Durand' })
    const second = addClient(db, { code: 'éA1', name: 'émile durand' })

    expect(ensureFolderRow(db, first, partner, NOW).folderName).toBe('ÉA1 Émile Durand')
    expect(ensureFolderRow(db, second, partner, NOW).folderName).toBe('éA1 émile durand (éA1)')
  })

  it('are compared composed: a name a Mac handed back in separate marks is the same name', () => {
    const { db } = createTestDb()
    const first = addClient(db, { code: 'ZO/1', name: 'Zoë Café' })
    const second = addClient(db, { code: 'ZO_1', name: 'Zoë Café' })
    ensureFolderRow(db, first, partner, NOW)
    // The first folder was adopted from a disk that stores the marks apart.
    db.prepare('UPDATE file_folders SET folder_name = ? WHERE client_id = ?').run('ZO_1 Zoë Café'.normalize('NFD'), first)

    expect(ensureFolderRow(db, second, partner, NOW).folderName).toBe('ZO_1 Zoë Café (ZO_1)')
  })

  it('stay apart from a folder a person renamed: the name on the row is what counts, not the first client’s name today', () => {
    const { db } = createTestDb()
    const first = addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    const second = addClient(db, { code: 'AB_1', name: 'Smith & Co' })
    ensureFolderRow(db, first, partner, NOW)
    db.prepare('UPDATE file_folders SET folder_name = ? WHERE client_id = ?').run('AB_1 Smith (to 2025)', first)

    // The plain name is free again, so the second client takes it.
    expect(ensureFolderRow(db, second, partner, NOW).folderName).toBe('AB_1 Smith & Co')
  })

  it('keep the end whole however long the name is: the name gives way', () => {
    const { db } = createTestDb()
    const long = `${'Northern Lights Property Holdings '.repeat(8)}Ltd`
    const first = addClient(db, { code: 'NL/9', name: long })
    const second = addClient(db, { code: 'NL_9', name: long })
    const third = addClient(db, { code: 'NL:9', name: long })

    const one = ensureFolderRow(db, first, partner, NOW).folderName
    const two = ensureFolderRow(db, second, partner, NOW).folderName
    const three = ensureFolderRow(db, third, partner, NOW).folderName

    expect(count(one)).toBe(MAX_FOLDER_NAME)
    expect(two.endsWith(' (NL_9)')).toBe(true)
    expect(three.endsWith(' (NL_9 2)')).toBe(true)
    for (const name of [two, three]) {
      expect(count(name)).toBeLessThanOrEqual(MAX_FOLDER_NAME)
      expect(name.startsWith('NL_9 Northern Lights Property Holdings')).toBe(true)
      expect(name).not.toMatch(/[. ]{2}|[. ]$| \.|\. \(/)
    }
    expect(new Set([one, two, three].map((n) => n.toLowerCase())).size).toBe(3)
  })

  it('never leaves a dot or a space before the end where the name was cut', () => {
    const { db } = createTestDb()
    // Cut where the end begins, this name would stop at 'Co. ' with a dot and a space.
    const name = `${'x'.repeat(MAX_FOLDER_NAME - 'DT_1 '.length - ' (DT_1)'.length - 4)}Co. & Sons Limited`
    const first = addClient(db, { code: 'DT/1', name })
    const second = addClient(db, { code: 'DT_1', name })
    ensureFolderRow(db, first, partner, NOW)

    const given = ensureFolderRow(db, second, partner, NOW).folderName

    expect(given).toBe(`DT_1 ${'x'.repeat(MAX_FOLDER_NAME - 'DT_1 '.length - ' (DT_1)'.length - 4)}Co (DT_1)`)
  })

  it('count without the code when the code is longer than a person can type, so a name is always found', () => {
    const { db } = createTestDb()
    const code = `Q${'7'.repeat(70)}`
    const first = addClient(db, { code: `${code}/A`, name: 'Vale Orchard' })
    const second = addClient(db, { code: `${code}_A`, name: 'Vale Orchard' })
    const third = addClient(db, { code: `${code}:A`, name: 'Vale Orchard' })

    const given = [first, second, third].map((id) => ensureFolderRow(db, id, partner, NOW).folderName)

    expect(given).toEqual([`${code}_A Vale Orchard`, `${code}_A Vale Orchard (2)`, `${code}_A Vale Orchard (3)`])
  })

  it('never share a name the table would refuse, whatever was made in between', () => {
    const { db } = createTestDb()
    const ids = ['RV/1', 'RV_1', 'RV:1'].map((code) => addClient(db, { code, name: 'Riverside Vets' }))
    ensureFolderRow(db, ids[0]!, partner, NOW)
    // Someone's own folder already has the name the second client would have been given.
    const other = addClient(db, { code: 'RV-2', name: 'Other' })
    db.prepare("INSERT INTO file_folders (kind, client_id, folder_name) VALUES ('client', ?, ?)").run(other, 'rv_1 riverside vets (rv_1)')

    expect(ensureFolderRow(db, ids[1]!, partner, NOW).folderName).toBe('RV_1 Riverside Vets (RV_1 2)')
    expect(ensureFolderRow(db, ids[2]!, partner, NOW).folderName).toBe('RV_1 Riverside Vets (RV_1 3)')
  })
})

describe('a folder record for every client', () => {
  it('is made for each client that has none, whatever its status', () => {
    const { db } = createTestDb()
    const ids = CLIENT_STATUSES.map((status, i) => addClient(db, { code: `ST${i + 1}`, name: `Status ${status}`, status }))

    expect(ensureFolderRows(db, SYSTEM_ACTOR, NOW)).toBe(CLIENT_STATUSES.length)

    expect(rows(db).map((r) => r.client_id)).toEqual(ids)
    expect(names(db)).toEqual(CLIENT_STATUSES.map((status, i) => `ST${i + 1} Status ${status}`))
    expect(rows(db).every((r) => r.kind === 'client' && r.made_at === null && r.seen_at === null && r.missing_since === null)).toBe(true)
    expect(rows(db).every((r) => r.created_by === null && r.created_at === NOW.toISOString())).toBe(true)
  })

  it('leaves the records already there alone and says how many it made', () => {
    const { db } = createTestDb()
    const one = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })
    addClient(db, { code: 'CL0044', name: 'Mr Oluwaseun Adeyemi' })
    const kept = ensureFolderRow(db, one, partner, NOW)

    expect(ensureFolderRows(db, SYSTEM_ACTOR, LATER)).toBe(2)

    expect(folderOfClient(db, one)).toEqual(kept)
    expect(rows(db)[0]).toMatchObject({ created_at: NOW.toISOString(), created_by: partner.id })
    expect(names(db)).toEqual(['CL0042 Harbour Bakery Ltd', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(ensureFolderRows(db, SYSTEM_ACTOR, LATER)).toBe(0)
    expect(rows(db)).toHaveLength(3)
  })

  it('is nothing at all for a practice with no clients', () => {
    const { db } = createTestDb()

    expect(ensureFolderRows(db)).toBe(0)
    expect(rows(db)).toEqual([])
    expect(audits(db)).toEqual([])
  })

  it('goes in the clients’ own order, so the earlier client keeps the plain name', () => {
    const { db } = createTestDb()
    addClient(db, { code: 'AB_1', name: 'Smith & Co' })
    addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    addClient(db, { code: 'AB:1', name: 'Smith & Co' })

    ensureFolderRows(db, SYSTEM_ACTOR, NOW)

    expect(names(db)).toEqual(['AB_1 Smith & Co', 'AB_1 Smith & Co (AB_1)', 'AB_1 Smith & Co (AB_1 2)'])
  })

  it('stays clear of the names already on the table', () => {
    const { db } = createTestDb()
    const first = addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    ensureFolderRow(db, first, partner, NOW)
    addClient(db, { code: 'AB_1', name: 'Smith & Co' })

    ensureFolderRows(db, SYSTEM_ACTOR, LATER)

    expect(names(db)).toEqual(['AB_1 Smith & Co', 'AB_1 Smith & Co (AB_1)'])
  })

  it('audits each record as the app’s own work, on its client’s history', () => {
    const { db } = createTestDb()
    const one = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const two = addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })

    ensureFolderRows(db, SYSTEM_ACTOR, NOW)

    expect(audits(db).map((a) => [a.actor_kind, a.actor_id, a.actor_name, a.action, a.client_id, a.summary])).toEqual([
      ['system', null, SYSTEM_ACTOR.name, 'files.folder.record', one, 'Named the client’s folder CL0042 Harbour Bakery Ltd'],
      ['system', null, SYSTEM_ACTOR.name, 'files.folder.record', two, 'Named the client’s folder CL0043 Tideway Marine LLP']
    ])
  })

  it('records the person when a person set it going', () => {
    const { db } = createTestDb()
    addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    ensureFolderRows(db, partner, NOW)

    expect(rows(db)[0]).toMatchObject({ created_by: partner.id, updated_by: partner.id })
    expect(audits(db)[0]).toMatchObject({ actor_kind: 'user', actor_id: partner.id })
  })

  it('makes all of them or none', () => {
    const { db } = createTestDb()
    addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })

    expect(() =>
      db.transaction(() => {
        ensureFolderRows(db, SYSTEM_ACTOR, NOW)
        throw new Error('stopped')
      })()
    ).toThrow('stopped')

    expect(rows(db)).toEqual([])
    expect(audits(db)).toEqual([])
  })

  it('gives a large practice its records in one go, each with a name of its own', () => {
    const { db } = createTestDb()
    const insert = db.prepare("INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')")
    db.transaction(() => {
      for (let i = 1; i <= 1_200; i++) insert.run(`BK${String(i).padStart(5, '0')}`, `Made-up Client ${i % 40} Ltd`)
    })()

    expect(ensureFolderRows(db, SYSTEM_ACTOR, NOW)).toBe(1_200)

    expect(new Set(names(db).map((n) => n.toLowerCase())).size).toBe(1_200)
    expect(audits(db)).toHaveLength(1_200)
  })
})
