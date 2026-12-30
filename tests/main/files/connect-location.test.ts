/**
 * P11.15a: pointing a PC at the place the practice already has, and opening
 * it, through the registry (src/main/ipc/files.ts; 08 §5.1).
 *
 * `fileLocation.connect` takes a folder that carries the practice's marker
 * and writes this PC's path, nothing else. A folder that lost its marker is
 * answered, for a partner, with a question and a token; the token, sent back
 * once and in time by that partner, takes the folder without the dialog and
 * gives it its marker back. Another practice's folder, a newer version's and
 * an empty one are never taken.
 * `fileLocation.open` opens the place's own folder and takes no path. No
 * path reaches the database, the audit log or the app's log. Made-up folders
 * only; the dialog and the system's file manager are stood in for.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dataPathsFor, setDataPaths } from '@main/app/paths'
import { electronPlatform, setBackupPlatform } from '@main/backup/platform'
import type { Db } from '@main/db/connection'
import { makeFolders } from '@main/files/folders'
import { MARKER_FILE, markerFile, pcLocationsFile, practiceLocation, readPcPath, recordPracticeLocation, writeMarker, writePcPath } from '@main/files/location'
import { setFilesSwitches } from '@main/files/switch'
import { CONFIRM_FOLDER_MS, forgetFoldersToConfirm } from '@main/ipc/files'
import type { FileLocationToConfirm } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import { addClient, createTestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

const OURS = 'a'.repeat(32)
const THEIRS = 'f'.repeat(32)
const CHOSEN_AT = new Date('2026-12-25T10:15:30.250Z')
const CLIENT_FOLDER = 'CL0042 Harbour Bakery Ltd'

let scratch: string
let dataRoot: string
let pcFolder: string
let place: string
let db: Db
let ipc: TestIpc
/** What the folder dialog gives next (null: the person cancelled), and how often it was asked. */
let chosen: string | null
let asked: number
/** What the system's file manager was asked to open, and what it answers (empty: it opened). */
let opened: string[]
let openProblem: string
/** The registry's clock: the real one unless a test moves it. */
let clock: () => Date

const as = (role: Role): TestIpc => {
  ipc.signInAs(role)
  return ipc
}
const refusal = async (role: Role, channel: 'fileLocation.connect' | 'fileLocation.open', req?: unknown): Promise<{ code: string; message: string; field?: string }> => {
  const r = await as(role).call(channel, req as never)
  if (r.ok) throw new Error(`${channel} was allowed for ${role}`)
  return r.error
}
/** Everything the database and the app's log hold as text, to look for a path in. */
function everythingWritten(): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[]
  return [...tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())), ...ipc.log.lines].join('\n')
}
const audits = (): Array<{ action: string; entity: string; entity_id: string | null; client_id: number | null; summary: string | null; after_json: string | null }> =>
  db.prepare("SELECT action, entity, entity_id, client_id, summary, after_json FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as never
const settings = (): unknown[] => db.prepare('SELECT * FROM settings ORDER BY "group", key').all()
const markerOf = (folder: string): unknown => JSON.parse(readFileSync(markerFile(folder), 'utf8'))

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-connect-')))
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  pcFolder = join(scratch, 'this-pc')
  place = join(scratch, 'made-up place')
  for (const dir of [dataRoot, pcFolder, join(place, CLIENT_FOLDER)]) mkdirSync(dir, { recursive: true })
  setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder }))
  db = createTestDb().db
  clock = () => new Date()
  ipc = createTestIpc(db, { now: () => clock() })
  // The practice has a place, with its marker, and this PC has no path to it yet: a second PC.
  recordPracticeLocation(db, OURS, 1, CHOSEN_AT)
  await writeMarker(place, OURS)
  chosen = place
  asked = 0
  opened = []
  openProblem = ''
  setBackupPlatform({
    ...electronPlatform,
    chooseFolder: async () => {
      asked++
      return chosen
    },
    openPath: async (path) => {
      opened.push(path)
      return openProblem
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

describe('fileLocation.connect', () => {
  it.each(['manager', 'partner'] as const)('lets a %s point this PC at the practice’s folder, and writes this PC’s path and nothing else', async (role) => {
    const before = settings()
    const answer = await as(role).ok('fileLocation.connect', undefined)
    expect(answer).toEqual({ state: 'ready', path: place, chosenAt: CHOSEN_AT.toISOString(), lastScan: null })
    expect(readPcPath(pcFolder, OURS)).toEqual({ state: 'ok', path: place })
    expect(markerOf(place)).toEqual({ version: 1, id: OURS })
    expect(readdirSync(place).sort()).toEqual([MARKER_FILE, CLIENT_FOLDER])
    expect(settings()).toEqual(before)
    expect(practiceLocation(db)).toMatchObject({ id: OURS, chosenBy: 1, chosenAt: CHOSEN_AT.toISOString() })
    expect(asked).toBe(1)
  })

  it('records the connection in the audit log, with the place’s id and this PC’s name and no path', async () => {
    await as('manager').ok('fileLocation.connect', undefined)
    const entries = audits()
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ action: 'files.location.connect', entity: 'file_location', entity_id: OURS, client_id: null, summary: 'Connected a PC to the client folders' })
    expect(JSON.parse(entries[0]?.after_json ?? 'null')).toEqual({ id: OURS, pc: hostname() || 'this PC' })
  })

  it('puts no path in the database or the app’s log', async () => {
    await as('partner').ok('fileLocation.connect', undefined)
    await as('manager').ok('fileLocation.open', undefined)
    const written = everythingWritten()
    for (const secret of [scratch, 'made-up place', 'this-pc']) expect(written).not.toContain(secret)
  })

  it('answers nothing and changes nothing when the person cancels the dialog', async () => {
    chosen = null
    expect(await as('manager').ok('fileLocation.connect', undefined)).toBeNull()
    expect(asked).toBe(1)
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(audits()).toEqual([])
  })

  it('is refused to staff and to a signed-out caller, before the dialog is asked', async () => {
    expect(await ipc.call('fileLocation.connect', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    const refused = await refusal('staff', 'fileLocation.connect')
    expect(refused.code).toBe('forbidden')
    expect(refused.message).toBe('Only a manager or a partner can connect this PC to the client folders.')
    expect(asked).toBe(0)
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
  })

  it('answers unavailable while client folders are switched off, and asks nothing', async () => {
    setFilesSwitches({ clientFolders: false })
    expect(await refusal('partner', 'fileLocation.connect')).toMatchObject({ code: 'unavailable' })
    expect(asked).toBe(0)
  })

  it('is refused while no place has been chosen, before the dialog is asked', async () => {
    db.prepare(`DELETE FROM settings WHERE "group" = 'files'`).run()
    const refused = await refusal('partner', 'fileLocation.connect')
    expect(refused).toMatchObject({ code: 'conflict', message: 'The client folders have no place yet. A partner chooses it first.' })
    expect(asked).toBe(0)
  })

  it.each([
    ['a path', { path: '/somewhere/else' }],
    ['a folder', { folder: 'C:\\Clients' }],
    ['a path beside a token', { token: 'made-up', path: '/somewhere/else' }],
    ['a bare path', '/somewhere/else'],
    ['a list', ['/somewhere/else']],
    ['a confirmation with no token', { confirmOwn: true }],
    ['a token that isn’t text', { token: 5 }]
  ])('refuses a request that carries %s, before the dialog is asked', async (_what, req) => {
    expect(await refusal('partner', 'fileLocation.connect', req)).toMatchObject({ code: 'invalid' })
    expect(asked).toBe(0)
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
  })

  it('points this PC at the folder’s new place after it was moved, and keeps its paths to other places', async () => {
    writePcPath(pcFolder, THEIRS, join(scratch, 'another practice'))
    writePcPath(pcFolder, OURS, join(scratch, 'where it used to be'))
    expect(await as('manager').ok('fileLocation.get', undefined)).toMatchObject({ state: 'unreachable' })
    expect(await as('manager').ok('fileLocation.connect', undefined)).toMatchObject({ state: 'ready', path: place })
    expect(readPcPath(pcFolder, OURS)).toEqual({ state: 'ok', path: place })
    expect(readPcPath(pcFolder, THEIRS)).toEqual({ state: 'ok', path: join(scratch, 'another practice') })
  })

  it('refuses another practice’s folder and a newer version’s to everyone, and leaves their markers alone', async () => {
    await writeMarker(place, THEIRS)
    for (const role of ['manager', 'partner'] as const) {
      const refused = await refusal(role, 'fileLocation.connect')
      expect(refused.code).toBe('conflict')
      expect(refused.field).toBeUndefined()
      expect(refused.message).toMatch(/another practice’s/)
    }
    expect(markerOf(place)).toEqual({ version: 1, id: THEIRS })

    writeFileSync(markerFile(place), JSON.stringify({ version: 2, id: OURS }))
    expect((await refusal('partner', 'fileLocation.connect')).message).toMatch(/newer version of AETERNA CRM/)
    expect(markerOf(place)).toEqual({ version: 2, id: OURS })
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(audits()).toEqual([])
  })

  it('refuses a place the app must not use, in the check’s own words', async () => {
    chosen = dataRoot
    expect((await refusal('manager', 'fileLocation.connect')).message).toMatch(/own data folder/)
    chosen = join(scratch, 'not there')
    expect((await refusal('manager', 'fileLocation.connect')).message).toMatch(/isn’t there/)
    chosen = pcFolder
    expect((await refusal('manager', 'fileLocation.connect')).code).toBe('conflict')
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    expect(audits()).toEqual([])
  })

  describe('a folder that has lost its marker', () => {
    /** A partner chooses the folder, and is given the question it is answered with. */
    const ask = async (): Promise<FileLocationToConfirm> => {
      const answer = await as('partner').ok('fileLocation.connect', undefined)
      if (!answer || !('confirm' in answer)) throw new Error('The folder was not asked about.')
      return answer
    }
    const EMPTY = 'That folder is empty, so it isn’t where the practice’s client folders are. Choose the folder that holds them. If they are lost, a partner can start them again in an empty folder.'
    beforeEach(() => rmSync(markerFile(place)))

    it('is refused to a manager, in words that say a partner can confirm it, and nothing is written', async () => {
      const refused = await refusal('manager', 'fileLocation.connect')
      expect(refused.code).toBe('conflict')
      expect(refused.field).toBeUndefined()
      expect(refused.message).toBe('That folder isn’t marked as this practice’s client folders. If it does hold them, a partner can confirm that and connect it.')
      expect(readdirSync(place)).toEqual([CLIENT_FOLDER])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
    })

    it('is answered for a partner with a question and a token, never the path, and nothing is written', async () => {
      const question = await ask()
      expect(question).toEqual({ confirm: 'own', token: expect.stringMatching(/^[0-9a-f-]{36}$/), message: expect.stringMatching(/^That folder isn’t marked as this practice’s client folders/) })
      // It says what follows a yes, in the words the question on choosing uses (P11.19a).
      expect((question as { message: string }).message).toBe(
        'That folder isn’t marked as this practice’s client folders: the small file that marks it is missing or can’t be read. ' +
          'If it is the folder that holds them, AETERNA CRM marks it again and connects this PC. ' +
          'A client with no folder there gets a new one, and nothing already there is moved, renamed or deleted. If it is anything else, choose the right folder.'
      )
      expect(JSON.stringify(question)).not.toContain(scratch)
      expect(readdirSync(place)).toEqual([CLIENT_FOLDER])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
      expect(everythingWritten()).not.toContain(scratch)
    })

    it('is not a manager’s to confirm: a token from a manager is refused before anything is looked at, and stays good for the partner', async () => {
      const { token } = await ask()
      const refused = await refusal('manager', 'fileLocation.connect', { token })
      expect(refused.code).toBe('forbidden')
      expect(refused.message).toBe('Only a partner can confirm that a folder holds the practice’s client folders.')
      expect(readdirSync(place)).toEqual([CLIENT_FOLDER])
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready', path: place })
      expect(asked).toBe(1)
    })

    it('is connected on a partner’s word without the dialog being shown again, gets its marker back, and is audited as its own action', async () => {
      const { token } = await ask()
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready', path: place })
      expect(asked).toBe(1)
      expect(markerOf(place)).toEqual({ version: 1, id: OURS })
      expect(readPcPath(pcFolder, OURS)).toEqual({ state: 'ok', path: place })
      const entries = audits()
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ action: 'files.location.adopt', entity: 'file_location', entity_id: OURS, client_id: null })
      expect(entries[0]?.summary).toBe('Confirmed a folder that had lost its marker as the practice’s client folders')
      expect(JSON.parse(entries[0]?.after_json ?? 'null')).toEqual({ id: OURS, pc: hostname() || 'this PC' })
      for (const secret of [scratch, 'made-up place', 'this-pc']) expect(everythingWritten()).not.toContain(secret)
    })

    it('is connected the same way when its marker is damaged', async () => {
      writeFileSync(markerFile(place), 'not a marker at all')
      expect((await refusal('manager', 'fileLocation.connect')).message).toMatch(/a partner can confirm/)
      const { token } = await ask()
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready' })
      expect(markerOf(place)).toEqual({ version: 1, id: OURS })
      expect(audits().map((a) => a.action)).toEqual(['files.location.adopt'])
    })

    it('is checked again when the answer comes: another practice’s marker by then is refused, and the token is used up', async () => {
      const { token } = await ask()
      await writeMarker(place, THEIRS)
      expect((await refusal('partner', 'fileLocation.connect', { token })).message).toMatch(/another practice’s/)
      expect(markerOf(place)).toEqual({ version: 1, id: THEIRS })
      expect(await refusal('partner', 'fileLocation.connect', { token })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
    })

    it('is simply connected when its marker is back by the time the answer comes', async () => {
      const { token } = await ask()
      await writeMarker(place, OURS)
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready' })
      expect(audits().map((a) => a.action)).toEqual(['files.location.connect'])
    })

    it('is not a manager’s when it is empty, nor a partner’s who was asked about what it held', async () => {
      const { token } = await ask()
      rmSync(join(place, CLIENT_FOLDER), { recursive: true })
      expect(await refusal('manager', 'fileLocation.connect')).toMatchObject({ code: 'conflict', message: EMPTY })
      expect(await refusal('partner', 'fileLocation.connect', { token })).toMatchObject({ code: 'conflict', message: EMPTY })
      expect(readdirSync(place)).toEqual([])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
    })

    it('takes only a token it gave, to the partner it gave it to, and forgets it after half an hour', async () => {
      expect(await refusal('partner', 'fileLocation.connect', { token: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f' })).toMatchObject({ code: 'invalid', field: 'token' })
      // Another partner's token: the seeded manager is made a partner for this.
      const { token: pats } = await ask()
      db.prepare("UPDATE users SET role = 'partner' WHERE id = 2").run()
      expect(await refusal('manager', 'fileLocation.connect', { token: pats })).toMatchObject({ code: 'invalid', field: 'token' })
      // A token given more than half an hour ago.
      clock = () => new Date(Date.now() - CONFIRM_FOLDER_MS - 60_000)
      const { token: old } = await ask()
      clock = () => new Date()
      expect(await refusal('partner', 'fileLocation.connect', { token: old })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(readdirSync(place)).toEqual([CLIENT_FOLDER])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(audits()).toEqual([])
    })

    it('does not take a token that was given for choosing the place', async () => {
      // With no place yet, a partner chooses this folder, which has things in it, and is asked about it.
      db.prepare(`DELETE FROM settings WHERE "group" = 'files'`).run()
      const question = await as('partner').ok('fileLocation.choose', undefined)
      if (!question || !('confirm' in question)) throw new Error('The folder was not asked about.')
      // The place is chosen meanwhile; that token was for choosing, not for connecting.
      recordPracticeLocation(db, OURS, 1, CHOSEN_AT)
      expect(await refusal('partner', 'fileLocation.connect', { token: question.token })).toMatchObject({ code: 'invalid', field: 'token' })
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
    })

    it('takes the marker away again when this PC’s path can’t be written, and records nothing', async () => {
      const { token } = await ask()
      writeFileSync(pcLocationsFile(pcFolder), JSON.stringify({ version: 2 }))
      const refused = await refusal('partner', 'fileLocation.connect', { token })
      expect(refused.code).toBe('conflict')
      expect(refused.message).toMatch(/newer version of AETERNA CRM/)
      expect(readdirSync(place)).toEqual([CLIENT_FOLDER])
      expect(audits()).toEqual([])
    })
  })

  describe('an empty folder, when the client folders are lost', () => {
    const AT = '2026-12-01T09:00:00.000Z'
    let folderId: number
    beforeEach(() => {
      rmSync(place, { recursive: true })
      mkdirSync(place)
      const clientId = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
      folderId = Number(db.prepare("INSERT INTO file_folders (kind, client_id, folder_name, made_at, seen_at, missing_since) VALUES ('client', ?, ?, ?, ?, ?)").run(clientId, CLIENT_FOLDER, AT, AT, AT).lastInsertRowid)
      db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, 'Tax/Return.pdf', 'Return.pdf', 5, 'missing', ?)").run(folderId, AT)
    })
    const ask = async (): Promise<FileLocationToConfirm> => (await as('partner').ok('fileLocation.connect', undefined)) as FileLocationToConfirm
    const folderRow = (): unknown => db.prepare('SELECT folder_name, made_at, seen_at, missing_since FROM file_folders WHERE id = ?').get(folderId)
    const LOST = { folder_name: CLIENT_FOLDER, made_at: AT, seen_at: AT, missing_since: AT }

    it('is asked about, in words that say what starting again there does, and nothing is written', async () => {
      const { confirm, token, message } = await ask()
      expect(confirm).toBe('own')
      expect(token).toMatch(/^[0-9a-f-]{36}$/)
      expect(message).toBe(
        'That folder is empty, so it isn’t where the practice’s client folders are. If they still exist, choose the folder that holds them. ' +
          'If they are lost, AETERNA CRM can start them again here: every client gets a new folder, and a partner can put the files back from a backup in Settings → Backups. ' +
          'Every other PC must then be connected to this folder too.'
      )
      expect(readdirSync(place)).toEqual([])
      expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
      expect(folderRow()).toEqual(LOST)
      expect(audits()).toEqual([])
    })

    it('becomes the place on a partner’s word: marked, connected, audited, and every client’s folder is made anew by the next pass', async () => {
      const { token } = await ask()
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready', path: place })
      expect(asked).toBe(1)
      expect(markerOf(place)).toEqual({ version: 1, id: OURS })
      expect(practiceLocation(db)).toMatchObject({ id: OURS })
      expect(folderRow()).toEqual({ folder_name: CLIENT_FOLDER, made_at: null, seen_at: null, missing_since: null })
      expect(audits()).toHaveLength(1)
      expect(audits()[0]).toMatchObject({ action: 'files.location.startAgain', entity: 'file_location', entity_id: OURS, summary: 'Started the practice’s client folders again in an empty folder' })
      expect(JSON.parse(audits()[0]?.after_json ?? 'null')).toEqual({ id: OURS, pc: hostname() || 'this PC' })
      expect(ipc.log.lines.join('\n')).toContain('The client folders were started again in an empty folder')
      for (const secret of [scratch, 'made-up place', 'this-pc']) expect(everythingWritten()).not.toContain(secret)
      await makeFolders(db, place, new Date())
      expect(readdirSync(place).sort()).toEqual([MARKER_FILE, CLIENT_FOLDER])
      expect(folderRow()).toMatchObject({ missing_since: null, made_at: expect.any(String) })
      // The record of a file that was there is kept, for the file a backup puts back.
      expect(db.prepare('SELECT state FROM client_files').pluck().all()).toEqual(['missing'])
    })

    it('is not taken on that word once something is in it', async () => {
      const { token } = await ask()
      mkdirSync(join(place, 'Somebody’s holiday photos'))
      expect(await refusal('partner', 'fileLocation.connect', { token })).toMatchObject({ code: 'invalid', field: 'token', message: 'Choose the folder again.' })
      expect(existsSync(markerFile(place))).toBe(false)
      expect(folderRow()).toEqual(LOST)
    })

    it('is simply connected when the practice’s marker is there by the time the answer comes', async () => {
      const { token } = await ask()
      await writeMarker(place, OURS)
      expect(await as('partner').ok('fileLocation.connect', { token })).toMatchObject({ state: 'ready' })
      expect(audits().map((a) => a.action)).toEqual(['files.location.connect'])
      expect(folderRow()).toEqual(LOST)
    })

    it('leaves the folders’ records and the marker as they were when this PC’s path can’t be written', async () => {
      const { token } = await ask()
      writeFileSync(join(scratch, 'not a folder'), '')
      setDataPaths(dataPathsFor(dataRoot, undefined, { pcFolder: join(scratch, 'not a folder', 'pc') }))
      expect(await as('partner').call('fileLocation.connect', { token })).toMatchObject({ ok: false })
      expect(existsSync(markerFile(place))).toBe(false)
      expect(folderRow()).toEqual(LOST)
      expect(audits()).toEqual([])
    })
  })

  it('records nothing and leaves the marker alone when this PC’s path can’t be written', async () => {
    writeFileSync(pcLocationsFile(pcFolder), JSON.stringify({ version: 2 }))
    expect((await refusal('manager', 'fileLocation.connect')).message).toMatch(/newer version of AETERNA CRM/)
    expect(markerOf(place)).toEqual({ version: 1, id: OURS })
    expect(audits()).toEqual([])
    expect(await as('manager').ok('fileLocation.get', undefined)).toMatchObject({ state: 'unconnected', newerFile: true })
  })

  it('leaves this PC unconnected when the record can’t be written', async () => {
    db.exec(`CREATE TRIGGER refuse_audit BEFORE INSERT ON audit_log WHEN NEW.action LIKE 'files.%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END;`)
    expect(await as('manager').call('fileLocation.connect', undefined)).toMatchObject({ ok: false, error: { code: 'internal' } })
    expect(readPcPath(pcFolder, OURS)).toEqual({ state: 'none' })
  })
})

describe('fileLocation.open', () => {
  const connect = async (): Promise<void> => {
    await as('manager').ok('fileLocation.connect', undefined)
  }

  it.each(['manager', 'partner'] as const)('opens the place’s own folder for a %s', async (role) => {
    await connect()
    expect(await as(role).ok('fileLocation.open', undefined)).toEqual({ opened: true })
    expect(opened).toEqual([place])
  })

  it('is refused to staff and to a signed-out caller, and opens nothing', async () => {
    await connect()
    ipc.signOut()
    expect(await ipc.call('fileLocation.open', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    const refused = await refusal('staff', 'fileLocation.open')
    expect(refused.code).toBe('forbidden')
    expect(refused.message).toBe('Only a manager or a partner can open the client folders.')
    expect(opened).toEqual([])
  })

  it('answers unavailable while client folders are switched off', async () => {
    await connect()
    setFilesSwitches({ clientFolders: false })
    expect(await refusal('partner', 'fileLocation.open')).toMatchObject({ code: 'unavailable' })
    expect(opened).toEqual([])
  })

  it('opens the folder this PC is connected to, whatever a screen sends with the call', async () => {
    await connect()
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    for (const req of [elsewhere, { path: elsewhere }, [elsewhere]]) {
      const r = await as('manager').call('fileLocation.open', req as never)
      if (r.ok) expect(opened.every((path) => path === place)).toBe(true)
      else expect(r.error.code).toBe('invalid')
    }
    expect(opened).not.toContain(elsewhere)
  })

  it.each([
    ['no place has been chosen', (): void => void db.prepare(`DELETE FROM settings WHERE "group" = 'files'`).run()],
    ['this PC isn’t connected to it', (): void => undefined],
    ['the folder can’t be reached', (): void => writePcPath(pcFolder, OURS, join(scratch, 'unplugged drive'))],
    [
      'the folder isn’t the practice’s',
      (): void => {
        writePcPath(pcFolder, OURS, place)
        rmSync(markerFile(place))
      }
    ]
  ])('is refused, and opens nothing, while %s', async (_what, arrange) => {
    arrange()
    const refused = await refusal('partner', 'fileLocation.open')
    expect(refused).toMatchObject({ code: 'conflict', message: 'The client folders can’t be opened from this PC just now. Settings → Client folders says why.' })
    expect(opened).toEqual([])
  })

  it('says so in its own words when the system can’t open the folder, and passes on nothing the system said', async () => {
    await connect()
    openProblem = `Failed to open ${place}`
    const refused = await refusal('manager', 'fileLocation.open')
    expect(refused).toMatchObject({ code: 'unavailable', message: 'The client folders couldn’t be opened in a window on this PC.' })
    expect(ipc.log.lines.join('\n')).not.toContain(place)
  })
})
