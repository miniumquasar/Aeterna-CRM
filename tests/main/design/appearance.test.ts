/**
 * Appearance is saved for the person using this PC (the OS user), applies
 * before anyone signs in and after the licence lapses, stays out of the
 * audit log, refuses choices that don't exist, and gives the window the
 * saved theme's colours so start-up never flashes. The theme job follows
 * Windows from the appearance last read while the database can't be read
 * (07 §53.6), without touching a closed one. On a Mac, appearance.get also
 * carries the Mac's Differentiate without colour setting; on Windows its
 * answer is exactly as before (P9.74d).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APPEARANCE, type AppearancePrefs } from '@shared/theme/appearance'
import { PALETTES } from '@shared/theme/palettes'
import { createMemoryLogger } from '@main/app/logger'
import type * as Window from '@main/app/window'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { createDatabaseGate } from '@main/db/gate'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { macAppearance, registerAppearanceHandlers } from '@main/ipc/appearance'
import { clearHandlers } from '@main/ipc/registry'
import { clearJobs, startJobs } from '@main/jobs'
import { APPEARANCE_GROUP, readAppearance, saveAppearance, windowColours, type WindowColours } from '@main/preferences/appearance'
import { createTestDb } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'

/**
 * Windows' light or dark setting: `switchTo` changes it and fires 'updated', as nativeTheme does.
 * `shouldDifferentiateWithoutColor` is the Mac's Accessibility setting, which Electron reports on darwin only.
 */
const theme = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const fake = {
    shouldUseDarkColors: false,
    shouldDifferentiateWithoutColor: false as boolean | undefined,
    listeners,
    on(event: string, listener: () => void) {
      if (event === 'updated') listeners.add(listener)
    },
    off(event: string, listener: () => void) {
      if (event === 'updated') listeners.delete(listener)
    },
    switchTo(dark: boolean) {
      fake.shouldUseDarkColors = dark
      for (const listener of [...listeners]) listener()
    }
  }
  return fake
})
/** Each recolouring of the window, in order. */
const painted = vi.hoisted(() => [] as WindowColours[])

vi.mock('electron', () => ({ nativeTheme: theme }))
vi.mock('@main/app/window', async (importOriginal) => ({
  ...(await importOriginal<typeof Window>()),
  applyWindowTheme: (colours: WindowColours) => void painted.push(colours)
}))

/** A migrated database behind a gate of its own, so a test can close it; `touched` lists every touch while closed. */
function closableDb(): { db: Db; close(): void; touched: string[]; end(): void } {
  const connection = openMemoryDatabase()
  migrate(connection, MIGRATIONS)
  const gate = createDatabaseGate()
  gate.attach(connection)
  const touched: string[] = []
  // A touch while closed would open the file (07 §53.11); this opener only records it.
  gate.setOpener((member) => void touched.push(member))
  return { db: gate.handle, close: () => void gate.detach(), touched, end: () => connection.close() }
}

describe('appearance preferences', () => {
  it('start at the defaults and keep each OS user’s own choice', () => {
    const { db } = createTestDb()
    expect(readAppearance(db, 'ann')).toEqual(DEFAULT_APPEARANCE)
    saveAppearance(db, { mode: 'night', palette: 'onyx', density: 'compact' }, 'ann')
    saveAppearance(db, { palette: 'petrol' }, 'bob')
    expect(readAppearance(db, 'ann')).toEqual({ ...DEFAULT_APPEARANCE, mode: 'night', palette: 'onyx', density: 'compact' })
    expect(readAppearance(db, 'bob')).toEqual({ ...DEFAULT_APPEARANCE, palette: 'petrol' })
    // A later change keeps what was saved before.
    saveAppearance(db, { effects: 'lite' }, 'ann')
    expect(readAppearance(db, 'ann')).toMatchObject({ mode: 'night', palette: 'onyx', density: 'compact', effects: 'lite' })
  })

  it('read a damaged or older saved value as the nearest valid one', () => {
    const { db } = createTestDb()
    db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?)').run(APPEARANCE_GROUP, 'old', JSON.stringify({ mode: 'day', palette: 'graphite', effects: 'full', reduceMotion: true }))
    expect(readAppearance(db, 'old')).toEqual({ ...DEFAULT_APPEARANCE, mode: 'day', palette: 'graphite', effects: 'full', reduceMotion: true })
    db.prepare('INSERT INTO settings ("group", key, value) VALUES (?, ?, ?)').run(APPEARANCE_GROUP, 'odd', JSON.stringify('neon'))
    expect(readAppearance(db, 'odd')).toEqual(DEFAULT_APPEARANCE)
  })

  it('colour the window with the saved theme: Day, Night, or what Windows is using', () => {
    const night = PALETTES.sapphire.night
    const day = PALETTES.sapphire.day
    expect(windowColours({ ...DEFAULT_APPEARANCE, palette: 'sapphire', mode: 'night' }, false)).toEqual({ background: night.backdropVia, symbol: night.text })
    expect(windowColours({ ...DEFAULT_APPEARANCE, palette: 'sapphire', mode: 'day' }, true)).toEqual({ background: day.backdropVia, symbol: day.text })
    expect(windowColours({ ...DEFAULT_APPEARANCE, palette: 'sapphire', mode: 'auto' }, true).background).toBe(night.backdropVia)
    expect(windowColours({ ...DEFAULT_APPEARANCE, palette: 'sapphire', mode: 'auto' }, false).background).toBe(day.backdropVia)
    expect(windowColours(DEFAULT_APPEARANCE, false).background).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('appearance channels', () => {
  it('work signed out, save only what is sent, and stay out of the audit log', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    expect(await ipc.ok('appearance.get', undefined)).toEqual(DEFAULT_APPEARANCE)
    expect(await ipc.ok('appearance.set', { palette: 'aubergine', density: 'compact' })).toEqual({ ...DEFAULT_APPEARANCE, palette: 'aubergine', density: 'compact' })
    expect(await ipc.ok('appearance.set', { reduceTransparency: true })).toMatchObject({ palette: 'aubergine', density: 'compact', reduceTransparency: true })
    expect(await ipc.ok('appearance.get', undefined)).toMatchObject({ palette: 'aubergine', density: 'compact', reduceTransparency: true })
    expect(ipc.auditCount()).toBe(0)
  })

  it('still save after the licence lapses', async () => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { readOnly: true })
    expect(await ipc.call('appearance.set', { mode: 'night' })).toMatchObject({ ok: true, data: { mode: 'night' } })
  })

  it.each([
    [{ mode: 'dusk' }, 'mode'],
    [{ palette: 'neon' }, 'palette'],
    [{ effects: 'ultra' }, 'effects'],
    [{ density: 'tiny' }, 'density'],
    [{ reduceMotion: 'yes' }, 'reduceMotion'],
    [{ reduceTransparency: 1 }, 'reduceTransparency']
  ] as const)('refuse %o, naming the field', async (patch, field) => {
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const result = await ipc.call('appearance.set', patch as never)
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid', field } })
    if (!result.ok) expect(result.error.message).toMatch(/^[A-Z].*\.$/)
    expect(await ipc.ok('appearance.get', undefined)).toEqual(DEFAULT_APPEARANCE)
  })
})

describe('the theme job', () => {
  beforeEach(() => {
    theme.shouldUseDarkColors = false
    // The channels above recolour the window too.
    painted.length = 0
  })
  afterEach(() => clearJobs())

  /** Registers only the appearance handlers and starts only the theme job, as start-up step 9 does. */
  function startThemeJob(db: Db) {
    clearHandlers()
    clearJobs()
    registerAppearanceHandlers()
    const ipc = createTestIpc(db, { register: false })
    const log = createMemoryLogger()
    const events: Array<{ event: string; payload: unknown }> = []
    expect(startJobs({ db, log, now: () => new Date(), emit: (event, payload) => void events.push({ event, payload }) })).toEqual(['appearance.osTheme'])
    return { ipc, log, events }
  }

  const colours = (prefs: Partial<AppearancePrefs>, dark: boolean): WindowColours => windowColours({ ...DEFAULT_APPEARANCE, ...prefs }, dark)

  it('with the database readable, tells the page and recolours from what is saved now, as today', () => {
    const { db } = createTestDb()
    const job = startThemeJob(db)
    saveAppearance(db, { palette: 'onyx' })
    theme.switchTo(true)
    // Saved straight to the table, past the handlers: the job reads it afresh at each change.
    saveAppearance(db, { palette: 'petrol', mode: 'auto' })
    theme.switchTo(false)
    expect(job.events).toEqual([
      { event: 'appearance.osChanged', payload: { dark: true } },
      { event: 'appearance.osChanged', payload: { dark: false } }
    ])
    expect(painted).toEqual([colours({ palette: 'onyx' }, true), colours({ palette: 'petrol' }, false)])
    expect(job.log.lines).toEqual([])
  })

  it('remembers what appearance.get read, and follows Windows from it while the database is closed', async () => {
    const file = closableDb()
    const job = startThemeJob(file.db)
    saveAppearance(file.db, { palette: 'aubergine', density: 'compact' })
    expect(await job.ipc.ok('appearance.get', undefined)).toMatchObject({ palette: 'aubergine' })
    file.close()
    expect(() => theme.switchTo(true)).not.toThrow()
    expect(job.events).toEqual([{ event: 'appearance.osChanged', payload: { dark: true } }])
    expect(painted).toEqual([colours({ palette: 'aubergine', density: 'compact' }, true)])
    expect(file.touched).toEqual([])
    expect(job.log.lines).toEqual([])
    file.end()
  })

  it('remembers what appearance.set saved', async () => {
    const file = closableDb()
    const job = startThemeJob(file.db)
    await job.ipc.ok('appearance.set', { palette: 'onyx', reduceMotion: true })
    painted.length = 0
    file.close()
    theme.switchTo(true)
    theme.switchTo(false)
    expect(job.events.map((e) => e.payload)).toEqual([{ dark: true }, { dark: false }])
    expect(painted).toEqual([colours({ palette: 'onyx', reduceMotion: true }, true), colours({ palette: 'onyx', reduceMotion: true }, false)])
    expect(file.touched).toEqual([])
    file.end()
  })

  it('remembers what the last change of theme read', async () => {
    const file = closableDb()
    const job = startThemeJob(file.db)
    await job.ipc.ok('appearance.get', undefined)
    // Changed past the handlers (another window, a restore): the next change reads it and keeps it.
    saveAppearance(file.db, { palette: 'petrol' })
    theme.switchTo(true)
    file.close()
    theme.switchTo(false)
    expect(painted).toEqual([colours({ palette: 'petrol' }, true), colours({ palette: 'petrol' }, false)])
    expect(file.touched).toEqual([])
    expect(job.log.lines).toEqual([])
    file.end()
  })

  it('stays on the remembered copy when a read fails, and logs nothing', async () => {
    const { db } = createTestDb()
    const job = startThemeJob(db)
    await job.ipc.ok('appearance.set', { palette: 'graphite' })
    painted.length = 0
    const prepare = vi.spyOn(db, 'prepare').mockImplementation(() => {
      throw new Error('disk I/O error')
    })
    expect(() => theme.switchTo(true)).not.toThrow()
    expect(prepare).toHaveBeenCalled()
    expect(job.events).toEqual([{ event: 'appearance.osChanged', payload: { dark: true } }])
    expect(painted).toEqual([colours({ palette: 'graphite' }, true)])
    expect(job.log.lines).toEqual([])
    // Readable again: back to what is saved.
    prepare.mockRestore()
    saveAppearance(db, { palette: 'petrol' })
    theme.switchTo(false)
    expect(painted.at(-1)).toEqual(colours({ palette: 'petrol' }, false))
  })

  it('uses the defaults when nothing has been read yet and the database is closed', () => {
    const file = closableDb()
    const job = startThemeJob(file.db)
    file.close()
    theme.switchTo(true)
    expect(job.events).toEqual([{ event: 'appearance.osChanged', payload: { dark: true } }])
    expect(painted).toEqual([colours({}, true)])
    expect(file.touched).toEqual([])
    file.end()
  })

  it('stops listening when the job stops', () => {
    const { db } = createTestDb()
    const job = startThemeJob(db)
    expect(theme.listeners.size).toBe(1)
    clearJobs()
    expect(theme.listeners.size).toBe(0)
    theme.switchTo(true)
    expect(job.events).toEqual([])
    expect(painted).toEqual([])
  })
})

describe('the Mac’s Differentiate without colour (P9.74d)', () => {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  const pretend = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { ...real, value: platform })
  beforeEach(() => {
    theme.shouldUseDarkColors = false
    theme.shouldDifferentiateWithoutColor = false
    painted.length = 0
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', real)
    theme.shouldDifferentiateWithoutColor = false
    clearJobs()
  })

  it.each(['win32', 'linux'] as const)('on %s, appearance.get answers exactly what it does today: the saved preferences, with no mac key', async (platform) => {
    pretend(platform)
    // Even with the setting reported on, nothing reaches the answer off a Mac.
    theme.shouldDifferentiateWithoutColor = true
    expect(macAppearance()).toBeUndefined()
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    const first = await ipc.ok('appearance.get', undefined)
    expect(first).toStrictEqual(DEFAULT_APPEARANCE)
    expect(Object.keys(first)).toEqual(Object.keys(DEFAULT_APPEARANCE))
    await ipc.ok('appearance.set', { palette: 'onyx', reduceMotion: true })
    const later = await ipc.ok('appearance.get', undefined)
    expect(later).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'onyx', reduceMotion: true })
    expect('mac' in later).toBe(false)
  })

  it('on a Mac, appearance.get adds the setting, read afresh at each call', async () => {
    pretend('darwin')
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    expect(await ipc.ok('appearance.get', undefined)).toStrictEqual({ ...DEFAULT_APPEARANCE, mac: { differentiateWithoutColor: false } })
    theme.shouldDifferentiateWithoutColor = true
    expect(await ipc.ok('appearance.get', undefined)).toStrictEqual({ ...DEFAULT_APPEARANCE, mac: { differentiateWithoutColor: true } })
    await ipc.ok('appearance.set', { palette: 'petrol' })
    expect(await ipc.ok('appearance.get', undefined)).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'petrol', mac: { differentiateWithoutColor: true } })
    theme.shouldDifferentiateWithoutColor = false
    expect(await ipc.ok('appearance.get', undefined)).toMatchObject({ mac: { differentiateWithoutColor: false } })
  })

  it('reads an Electron that doesn’t report the setting as off', () => {
    pretend('darwin')
    theme.shouldDifferentiateWithoutColor = undefined
    expect(macAppearance()).toStrictEqual({ differentiateWithoutColor: false })
  })

  it('is never saved: appearance.set answers and stores the preferences alone', async () => {
    pretend('darwin')
    theme.shouldDifferentiateWithoutColor = true
    const { db } = createTestDb()
    const ipc = createTestIpc(db)
    await ipc.ok('appearance.get', undefined)
    const saved = await ipc.ok('appearance.set', { density: 'compact' })
    expect(saved).toStrictEqual({ ...DEFAULT_APPEARANCE, density: 'compact' })
    expect(readAppearance(db)).toStrictEqual({ ...DEFAULT_APPEARANCE, density: 'compact' })
    const stored = db.prepare('SELECT value FROM settings WHERE "group" = ?').all(APPEARANCE_GROUP) as Array<{ value: string }>
    expect(stored.length).toBeGreaterThan(0)
    for (const row of stored) expect(Object.keys(JSON.parse(row.value) as object)).not.toContain('mac')
  })

  it('adds no event: the theme job still tells the page only that the OS changed, and recolours from the preferences alone', async () => {
    pretend('darwin')
    const file = closableDb()
    clearHandlers()
    clearJobs()
    registerAppearanceHandlers()
    const ipc = createTestIpc(file.db, { register: false })
    const events: Array<{ event: string; payload: unknown }> = []
    startJobs({ db: file.db, log: createMemoryLogger(), now: () => new Date(), emit: (event, payload) => void events.push({ event, payload }) })
    saveAppearance(file.db, { palette: 'aubergine' })
    expect(await ipc.ok('appearance.get', undefined)).toMatchObject({ palette: 'aubergine', mac: { differentiateWithoutColor: false } })
    // The Mac's setting changes: nativeTheme fires 'updated', and the job sends what it always has.
    theme.shouldDifferentiateWithoutColor = true
    theme.switchTo(false)
    file.close()
    theme.switchTo(true)
    expect(events).toEqual([
      { event: 'appearance.osChanged', payload: { dark: false } },
      { event: 'appearance.osChanged', payload: { dark: true } }
    ])
    // The window's colours come from the remembered preferences, which hold no mac block.
    expect(painted).toEqual([
      windowColours({ ...DEFAULT_APPEARANCE, palette: 'aubergine' }, false),
      windowColours({ ...DEFAULT_APPEARANCE, palette: 'aubergine' }, true)
    ])
    expect(file.touched).toEqual([])
    file.end()
  })
})
