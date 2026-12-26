/**
 * P11.14a: choosing the client-folders place, and what `fileLocation.get`
 * then answers, through the registry (src/main/ipc/files.ts; 08 §5.1).
 *
 * A partner chooses the place once, in the dialog the main process shows; a
 * screen never sends a folder. A folder that already has things in it is
 * answered with a question and a token; the token, sent back once and in
 * time, takes the folder without the dialog. The marker is written first,
 * then the record that a place exists, then this PC's path; a failure leaves
 * nothing chosen. No path reaches the database, the audit log or the app's
 * log. Made-up folders only; the dialog is stood in for.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { electronPlatform, setBackupPlatform } from '@main/backup/platform'
import type { Db } from '@main/db/connection'
import { MARKER_FILE, markerFile, pcLocationsFile, practiceLocation, readPcPath, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { CONFIRM_FOLDER_MS, forgetFoldersToConfirm } from '@main/ipc/files'
import type { FileLocationToConfirm } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import { createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const OTHER_ID = 'f'.repeat(32)

let scratch: string
let dataRoot: string
let pcFolder: string
let place: string
let db: Db
let ipc: TestIpc
/** What the folder dialog gives next (null: the person cancelled), and how often it was asked. */
let chosen: string | null
let asked: number
/** The registry's clock: the real one unless a test moves it. */
let clock: () => Date

const as = (role: Role): TestIpc => {
  ipc.signInAs(role)
  return ipc
}
const refusal = async (role: Role, req: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const r = await as(role).call('fileLocation.choose', req as never)
  if (r.ok) throw new Error(`fileLocation.choose was allowed for ${role}`)
  return r.error
}
/** Everything the database and the app's log hold as text, to look for a path in. */
function everythingWritten(): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[]
  return [...tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())), ...ipc.log.lines].join('\n')
}
const audits = (): Array<{ action: string; entity: string; entity_id: string | null; client_id: number | null; summary: string | null; after_json: string | null }> =>
  db.prepare("SELECT action, entity, entity_id, client_id, summary, after_json FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as never

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-choose-')))
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  pcFolder = join(scratch, 'this-pc')
  place = join(scratch, 'made-up place')
  for (const dir of [dataRoot, pcFolder, place]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
  db = createTestDb().db
  clock = () => new Date()
  ipc = createTestIpc(db, { now: () => clock() })
  chosen = place
  asked = 0
  setBackupPlatform({
    ...electronPlatform,
    chooseFolder: async () => {
      asked++
      return chosen
    }
  })
  setFilesSwitches({ clientFolders: true })
})
afterEach(() => {
  forgetFoldersToConfirm()
  setFilesSwitches(null)
  setBackupPlatform(null)
  rmSync(scratch, { recursive: true, force: true })
})

describe('fileLocation.choose', () => {
  it('lets a partner choose an empty folder: the marker, the record and this PC’s path are written', async () => {
    const answer = await as('partner').ok('fileLocation.choose', undefined)
    const id = practiceLocation(db)?.id ?? ''
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(answer).toEqual({ state: 'ready', path: place, chosenAt: practiceLocation(db)?.chosenAt, lastScan: null })
    expect(JSON.parse(readFileSync(markerFile(place), 'utf8'))).toEqual({ version: 1, id })
    expect(readdirSync(place)).toEqual([MARKER_FILE])
    expect(readPcPath(pcFolder, id)).toEqual({ state: 'ok', path: place })
    expect(practiceLocation(db)?.chosenBy).toBe(1)
    expect(asked).toBe(1)
  })

  it('records the choice in the audit log, without the path', async () => {
    await as('partner').ok('fileLocation.choose', undefined)
    const id = practiceLocation(db)?.id
    const entries = audits()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ action: 'files.location.choose', entity: 'file_location', entity_id: id, client_id: null, summary: 'Chose where client folders are kept' })
    expect(JSON.parse(entries[0]?.after_json ?? 'null')).toEqual({ id, alreadyHeldFolders: false })
  })

  it('puts no path in the database or the app’s log', async () => {
    await as('partner').ok('fileLocation.choose', undefined)
    await as('manager').ok('fileLocation.get', undefined)
    const written = everythingWritten()
    for (const secret of [scratch, 'made-up place', 'this-pc']) expect(written).not.toContain(secret)
    expect(written).toContain(practiceLocation(db)?.id)
  })

  it('answers nothing and changes nothing when the person cancels the dialog', async () => {
    chosen = null
    expect(await as('partner').ok('fileLocation.choose', undefined)).toBeNull()
    expect(asked).toBe(1)
    expect(practiceLocation(db)).toBeNull()
    expect(readdirSync(place)).toEqual([])
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(audits()).toEqual([])
  })

  it('is a partner’s to do, and is refused to everyone before the dialog is asked', async () => {
    expect(await ipc.call('fileLocation.choose', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    for (const role of ['staff', 'manager'] as const) {
      const refused = await refusal(role, undefined)
      expect(refused.code).toBe('forbidden')
      expect(refused.message).toBe('Only a partner can choose where client folders are kept.')
    }
    expect(asked).toBe(0)
    expect(practiceLocation(db)).toBeNull()
  })

  it('answers unavailable while client folders are switched off, and asks nothing', async () => {
    setFilesSwitches({ clientFolders: false })
    expect(await refusal('partner', undefined)).toMatchObject({ code: 'unavailable' })
    expect(asked).toBe(0)
    expect(practiceLocation(db)).toBeNull()
  })

  it.each([
    ['a path', { path: '/somewhere/else' }],
    ['a folder', { folder: 'C:\\Clients' }],
    ['paths', { paths: ['/a', '/b'] }],
    ['a path beside a token', { token: 'made-up', path: '/somewhere/else' }],
    ['a bare path', '/somewhere/else'],
    ['a list', ['/somewhere/else']],
    ['a confirmation with no token', { confirmOwn: true }],
    ['a token that isn’t text', { token: 5 }],
    ['an empty token', { token: '  ' }]
  ])('refuses a request that carries %s, before the dialog is asked', async (_what, req) => {
    expect(await refusal('partner', req)).toMatchObject({ code: 'invalid' })
    expect(asked).toBe(0)
    expect(practiceLocation(db)).toBeNull()
    expect(readdirSync(place)).toEqual([])
  })

  describe('a folder that already has things in it', () => {
    /** Chooses the folder and gives back the question it is answered with. */
    const ask = async (): Promise<FileLocationToConfirm> => {
      const answer = await as('partner').ok('fileLocation.choose', undefined)
      if (!answer || !('confirm' in answer)) throw new Error('The folder was not asked about.')
      return answer
    }
    beforeEach(() => mkdirSync(join(place, 'CL0042 Harbour Bakery Ltd')))

    it('is answered with a question and a token, never the path, and nothing is written', async () => {
      const question = await ask()
      expect(question).toEqual({ confirm: 'own', token: expect.stringMatching(/^[0-9a-f-]{36}$/), message: expect.stringMatching(/^That folder already has things in it\. /) })
      // The question says what a pass will do there, so nobody finds a new folder beside each of their own unwarned (OD-159 (b), P11.19a).
      expect((question as { message: string }).message).toBe(
        'That folder already has things in it. If they are this practice’s own client folders, AETERNA CRM uses the folder as it is. ' +
          'A folder whose name starts with a client’s code becomes that client’s folder, and every other client gets a new one. ' +
          'Nothing already there is moved, renamed or deleted. If they are anything else, choose an empty folder.'
      )
      expect(JSON.stringify(question)).not.toContain(scratch)
      expect(practiceLocation(db)).toBeNull()
      expect(readdirSync(place)).toEqual(['CL0042 Harbour Bakery Ltd'])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
      expect(everythingWritten()).not.toContain(scratch)
    })

    it('is taken on the person’s word, without the dialog being shown again', async () => {
      const { token } = await ask()
      expect(await as('partner').ok('fileLocation.choose', { token })).toMatchObject({ state: 'ready', path: place })
      expect(asked).toBe(1)
      expect(readdirSync(place).sort()).toEqual([MARKER_FILE, 'CL0042 Harbour Bakery Ltd'])
      expect(JSON.parse(audits()[0]?.after_json ?? 'null')).toMatchObject({ alreadyHeldFolders: true })
      expect(readPcPath(pcFolder, practiceLocation(db)?.id ?? '')).toEqual({ state: 'ok', path: place })
    })

    it('is checked again when the answer comes, and its token is then used up', async () => {
      const { token } = await ask()
      await writeMarker(place, OTHER_ID)
      const refused = await refusal('partner', { token })
      expect(refused.code).toBe('conflict')
      expect(refused.message).toMatch(/another practice’s/)
      expect(await refusal('partner', { token })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(practiceLocation(db)).toBeNull()
      expect(asked).toBe(1)
    })

    it('takes only a token it gave', async () => {
      expect(await refusal('partner', { token: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f' })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(asked).toBe(0)
      expect(practiceLocation(db)).toBeNull()
    })

    it('gives a new token each time it is asked about, and one of them is enough', async () => {
      const first = await ask()
      const second = await ask()
      expect(second.token).not.toBe(first.token)
      expect(await as('partner').ok('fileLocation.choose', { token: first.token })).toMatchObject({ state: 'ready' })
      // The place is chosen now, so the second token is refused as any second choice is.
      expect((await refusal('partner', { token: second.token })).message).toMatch(/already have a place/)
      expect(asked).toBe(2)
    })

    it('is forgotten after half an hour: the person chooses it again', async () => {
      clock = () => new Date(Date.now() - CONFIRM_FOLDER_MS - 60_000)
      const { token } = await ask()
      clock = () => new Date()
      expect(await refusal('partner', { token })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(practiceLocation(db)).toBeNull()
      expect(readdirSync(place)).toEqual(['CL0042 Harbour Bakery Ltd'])
    })
  })

  it('refuses a place the app must not use, in the check’s own words, and writes nothing', async () => {
    chosen = join(dataRoot)
    const inData = await refusal('partner', undefined)
    expect(inData).toMatchObject({ code: 'conflict' })
    expect(inData.field).toBeUndefined()
    expect(inData.message).toMatch(/own data folder/)
    chosen = join(scratch, 'not there')
    expect((await refusal('partner', undefined)).message).toMatch(/isn’t there/)
    await writeMarker(place, OTHER_ID)
    chosen = place
    expect((await refusal('partner', undefined)).message).toMatch(/another practice’s/)
    expect(practiceLocation(db)).toBeNull()
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(JSON.parse(readFileSync(markerFile(place), 'utf8'))).toEqual({ version: 1, id: OTHER_ID })
    expect(audits()).toEqual([])
  })

  it('is refused once a place has been chosen, before the dialog is asked', async () => {
    await as('partner').ok('fileLocation.choose', undefined)
    const refused = await refusal('partner', undefined)
    expect(refused.code).toBe('conflict')
    expect(refused.message).toBe('The client folders already have a place. To move them, move the folder outside the app, then connect this PC to it.')
    expect(asked).toBe(1)
    expect(audits()).toHaveLength(1)
  })

  it('takes the marker away again when the record can’t be written, so nothing is left chosen', async () => {
    db.exec(`CREATE TRIGGER refuse_place BEFORE INSERT ON settings WHEN NEW."group" = 'files' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END;`)
    expect(await as('partner').call('fileLocation.choose', undefined)).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(readdirSync(place)).toEqual([])
    expect(practiceLocation(db)).toBeNull()
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(audits()).toEqual([])
  })

  it('leaves the place chosen and this PC unconnected when only this PC’s note can’t be written', async () => {
    writeFileSync(pcLocationsFile(pcFolder), JSON.stringify({ version: 2 }))
    const refused = await refusal('partner', undefined)
    expect(refused.code).toBe('conflict')
    expect(refused.message).toMatch(/newer version of AETERNA CRM/)
    expect(practiceLocation(db)).not.toBeNull()
    expect(await as('partner').ok('fileLocation.get', undefined)).toMatchObject({ state: 'unconnected', newerFile: true })
  })
})

describe('fileLocation.get, once a place has been chosen', () => {
  const NOW = new Date('2026-12-25T10:15:30.250Z')
  const choose = async (): Promise<string> => {
    await as('partner').ok('fileLocation.choose', undefined)
    return practiceLocation(db)?.id ?? ''
  }

  it('tells a member of staff the state and nothing more', async () => {
    await choose()
    expect(await as('staff').ok('fileLocation.get', undefined)).toEqual({ state: 'ready' })
  })

  it('tells a manager and a partner the path, when it was chosen and the last scan', async () => {
    await choose()
    const chosenAt = practiceLocation(db)?.chosenAt
    for (const role of ['manager', 'partner'] as const) {
      expect(await as(role).ok('fileLocation.get', undefined)).toEqual({ state: 'ready', path: place, chosenAt, lastScan: null })
    }
  })

  it('gives the last scan as its record holds it', async () => {
    await choose()
    const scan = db.prepare(
      "INSERT INTO file_scans (cause, started_at, finished_at, complete, folders, files, added, changed, moved, missing, back, left_over, problem, pc_name) VALUES (?, ?, ?, ?, 12, 340, 3, 2, 1, 4, 5, ?, ?, 'MADE-UP-PC')"
    )
    scan.run('startup', '2026-12-25T08:00:00.000Z', '2026-12-25T08:00:40.000Z', 1, 0, null)
    scan.run('hourly', '2026-12-25T09:00:00.000Z', '2026-12-25T09:01:00.000Z', 0, 40, 'The time for one scan ran out.')
    const answer = await as('manager').ok('fileLocation.get', undefined)
    expect(answer.lastScan).toEqual({
      cause: 'hourly',
      startedAt: '2026-12-25T09:00:00.000Z',
      finishedAt: '2026-12-25T09:01:00.000Z',
      complete: false,
      folders: 12,
      files: 340,
      added: 3,
      changed: 2,
      moved: 1,
      missing: 4,
      back: 5,
      leftOver: 40,
      problem: 'The time for one scan ran out.'
    })
    expect((await as('staff').ok('fileLocation.get', undefined)).lastScan).toBeUndefined()
  })

  it('says this PC is unconnected when it has no path to the place', async () => {
    recordPracticeLocation(db, OTHER_ID, 1, NOW)
    expect(await as('partner').ok('fileLocation.get', undefined)).toEqual({ state: 'unconnected', chosenAt: NOW.toISOString(), lastScan: null })
    expect(await as('staff').ok('fileLocation.get', undefined)).toEqual({ state: 'unconnected' })
  })

  it('says the place is unreachable when this PC’s path can’t be read, and still names the path', async () => {
    recordPracticeLocation(db, OTHER_ID, 1, NOW)
    const gone = join(scratch, 'unplugged drive')
    writePcPath(pcFolder, OTHER_ID, gone)
    expect(await as('manager').ok('fileLocation.get', undefined)).toEqual({ state: 'unreachable', path: gone, chosenAt: NOW.toISOString(), lastScan: null })
  })

  it('says why a folder that is there is not the practice’s place', async () => {
    recordPracticeLocation(db, OTHER_ID, 1, NOW)
    writePcPath(pcFolder, OTHER_ID, place)
    expect(await as('partner').ok('fileLocation.get', undefined)).toMatchObject({ state: 'mismatch', mismatch: 'no_marker', path: place })
    await writeMarker(place, 'a'.repeat(32))
    expect(await as('partner').ok('fileLocation.get', undefined)).toMatchObject({ state: 'mismatch', mismatch: 'other_practice' })
    expect(await as('staff').ok('fileLocation.get', undefined)).toEqual({ state: 'mismatch' })
  })

  it('still answers off, with nothing else, while client folders are switched off', async () => {
    await choose()
    setFilesSwitches({ clientFolders: false })
    for (const role of ['staff', 'manager', 'partner'] as const) expect(await as(role).ok('fileLocation.get', undefined)).toEqual({ state: 'off' })
  })
})
