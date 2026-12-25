/**
 * P11.12 and P11.13: the client-folders place and this PC's own path to it
 * (src/main/files/location.ts; 08 §5.1): the setting that says a place has
 * been chosen, the marker at the place's root, this PC's file in this PC's
 * folder, where things stand on this PC, and which folders may be the place.
 * Made-up folders only.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SyncProbe } from '@main/app/sync-folders'
import type { Db } from '@main/db/connection'
import { getSetting } from '@main/db/settings'
import {
  checkLocation,
  LOCATION_SETTING,
  type LocationCheckOptions,
  locationState,
  MARKER_FILE,
  markerFile,
  newLocationId,
  PC_LOCATIONS_FILE,
  pcLocationsFile,
  practiceLocation,
  readMarker,
  readPcPath,
  recordPracticeLocation,
  writeMarker,
  writePcPath
} from '@main/files/location'
import { createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-25T10:15:30.250Z')
const OTHER_ID = 'f'.repeat(32)

let scratch: string
let db: Db
/** This PC's folder, the practice's place, and a folder that is somebody else's. */
let pcFolder: string
let place: string
let elsewhere: string

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-location-'))
  pcFolder = join(scratch, 'this-pc')
  place = join(scratch, 'made-up place')
  elsewhere = join(scratch, 'Somewhere else')
  for (const dir of [pcFolder, place, elsewhere]) mkdirSync(dir)
  db = createTestDb().db
})
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

/** Everything the database holds as text, to look for a path in. */
function everyTextIn(d: Db): string {
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").pluck().all() as string[]
  return tables.map((t) => JSON.stringify(d.prepare(`SELECT * FROM "${t}"`).all())).join('\n')
}

describe('the practice’s place in the database', () => {
  it('is none until one is chosen', () => {
    expect(practiceLocation(db)).toBeNull()
  })

  it('is an id, when it was chosen and by whom, and never a path', () => {
    const id = newLocationId()
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(newLocationId()).not.toBe(id)
    expect(recordPracticeLocation(db, id, 1, NOW)).toEqual({ id, chosenAt: NOW.toISOString(), chosenBy: 1 })
    expect(practiceLocation(db)).toEqual({ id, chosenAt: NOW.toISOString(), chosenBy: 1 })
    expect(Object.keys(getSetting<object>(db, LOCATION_SETTING.group, LOCATION_SETTING.key) ?? {}).sort()).toEqual(['chosenAt', 'chosenBy', 'id'])
  })

  it('refuses an id that is not one', () => {
    for (const bad of ['', 'abc', 'G'.repeat(32), 'A'.repeat(32), `${'a'.repeat(32)}0`]) expect(() => recordPracticeLocation(db, bad, 1, NOW), bad).toThrow(/32 hex characters/)
    expect(practiceLocation(db)).toBeNull()
  })

  it('reads a setting that is not a place as none', () => {
    const set = (value: unknown): void => {
      db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?) ON CONFLICT ("group", key) DO UPDATE SET value = excluded.value').run(LOCATION_SETTING.group, LOCATION_SETTING.key, JSON.stringify(value))
    }
    for (const value of [null, 'a path', 7, [], {}, { id: 'not-an-id' }, { id: 42 }]) {
      set(value)
      expect(practiceLocation(db), JSON.stringify(value)).toBeNull()
    }
    set({ id: OTHER_ID })
    expect(practiceLocation(db)).toEqual({ id: OTHER_ID, chosenAt: '', chosenBy: null })
  })
})

describe('the marker at the place’s root', () => {
  it('holds the version and the id, and nothing else about the practice', async () => {
    const id = newLocationId()
    await writeMarker(place, id)
    expect(markerFile(place)).toBe(join(place, MARKER_FILE))
    expect(JSON.parse(readFileSync(markerFile(place), 'utf8'))).toEqual({ version: 1, id })
    expect(readdirSync(place)).toEqual([MARKER_FILE])
    expect(await readMarker(place)).toEqual({ state: 'ok', id })
  })

  it('is missing in a folder that has none, and unreachable where there is no folder', async () => {
    expect(await readMarker(place)).toEqual({ state: 'missing' })
    expect(await readMarker(join(scratch, 'unplugged drive'))).toEqual({ state: 'unreachable' })
    writeFileSync(join(scratch, 'a file'), 'not a folder')
    expect(await readMarker(join(scratch, 'a file'))).toEqual({ state: 'unreachable' })
  })

  it.each([
    ['not JSON', 'client folders live here'],
    ['a list', '[1, 2]'],
    ['a word', '"marker"'],
    ['nothing', 'null'],
    ['no version', JSON.stringify({ id: OTHER_ID })],
    ['a version that is not a whole number from 1', JSON.stringify({ version: 0, id: OTHER_ID })],
    ['a version written as text', JSON.stringify({ version: '1', id: OTHER_ID })],
    ['no id', JSON.stringify({ version: 1 })],
    ['an id that is not one', JSON.stringify({ version: 1, id: '../../somewhere' })],
    ['far too large to be a marker', JSON.stringify({ version: 1, id: OTHER_ID, padding: 'x'.repeat(5000) })]
  ])('is damaged when it is %s', async (_what, text) => {
    writeFileSync(markerFile(place), text)
    expect(await readMarker(place)).toEqual({ state: 'damaged' })
  })

  it('is damaged when a folder stands where the marker should be', async () => {
    mkdirSync(markerFile(place))
    expect(await readMarker(place)).toEqual({ state: 'damaged' })
  })

  it('is from a newer version when its version is higher, and is then never rewritten', async () => {
    const newer = JSON.stringify({ version: 2, id: OTHER_ID, somethingNew: true })
    writeFileSync(markerFile(place), newer)
    expect(await readMarker(place)).toEqual({ state: 'newer' })
    await expect(writeMarker(place, newLocationId())).rejects.toThrow(/newer version of AETERNA CRM/)
    expect(readFileSync(markerFile(place), 'utf8')).toBe(newer)
  })

  it('is not written where the folder can’t be reached, or with an id that is not one', async () => {
    await expect(writeMarker(join(scratch, 'unplugged drive'), newLocationId())).rejects.toThrow(/can’t be reached/)
    expect(existsSync(join(scratch, 'unplugged drive'))).toBe(false)
    await expect(writeMarker(place, 'nope')).rejects.toThrow(/32 hex characters/)
    expect(readdirSync(place)).toEqual([])
  })

  it('replaces a marker of this version, whole, leaving no working file behind', async () => {
    await writeMarker(place, OTHER_ID)
    const id = newLocationId()
    await writeMarker(place, id)
    expect(await readMarker(place)).toEqual({ state: 'ok', id })
    expect(readdirSync(place)).toEqual([MARKER_FILE])
  })
})

describe('this PC’s own path to the place', () => {
  it('is none until this PC is connected, and for a PC with no folder of its own', () => {
    const id = newLocationId()
    expect(readPcPath(pcFolder, id)).toEqual({ state: 'none' })
    expect(readPcPath(undefined, id)).toEqual({ state: 'none' })
    expect(() => writePcPath(undefined, id, place)).toThrow(/no folder of its own/)
  })

  it('is kept in this PC’s folder, by the place’s id', () => {
    const id = newLocationId()
    writePcPath(pcFolder, id, place)
    expect(pcLocationsFile(pcFolder)).toBe(join(pcFolder, PC_LOCATIONS_FILE))
    expect(JSON.parse(readFileSync(pcLocationsFile(pcFolder), 'utf8'))).toEqual({ version: 1, locations: { [id]: place } })
    expect(readPcPath(pcFolder, id)).toEqual({ state: 'ok', path: place })
    expect(readdirSync(pcFolder)).toEqual([PC_LOCATIONS_FILE])
  })

  it('keeps this PC’s paths to other practices’ places, and replaces its own', () => {
    const id = newLocationId()
    writePcPath(pcFolder, OTHER_ID, elsewhere)
    writePcPath(pcFolder, id, place)
    writePcPath(pcFolder, id, join(scratch, 'Moved'))
    expect(readPcPath(pcFolder, OTHER_ID)).toEqual({ state: 'ok', path: elsewhere })
    expect(readPcPath(pcFolder, id)).toEqual({ state: 'ok', path: join(scratch, 'Moved') })
  })

  it('makes this PC’s folder if it is not there yet', () => {
    const fresh = join(scratch, 'new-pc', 'AETERNA CRM')
    writePcPath(fresh, OTHER_ID, place)
    expect(readPcPath(fresh, OTHER_ID)).toEqual({ state: 'ok', path: place })
  })

  it('refuses a file a newer version wrote, and leaves it as it is', () => {
    const newer = JSON.stringify({ version: 2, places: [{ id: OTHER_ID, at: place }] })
    writeFileSync(pcLocationsFile(pcFolder), newer)
    expect(readPcPath(pcFolder, OTHER_ID)).toEqual({ state: 'newer' })
    expect(() => writePcPath(pcFolder, OTHER_ID, place)).toThrow(/newer version of AETERNA CRM/)
    expect(readFileSync(pcLocationsFile(pcFolder), 'utf8')).toBe(newer)
  })

  it('sets a file that is not this file aside, never deleting it, and starts again', () => {
    writeFileSync(pcLocationsFile(pcFolder), 'not JSON at all')
    expect(readPcPath(pcFolder, OTHER_ID)).toEqual({ state: 'none' })
    writePcPath(pcFolder, OTHER_ID, place, NOW)
    const names = readdirSync(pcFolder).sort()
    expect(names).toEqual([PC_LOCATIONS_FILE, `${PC_LOCATIONS_FILE}.set-aside-2026-12-25T10-15-30-250Z`])
    expect(readFileSync(join(pcFolder, names[1] ?? ''), 'utf8')).toBe('not JSON at all')
    expect(readPcPath(pcFolder, OTHER_ID)).toEqual({ state: 'ok', path: place })
  })

  it('passes over an entry that is not an id and a path', () => {
    writeFileSync(pcLocationsFile(pcFolder), JSON.stringify({ version: 1, locations: { [OTHER_ID]: place, nonsense: '/x', ['a'.repeat(32)]: 7, ['b'.repeat(32)]: '  ' } }))
    expect(readPcPath(pcFolder, OTHER_ID)).toEqual({ state: 'ok', path: place })
    expect(readPcPath(pcFolder, 'a'.repeat(32))).toEqual({ state: 'none' })
    expect(readPcPath(pcFolder, 'b'.repeat(32))).toEqual({ state: 'none' })
    writePcPath(pcFolder, 'c'.repeat(32), elsewhere)
    expect(JSON.parse(readFileSync(pcLocationsFile(pcFolder), 'utf8'))).toEqual({ version: 1, locations: { [OTHER_ID]: place, ['c'.repeat(32)]: elsewhere } })
  })

  it('refuses a blank path or an id that is not one', () => {
    expect(() => writePcPath(pcFolder, OTHER_ID, '  ')).toThrow()
    expect(() => writePcPath(pcFolder, 'nope', place)).toThrow()
    expect(existsSync(pcLocationsFile(pcFolder))).toBe(false)
  })
})

describe('where the place stands on this PC', () => {
  const paths = (): { pcFolder: string } => ({ pcFolder })

  it('is unset while no place has been chosen, whatever this PC’s file says', async () => {
    writePcPath(pcFolder, OTHER_ID, place)
    expect(await locationState(db, paths())).toEqual({ state: 'unset' })
  })

  it('is unconnected while this PC has no path to it', async () => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    expect(await locationState(db, paths())).toEqual({ state: 'unconnected', id, newerFile: false })
    // A path to another practice's place is no path to this one.
    writePcPath(pcFolder, OTHER_ID, elsewhere)
    expect(await locationState(db, paths())).toEqual({ state: 'unconnected', id, newerFile: false })
    // Nor is there one where the paths were built without this PC's folder.
    expect(await locationState(db, {})).toEqual({ state: 'unconnected', id, newerFile: false })
  })

  it('says so when this PC’s file was written by a newer version', async () => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    writeFileSync(pcLocationsFile(pcFolder), JSON.stringify({ version: 3 }))
    expect(await locationState(db, paths())).toEqual({ state: 'unconnected', id, newerFile: true })
  })

  it('is unreachable while this PC’s path can’t be read', async () => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    const gone = join(scratch, 'unplugged drive', 'Client folders')
    writePcPath(pcFolder, id, gone)
    expect(await locationState(db, paths())).toEqual({ state: 'unreachable', id, path: gone })
  })

  it.each([
    ['has no marker', 'no_marker', null],
    ['has a damaged marker', 'damaged_marker', '{ "version": 1, '],
    ['has a newer version’s marker', 'newer_marker', JSON.stringify({ version: 9, id: OTHER_ID })],
    ['is another practice’s place', 'other_practice', JSON.stringify({ version: 1, id: OTHER_ID })]
  ] as const)('is a mismatch when the folder there %s', async (_what, reason, marker) => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    writePcPath(pcFolder, id, place)
    if (marker !== null) writeFileSync(markerFile(place), marker)
    expect(await locationState(db, paths())).toEqual({ state: 'mismatch', id, path: place, reason })
  })

  it('is ready when the folder is there and its marker is the practice’s', async () => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    await writeMarker(place, id)
    writePcPath(pcFolder, id, place)
    expect(await locationState(db, paths())).toEqual({ state: 'ready', id, path: place })
  })

  it('never puts a path in the database', async () => {
    const { id } = recordPracticeLocation(db, newLocationId(), 1, NOW)
    await writeMarker(place, id)
    writePcPath(pcFolder, id, place)
    await locationState(db, paths())
    const text = everyTextIn(db)
    for (const secret of [scratch, 'made-up place', 'this-pc']) expect(text).not.toContain(secret)
    expect(text).toContain(id)
  })
})

describe('what may be the client-folders place', () => {
  /** The app's data folder, and a home folder where a sync program keeps a folder. */
  let dataRoot: string
  let home: string
  const paths = (): { root: string; pcFolder: string } => ({ root: dataRoot, pcFolder })
  /** A PC with no sync program but the ones this test puts under `home`. */
  const probe = (): SyncProbe => ({
    platform: process.platform,
    home,
    env: {},
    realPath: (path) => {
      try {
        return realpathSync.native(path)
      } catch {
        return null
      }
    },
    readText: () => null,
    registryRoots: () => []
  })
  const check = (folder: string, options: LocationCheckOptions = {}) => checkLocation(folder, paths(), { syncProbe: probe(), ...options })

  beforeEach(() => {
    dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
    home = join(scratch, 'home')
    mkdirSync(join(dataRoot, 'documents'), { recursive: true })
    mkdirSync(home)
  })

  it('allows an empty folder, and gives its real path', async () => {
    expect(await check(place)).toEqual({ ok: true, path: realpathSync.native(place), marker: 'none', empty: true })
  })

  it('counts a folder that holds only what the system keeps there as empty', async () => {
    for (const name of ['.DS_Store', 'Thumbs.db', 'desktop.ini']) writeFileSync(join(place, name), '')
    for (const name of ['$RECYCLE.BIN', 'System Volume Information', '.Trashes']) mkdirSync(join(place, name))
    expect(await check(place)).toMatchObject({ ok: true, marker: 'none', empty: true })
  })

  it('follows a link to the folder it points at', async () => {
    const link = join(scratch, 'shortcut to clients')
    symlinkSync(place, link, 'dir')
    expect(await check(link)).toMatchObject({ ok: true, path: realpathSync.native(place) })
  })

  it('refuses a folder that isn’t there, and something that isn’t a folder', async () => {
    expect(await check(join(scratch, 'unplugged drive', 'Clients'))).toMatchObject({ ok: false, reason: 'not_there' })
    writeFileSync(join(scratch, 'a file.txt'), 'x')
    expect(await check(join(scratch, 'a file.txt'))).toMatchObject({ ok: false, reason: 'not_a_folder' })
    expect(await check(join(scratch, 'a file.txt', 'inside'))).toMatchObject({ ok: false, reason: 'not_a_folder' })
  })

  it('refuses the app’s data folder, anything inside it, and any folder that holds it', async () => {
    for (const folder of [dataRoot, join(dataRoot, 'documents'), join(scratch, 'AppData'), scratch]) {
      expect(await check(folder), folder).toMatchObject({ ok: false, reason: 'data_folder' })
    }
    // A link into the data folder is the data folder.
    const link = join(scratch, 'innocent name')
    symlinkSync(join(dataRoot, 'documents'), link, 'dir')
    expect(await check(link)).toMatchObject({ ok: false, reason: 'data_folder' })
  })

  it('refuses this PC’s folder, and anything inside it', async () => {
    mkdirSync(join(pcFolder, 'keys'))
    for (const folder of [pcFolder, join(pcFolder, 'keys')]) expect(await check(folder), folder).toMatchObject({ ok: false, reason: 'pc_folder' })
  })

  it('refuses a folder a sync program keeps, and names the program', async () => {
    const synced = join(home, 'Dropbox', 'Clients')
    mkdirSync(synced, { recursive: true })
    const refused = await check(synced)
    expect(refused).toMatchObject({ ok: false, reason: 'sync_folder', program: 'Dropbox' })
    expect(refused.ok ? '' : refused.message).toMatch(/kept by Dropbox/)
    // A folder beside it, under the same home folder, is not the sync program's.
    mkdirSync(join(home, 'Clients'))
    expect(await check(join(home, 'Clients'))).toMatchObject({ ok: true })
  })

  it('refuses a folder this account can’t write to', async () => {
    const refused = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    expect(await check(place, { writable: () => Promise.reject(refused) })).toMatchObject({ ok: false, reason: 'read_only' })
    expect(await check(place, { writable: () => Promise.resolve() })).toMatchObject({ ok: true })
  })

  // An administrator's account may write anywhere, and Windows keeps permissions elsewhere, so the system's own answer is asked only where it can refuse.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('asks the system itself whether the folder can be written to', async () => {
    chmodSync(place, 0o555)
    try {
      expect(await check(place)).toMatchObject({ ok: false, reason: 'read_only' })
    } finally {
      chmodSync(place, 0o755)
    }
  })

  it('counts a folder that doesn’t answer in time as unreachable, not as read-only', async () => {
    const never = (): Promise<void> => new Promise(() => undefined)
    expect(await check(place, { writable: never, limitMs: 50 })).toMatchObject({ ok: false, reason: 'unreachable' })
  })

  it('refuses a folder set up by a newer version, and another practice’s place', async () => {
    writeFileSync(markerFile(place), JSON.stringify({ version: 2, id: OTHER_ID }))
    expect(await check(place, { practiceId: OTHER_ID })).toMatchObject({ ok: false, reason: 'newer_version' })
    writeFileSync(markerFile(place), JSON.stringify({ version: 1, id: OTHER_ID }))
    expect(await check(place)).toMatchObject({ ok: false, reason: 'other_practice' })
    expect(await check(place, { practiceId: null })).toMatchObject({ ok: false, reason: 'other_practice' })
    expect(await check(place, { practiceId: 'a'.repeat(32) })).toMatchObject({ ok: false, reason: 'other_practice' })
    expect(await check(place, { practiceId: 'a'.repeat(32), confirmedOwn: true })).toMatchObject({ ok: false, reason: 'other_practice' })
  })

  it('allows the practice’s own place, whatever it holds', async () => {
    const id = newLocationId()
    await writeMarker(place, id)
    expect(await check(place, { practiceId: id })).toEqual({ ok: true, path: realpathSync.native(place), marker: 'ours', empty: true })
    mkdirSync(join(place, 'CL0042 Harbour Bakery Ltd'))
    expect(await check(place, { practiceId: id })).toEqual({ ok: true, path: realpathSync.native(place), marker: 'ours', empty: false })
  })

  it('refuses a folder with things in it and no marker of the practice, until the person confirms they are its own', async () => {
    mkdirSync(join(place, 'CL0042 Harbour Bakery Ltd'))
    expect(await check(place)).toMatchObject({ ok: false, reason: 'not_empty' })
    expect(await check(place, { confirmedOwn: false })).toMatchObject({ ok: false, reason: 'not_empty' })
    expect(await check(place, { confirmedOwn: true })).toEqual({ ok: true, path: realpathSync.native(place), marker: 'none', empty: false })
    // A damaged marker is no marker: the same question is asked.
    writeFileSync(markerFile(place), 'not a marker')
    expect(await check(place)).toMatchObject({ ok: false, reason: 'not_empty' })
    expect(await check(place, { confirmedOwn: true })).toMatchObject({ ok: true, marker: 'none' })
  })

  it('refuses in the order the rules are given, and writes nothing', async () => {
    // The data folder, read-only and not empty: the data folder is why.
    expect(await check(join(dataRoot, 'documents'))).toMatchObject({ reason: 'data_folder' })
    // A sync program's folder with another practice's marker: the sync program is why.
    const synced = join(home, 'Dropbox')
    mkdirSync(synced)
    writeFileSync(markerFile(synced), JSON.stringify({ version: 1, id: OTHER_ID }))
    expect(await check(synced)).toMatchObject({ reason: 'sync_folder' })
    // Nothing was made anywhere.
    expect(readdirSync(place)).toEqual([])
    expect(readdirSync(pcFolder)).toEqual([])
    expect(readdirSync(dataRoot)).toEqual(['documents'])
  })

  it('gives each refusal its own sentence', async () => {
    mkdirSync(join(place, 'something'))
    writeFileSync(markerFile(elsewhere), JSON.stringify({ version: 1, id: OTHER_ID }))
    const answers = [
      await check(join(scratch, 'gone')),
      await check(dataRoot),
      await check(pcFolder),
      await check(place),
      await check(elsewhere)
    ]
    const messages = answers.map((a) => (a.ok ? '' : a.message))
    expect(messages.every((m) => m.length > 20)).toBe(true)
    expect(new Set(messages).size).toBe(messages.length)
    for (const m of messages) expect(m).not.toContain(scratch)
  })
})
