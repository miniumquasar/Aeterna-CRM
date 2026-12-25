/**
 * P11.12: the client-folders place and this PC's own path to it
 * (src/main/files/location.ts; 08 §5.1): the setting that says a place has
 * been chosen, the marker at the place's root, this PC's file in this PC's
 * folder, and where things stand on this PC. Made-up folders only.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { getSetting } from '@main/db/settings'
import {
  LOCATION_SETTING,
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
