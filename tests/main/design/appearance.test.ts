/**
 * Appearance is saved for the person using this PC (the OS user), applies
 * before anyone signs in and after the licence lapses, stays out of the
 * audit log, refuses choices that don't exist, and gives the window the
 * saved theme's colours so start-up never flashes. The theme job follows
 * Windows from the appearance last read while the database can't be read
 * (07 §53.6), without touching a closed one. On a Mac, appearance.get also
 * carries the Mac's Differentiate without colour setting; on Windows its
 * answer is exactly as before (P9.74d). On a Mac a text size is saved and
 * zooms the page that asked, at once and after a restart; on Windows it is
 * neither saved, answered nor applied (P9.74g).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APPEARANCE, normaliseAppearance, TEXT_SIZE_ZOOM, TEXT_SIZES, type AppearancePrefs } from '@shared/theme/appearance'
import { PALETTES } from '@shared/theme/palettes'
import { createMemoryLogger } from '@main/app/logger'
import type * as Window from '@main/app/window'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { createDatabaseGate } from '@main/db/gate'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { applyTextSize, macAppearance, registerAppearanceHandlers } from '@main/ipc/appearance'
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

/**
 * The pages webContents.fromId finds, by sender id; each records the zoom factors it is given, and `emit` fires one of
 * its events ('did-navigate', 'destroyed') as Electron does. `asked` lists every lookup.
 */
const pages = vi.hoisted(() => {
  interface Page {
    zooms: number[]
    destroyed: boolean
    listeners: Map<string, Set<() => void>>
    isDestroyed(): boolean
    setZoomFactor(factor: number): void
    on(event: string, listener: () => void): void
    off(event: string, listener: () => void): void
    emit(event: string): void
  }
  const byId = new Map<number, Page>()
  const asked: number[] = []
  return {
    asked,
    open(id: number): Page {
      const page: Page = {
        zooms: [],
        destroyed: false,
        listeners: new Map(),
        isDestroyed: () => page.destroyed,
        setZoomFactor: (factor) => void page.zooms.push(factor),
        on(event, listener) {
          const set = page.listeners.get(event) ?? new Set()
          set.add(listener)
          page.listeners.set(event, set)
        },
        off(event, listener) {
          page.listeners.get(event)?.delete(listener)
        },
        emit(event) {
          for (const listener of [...(page.listeners.get(event) ?? [])]) listener()
        }
      }
      byId.set(id, page)
      return page
    },
    fromId(id: number): Page | undefined {
      asked.push(id)
      return byId.get(id)
    },
    /** Every zoom factor given to any page. */
    zooms: (): number[] => [...byId.values()].flatMap((page) => page.zooms),
    reset(): void {
      byId.clear()
      asked.length = 0
    }
  }
})

vi.mock('electron', () => ({ nativeTheme: theme, webContents: { fromId: (id: number) => pages.fromId(id) } }))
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

describe('the Mac’s text size (P9.74g)', () => {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  const pretend = (platform: NodeJS.Platform): void => void Object.defineProperty(process, 'platform', { ...real, value: platform })
  const SIX = Object.keys(DEFAULT_APPEARANCE)
  beforeEach(() => {
    pages.reset()
    painted.length = 0
  })
  afterEach(() => {
    Object.defineProperty(process, 'platform', real)
    pages.reset()
  })

  describe('normaliseAppearance', () => {
    it.each([
      ['the defaults', DEFAULT_APPEARANCE],
      ['a saved choice', { mode: 'day', palette: 'graphite', effects: 'full', density: 'compact', reduceMotion: true, reduceTransparency: false }],
      ['an older value with fields missing', { mode: 'night', reduceMotion: true }]
    ] as const)('returns today’s object for %s stored today: the six keys, no textSize', (_what, stored) => {
      const before = { ...DEFAULT_APPEARANCE, ...stored }
      const read = normaliseAppearance(JSON.parse(JSON.stringify(stored)))
      expect(read).toStrictEqual(before)
      expect(Object.keys(read)).toEqual(SIX)
      expect('textSize' in read).toBe(false)
    })

    it.each(TEXT_SIZES)('keeps a valid text size, %s, after the six keys', (size) => {
      const read = normaliseAppearance({ ...DEFAULT_APPEARANCE, textSize: size })
      expect(read).toStrictEqual({ ...DEFAULT_APPEARANCE, textSize: size })
      expect(Object.keys(read)).toEqual([...SIX, 'textSize'])
    })

    it.each([['huge'], [''], ['Larger'], [1.15], [true], [null], [{}]])('leaves out a text size that isn’t one: %o', (size) => {
      const read = normaliseAppearance({ ...DEFAULT_APPEARANCE, textSize: size })
      expect(read).toStrictEqual(DEFAULT_APPEARANCE)
      expect('textSize' in read).toBe(false)
    })

    it('falls back to the base’s text size, as for the other fields', () => {
      const base: AppearancePrefs = { ...DEFAULT_APPEARANCE, textSize: 'larger' }
      expect(normaliseAppearance({ palette: 'onyx' }, base)).toStrictEqual({ ...base, palette: 'onyx' })
      expect(normaliseAppearance({ textSize: 'huge' }, base).textSize).toBe('larger')
      expect(normaliseAppearance({ textSize: 'smaller' }, base).textSize).toBe('smaller')
    })

    it('gives each size its zoom factor', () => {
      expect(TEXT_SIZE_ZOOM).toStrictEqual({ smaller: 0.9, default: 1, larger: 1.15, largest: 1.3 })
      expect(Object.keys(TEXT_SIZE_ZOOM)).toEqual([...TEXT_SIZES])
    })
  })

  describe('on a Mac', () => {
    beforeEach(() => pretend('darwin'))

    it.each(TEXT_SIZES)('appearance.set saves %s and zooms the page that asked, at once', async (size) => {
      const { db } = createTestDb()
      const ipc = createTestIpc(db)
      const page = pages.open(ipc.senderId)
      const saved = await ipc.ok('appearance.set', { textSize: size })
      expect(saved).toStrictEqual({ ...DEFAULT_APPEARANCE, textSize: size })
      expect(readAppearance(db)).toStrictEqual({ ...DEFAULT_APPEARANCE, textSize: size })
      expect(page.zooms).toEqual([TEXT_SIZE_ZOOM[size]])
      expect(pages.asked).toEqual([ipc.senderId])
    })

    it('appearance.get zooms the page to the saved size, so it holds after a restart; with none saved it leaves the zoom alone', async () => {
      const { db } = createTestDb()
      const first = createTestIpc(db)
      pages.open(first.senderId)
      expect(await first.ok('appearance.get', undefined)).toStrictEqual({ ...DEFAULT_APPEARANCE, mac: { differentiateWithoutColor: false } })
      expect(pages.zooms()).toEqual([])
      expect(pages.asked).toEqual([])
      await first.ok('appearance.set', { textSize: 'largest' })
      // A restart: the handlers again, a new page with a new id, the same database.
      clearHandlers()
      const again = createTestIpc(db)
      const page = pages.open(again.senderId)
      expect(again.senderId).not.toBe(first.senderId)
      expect(await again.ok('appearance.get', undefined)).toStrictEqual({ ...DEFAULT_APPEARANCE, textSize: 'largest', mac: { differentiateWithoutColor: false } })
      expect(page.zooms).toEqual([1.3])
    })

    it('saving anything else leaves the zoom alone and keeps the size', async () => {
      const { db } = createTestDb()
      const ipc = createTestIpc(db)
      const page = pages.open(ipc.senderId)
      await ipc.ok('appearance.set', { textSize: 'smaller' })
      expect(await ipc.ok('appearance.set', { palette: 'petrol', density: 'compact' })).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'petrol', density: 'compact', textSize: 'smaller' })
      expect(page.zooms).toEqual([0.9])
    })

    it('refuses a size that isn’t one, naming the field, and saves and zooms nothing', async () => {
      const { db } = createTestDb()
      const ipc = createTestIpc(db)
      const page = pages.open(ipc.senderId)
      const result = await ipc.call('appearance.set', { textSize: 'huge' } as never)
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid', field: 'textSize' } })
      if (!result.ok) expect(result.error.message).toMatch(/^[A-Z].*\.$/)
      expect(readAppearance(db)).toStrictEqual(DEFAULT_APPEARANCE)
      expect(page.zooms).toEqual([])
    })

    it('appearance.get zooms a page once per load, so a later read (as at each change of the Mac’s appearance) leaves a View menu zoom alone (P9.74x)', async () => {
      const { db } = createTestDb()
      saveAppearance(db, { textSize: 'default' })
      const ipc = createTestIpc(db)
      const page = pages.open(ipc.senderId)
      for (let read = 0; read < 3; read += 1) await ipc.ok('appearance.get', undefined)
      expect(page.zooms).toEqual([1])
      // A reload is a new load: it asks at start and is zoomed again, once.
      page.emit('did-navigate')
      await ipc.ok('appearance.get', undefined)
      await ipc.ok('appearance.get', undefined)
      expect(page.zooms).toEqual([1, 1])
      // Choosing a size in Settings still zooms at once, and a read after it doesn't zoom again.
      await ipc.ok('appearance.set', { textSize: 'larger' })
      await ipc.ok('appearance.get', undefined)
      expect(page.zooms).toEqual([1, 1, 1.15])
    })

    it('forgets a page when it is destroyed, and leaves no listener on it (P9.74x)', async () => {
      const { db } = createTestDb()
      saveAppearance(db, { textSize: 'smaller' })
      const ipc = createTestIpc(db)
      const page = pages.open(ipc.senderId)
      await ipc.ok('appearance.get', undefined)
      expect(page.listeners.get('did-navigate')?.size).toBe(1)
      expect(page.listeners.get('destroyed')?.size).toBe(1)
      page.emit('destroyed')
      expect(page.listeners.get('did-navigate')?.size).toBe(0)
      expect(page.listeners.get('destroyed')?.size).toBe(0)
      // A page with no size saved is not zoomed, and nothing is listened for.
      const { db: fresh } = createTestDb()
      const other = createTestIpc(fresh)
      const plain = pages.open(other.senderId)
      await other.ok('appearance.get', undefined)
      expect(plain.zooms).toEqual([])
      expect(plain.listeners.size).toBe(0)
    })

    it('does nothing for a page that is gone or closed', () => {
      expect(() => applyTextSize(999, 'larger')).not.toThrow()
      const page = pages.open(7)
      page.destroyed = true
      applyTextSize(7, 'larger')
      expect(page.zooms).toEqual([])
      expect(pages.asked).toEqual([999, 7])
    })
  })

  describe.each(['win32', 'linux'] as const)('on %s, as today', (platform) => {
    beforeEach(() => pretend(platform))

    it('appearance.set neither saves, answers nor applies a text size, valid or not, and never zooms', async () => {
      const { db } = createTestDb()
      const ipc = createTestIpc(db)
      pages.open(ipc.senderId)
      for (const size of [...TEXT_SIZES, 'huge']) {
        const answer = await ipc.ok('appearance.set', { textSize: size } as never)
        expect(answer).toStrictEqual(DEFAULT_APPEARANCE)
        expect(Object.keys(answer)).toEqual(SIX)
      }
      expect(await ipc.ok('appearance.set', { palette: 'onyx', textSize: 'larger' })).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'onyx' })
      const stored = db.prepare('SELECT value FROM settings WHERE "group" = ?').all(APPEARANCE_GROUP) as Array<{ value: string }>
      expect(stored.map((row) => JSON.parse(row.value) as unknown)).toEqual([{ ...DEFAULT_APPEARANCE, palette: 'onyx' }])
      expect(pages.asked).toEqual([])
      expect(pages.zooms()).toEqual([])
    })

    it('appearance.set answers the six keys and zooms nothing, even with a size saved on a Mac (P9.74x)', async () => {
      const { db } = createTestDb()
      saveAppearance(db, { textSize: 'larger' })
      const ipc = createTestIpc(db)
      pages.open(ipc.senderId)
      const answer = await ipc.ok('appearance.set', { palette: 'petrol' })
      expect(answer).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'petrol' })
      expect(Object.keys(answer)).toEqual(SIX)
      expect(pages.asked).toEqual([])
      expect(pages.zooms()).toEqual([])
    })

    it('appearance.get answers the six keys and zooms nothing, even with a size saved on a Mac', async () => {
      const { db } = createTestDb()
      saveAppearance(db, { palette: 'petrol', textSize: 'largest' })
      const ipc = createTestIpc(db)
      pages.open(ipc.senderId)
      const answer = await ipc.ok('appearance.get', undefined)
      expect(answer).toStrictEqual({ ...DEFAULT_APPEARANCE, palette: 'petrol' })
      expect(Object.keys(answer)).toEqual(SIX)
      expect(pages.asked).toEqual([])
      expect(pages.zooms()).toEqual([])
      applyTextSize(ipc.senderId, 'largest')
      expect(pages.asked).toEqual([])
    })
  })
})
