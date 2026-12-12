/**
 * Start-up on a Mac alone (src/main/startup/mac-start.ts, block 9I).
 *
 * P9.72 (M-185): an installed Mac copy outside /Applications asks whether to move itself there,
 * 'Move to Applications' or 'Not now'; Move calls app.moveToApplicationsFolder with a conflict
 * handler that asks before replacing a copy already there. A run from source never asks, and off
 * a Mac nothing is shown (Windows unchanged).
 *
 * P9.72a (M-188): on the first start of each new build (its version and its program file's
 * modified time, kept in userData/last-build.json), an installed Mac copy says that macOS may ask
 * again for 'AETERNA CRM Safe Storage', notifications and folders after an update (OD-136 (c)),
 * before start-up touches the key; the stamp is written once the note is closed. On win32 nothing
 * is read, written or shown.
 *
 * P9.72o (pass 357, review 3): a copy already running in Applications is switched to, not
 * replaced, as Electron does, and the question says so; a start with no stamp kept shows a
 * first-start note with no "again"; neither note says macOS will ask, only that it may.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  buildStamp,
  FIRST_START_NOTE,
  LAST_BUILD_FILE,
  MOVE_QUESTION,
  NEW_BUILD_NOTE,
  noteNewBuild,
  offerMoveToApplications,
  replaceQuestion,
  type BuildNoteFs,
  type MacStartBox,
  type MoveApp
} from '../../src/main/startup/mac-start'

/** A stand-in for Electron's app: where it runs from, and what a move does. */
function fakeApp(inApplications: boolean, move: MoveApp['moveToApplicationsFolder'] = () => true) {
  return {
    isInApplicationsFolder: vi.fn(() => inApplications),
    moveToApplicationsFolder: vi.fn(move)
  }
}

/** A message box that answers each question with the next of `answers`, recording what it was shown. */
function asker(...answers: number[]) {
  const shown: MacStartBox[] = []
  const ask = vi.fn((box: MacStartBox) => {
    shown.push(box)
    return answers.shift() ?? 1
  })
  return { ask, shown }
}

const log = () => ({ info: vi.fn((_message: string) => {}), warn: vi.fn((_message: string, _err?: unknown) => {}) })

describe('offering to move the Mac app into Applications (P9.72)', () => {
  it('asks an installed copy outside Applications, and Move moves it, answering moved', () => {
    const app = fakeApp(false)
    const { ask, shown } = asker(0)
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app, ask, log: log() })).toBe('moved')
    expect(shown).toEqual([MOVE_QUESTION])
    expect(MOVE_QUESTION.buttons).toEqual(['Move to Applications', 'Not now'])
    expect(MOVE_QUESTION.cancelId).toBe(1)
    expect(app.moveToApplicationsFolder).toHaveBeenCalledTimes(1)
    expect(typeof app.moveToApplicationsFolder.mock.calls[0][0]?.conflictHandler).toBe('function')
  })

  it('Not now moves nothing', () => {
    const app = fakeApp(false)
    const { ask } = asker(1)
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app, ask })).toBe('not-now')
    expect(app.moveToApplicationsFolder).not.toHaveBeenCalled()
  })

  it('asks before replacing a copy already in Applications, and keeps it unless told to replace', () => {
    for (const conflict of ['exists', 'existsAndRunning'] as const) {
      // Yes: the handler answers true and Electron goes on (replacing, or switching to the running copy).
      let answered: boolean | undefined
      const replacing = fakeApp(false, (o) => (answered = o?.conflictHandler?.(conflict)) === true)
      const yes = asker(0, 0)
      expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: replacing, ask: yes.ask })).toBe('moved')
      expect(answered).toBe(true)
      expect(yes.shown[1]).toEqual(replaceQuestion(conflict))
      // No: the handler answers false, and Electron moves nothing.
      const keeping = fakeApp(false, (o) => (answered = o?.conflictHandler?.(conflict)) === true)
      const no = asker(0, 1)
      expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: keeping, ask: no.ask })).toBe('not-moved')
      expect(answered).toBe(false)
    }
    expect(replaceQuestion('exists').buttons).toEqual(['Replace', 'Keep the one there'])
  })

  it('offers to switch to a copy already running in Applications, never to replace it, as Electron does (P9.72o)', () => {
    const running = replaceQuestion('existsAndRunning')
    expect(running.buttons).toEqual(['Switch to the running copy', 'Stay here'])
    expect(running.cancelId).toBe(1)
    expect(`${running.message} ${running.detail} ${running.buttons.join(' ')}`).not.toMatch(/replace it|Replace\b/)
    expect(running.detail).toMatch(/Nothing is moved or replaced/)
    const l = log()
    const app = fakeApp(false, (o) => o?.conflictHandler?.('existsAndRunning') === true)
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app, ask: asker(0, 0).ask, log: l })).toBe('moved')
    expect(l.info.mock.calls.map((c) => c[0])).toEqual(['Switched to the copy already running in Applications; this one quits.'])
    const moved = log()
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: fakeApp(false), ask: asker(0).ask, log: moved })).toBe('moved')
    expect(moved.info.mock.calls.map((c) => c[0])).toEqual(['Moved to Applications; relaunching from there.'])
  })

  it('a move that throws is logged and start-up goes on', () => {
    const l = log()
    const app = fakeApp(false, () => {
      throw new Error('no room')
    })
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app, ask: asker(0).ask, log: l })).toBe('failed')
    expect(l.warn).toHaveBeenCalledTimes(1)
  })

  it('asks nothing of a copy already in Applications, or of a run from source (installedCopy false)', () => {
    const inside = fakeApp(true)
    const a = asker(0)
    expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: inside, ask: a.ask })).toBe('in-applications')
    expect(a.ask).not.toHaveBeenCalled()
    const source = fakeApp(false)
    const b = asker(0)
    expect(offerMoveToApplications({ platform: 'darwin', installed: false, app: source, ask: b.ask })).toBe('from-source')
    expect(b.ask).not.toHaveBeenCalled()
    expect(source.isInApplicationsFolder).not.toHaveBeenCalled()
    expect(source.moveToApplicationsFolder).not.toHaveBeenCalled()
  })

  it.each(['win32', 'linux'])("on %s answers 'not-mac' without asking Electron or showing anything (Windows unchanged)", (platform) => {
    const app = fakeApp(false)
    const { ask } = asker(0)
    expect(offerMoveToApplications({ platform, installed: true, app, ask })).toBe('not-mac')
    expect(ask).not.toHaveBeenCalled()
    expect(app.isInApplicationsFolder).not.toHaveBeenCalled()
    expect(app.moveToApplicationsFolder).not.toHaveBeenCalled()
  })

  it('start-up offers it after whenReady and before step 2, and stops when the app is moved', () => {
    const text = readFileSync(resolve('src/main/index.ts'), 'utf8')
    const ready = text.indexOf('await app.whenReady()')
    const offer = text.indexOf('offerMoveToApplications({')
    const step2 = text.indexOf("runner.run(2, 'Data folder'")
    expect(ready).toBeGreaterThan(0)
    expect(offer).toBeGreaterThan(ready)
    expect(step2).toBeGreaterThan(offer)
    expect(text.slice(offer, step2)).toMatch(/platform: process\.platform,\s+installed,/)
    expect(text.slice(offer, step2)).toContain("if (moved === 'moved') return")
  })
})

/** A stand-in file system: the program file's time, and the files kept, recording every read and write. */
function fakeFs(mtimeMs: number, files: Record<string, string> = {}) {
  const calls: string[] = []
  const fs: BuildNoteFs = {
    mtimeMs: (path) => (calls.push(`stat ${path}`), mtimeMs),
    read: (path) => {
      calls.push(`read ${path}`)
      if (!(path in files)) throw new Error('ENOENT')
      return files[path]
    },
    write: (path, text) => {
      calls.push(`write ${path}`)
      files[path] = text
    }
  }
  return { fs, files, calls }
}

const USER_DATA = '/Users/someone/Library/Application Support/AETERNA CRM'
const KEPT = join(USER_DATA, LAST_BUILD_FILE)
const base = { platform: 'darwin', installed: true, version: '5.1.0', programFile: '/Applications/AETERNA CRM.app/Contents/MacOS/AETERNA CRM', userData: USER_DATA }

describe('the note on the first start of a new Mac build (P9.72a)', () => {
  it('shows the first-start note when no stamp is kept, then keeps the stamp once it is closed; the same build starts quietly', () => {
    const { fs, files, calls } = fakeFs(1_700_000_000_123)
    const order: string[] = []
    const ask = vi.fn((box: MacStartBox) => (order.push(`ask ${box.message}`, ...calls.splice(0)), 0))
    expect(noteNewBuild({ ...base, ask, fs })).toBe('first-start')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toEqual(FIRST_START_NOTE)
    // Written after the note is closed, not before.
    expect(order.some((line) => line.startsWith('write'))).toBe(false)
    expect(calls).toEqual([`write ${KEPT}`])
    expect(JSON.parse(files[KEPT])).toEqual({ stamp: buildStamp('5.1.0', 1_700_000_000_123) })
    // The same build again: nothing shown.
    const again = vi.fn(() => 0)
    expect(noteNewBuild({ ...base, ask: again, fs })).toBe('same-build')
    expect(again).not.toHaveBeenCalled()
  })

  it('shows it again for a new version or a new program file of the same version', () => {
    const files = { [KEPT]: JSON.stringify({ stamp: buildStamp('5.1.0', 1000) }) }
    const newVersion = fakeFs(1000, { ...files })
    const ask1 = vi.fn((_box: MacStartBox) => 0)
    expect(noteNewBuild({ ...base, version: '5.2.0', ask: ask1, fs: newVersion.fs })).toBe('noted')
    expect(ask1).toHaveBeenCalledTimes(1)
    expect(ask1.mock.calls[0][0]).toEqual(NEW_BUILD_NOTE)
    const rebuilt = fakeFs(2000, { ...files })
    const ask2 = vi.fn(() => 0)
    expect(noteNewBuild({ ...base, ask: ask2, fs: rebuilt.fs })).toBe('noted')
    expect(ask2).toHaveBeenCalledTimes(1)
    expect(JSON.parse(rebuilt.files[KEPT])).toEqual({ stamp: buildStamp('5.1.0', 2000) })
  })

  it('says what macOS may ask, what to choose if it does, what Deny does, and that it may ask after an update (OD-136 (c), P9.72o)', () => {
    const text = `${NEW_BUILD_NOTE.message} ${NEW_BUILD_NOTE.detail}`
    expect(text).toContain('“AETERNA CRM Safe Storage”')
    expect(text).toContain('Always Allow')
    expect(text).toMatch(/Deny, your data stays locked until you use the recovery sheet/)
    expect(text).toMatch(/notifications/)
    expect(text).toMatch(/folders/)
    expect(text).toMatch(/may ask again/)
    expect(text).toMatch(/after an update/)
    for (const note of [NEW_BUILD_NOTE, FIRST_START_NOTE]) {
      const said = `${note.message} ${note.detail}`
      // Only what may happen: P9.69 line (43) measures what macOS asks of an ad hoc build.
      expect(said).not.toMatch(/will ask|is about to ask|every update|This happens/)
      // No promise that a Developer ID will end it (A13 is dropped).
      expect(said).not.toMatch(/A13|will (end|stop)|ends this/)
    }
  })

  it('the first-start note says neither "again" about the keychain nor "new build" (P9.72o)', () => {
    const said = `${FIRST_START_NOTE.message} ${FIRST_START_NOTE.detail}`
    expect(said).toContain('“AETERNA CRM Safe Storage”')
    expect(said).toContain('Always Allow')
    expect(said).toMatch(/Deny, your data stays locked until you use the recovery sheet/)
    expect(said).not.toMatch(/new build/)
    expect(FIRST_START_NOTE.message).not.toMatch(/again/)
    expect(said).not.toMatch(/may ask again whether/)
  })

  it('a stamp file that can be read but holds no stamp counts as another build; one that cannot be written lets start-up go on', () => {
    const { fs } = fakeFs(5, { [KEPT]: 'not json' })
    const failing: BuildNoteFs = { ...fs, write: () => { throw new Error('read-only') } }
    const warn = vi.fn()
    const ask = vi.fn((_box: MacStartBox) => 0)
    expect(noteNewBuild({ ...base, ask, fs: failing, log: { info: vi.fn(), warn } })).toBe('noted')
    expect(ask.mock.calls[0][0]).toEqual(NEW_BUILD_NOTE)
    expect(warn).toHaveBeenCalledTimes(1)
    const empty = fakeFs(5, { [KEPT]: '{}' })
    const ask2 = vi.fn((_box: MacStartBox) => 0)
    expect(noteNewBuild({ ...base, ask: ask2, fs: empty.fs })).toBe('noted')
    expect(ask2.mock.calls[0][0]).toEqual(NEW_BUILD_NOTE)
  })

  it('a run from source reads, writes and shows nothing', () => {
    const { fs, calls } = fakeFs(5)
    const ask = vi.fn(() => 0)
    expect(noteNewBuild({ ...base, installed: false, ask, fs })).toBe('from-source')
    expect(calls).toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it.each(['win32', 'linux'])('on %s nothing is read, written or shown (Windows unchanged)', (platform) => {
    const { fs, calls } = fakeFs(5)
    const ask = vi.fn(() => 0)
    expect(noteNewBuild({ ...base, platform, ask, fs })).toBe('not-mac')
    expect(calls).toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it('start-up shows it after the move offer and before step 2 and step 3 touch the key', () => {
    const text = readFileSync(resolve('src/main/index.ts'), 'utf8')
    const offer = text.indexOf('offerMoveToApplications({')
    const note = text.indexOf('noteNewBuild({')
    const step2 = text.indexOf("runner.run(2, 'Data folder'")
    const step3 = text.indexOf("runner.run(3, 'Database'")
    expect(note).toBeGreaterThan(offer)
    expect(step2).toBeGreaterThan(note)
    expect(step3).toBeGreaterThan(step2)
    expect(text.slice(note, step2)).toMatch(/platform: process\.platform,\s+installed,/)
  })
})
