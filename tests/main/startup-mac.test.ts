/**
 * Start-up on a Mac alone (src/main/startup/mac-start.ts, block 9I).
 *
 * P9.72 (M-185): an installed Mac copy outside /Applications asks whether to move itself there,
 * 'Move to Applications' or 'Not now'; Move calls app.moveToApplicationsFolder with a conflict
 * handler that asks before replacing a copy already there. A run from source never asks, and off
 * a Mac nothing is shown (Windows unchanged).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MOVE_QUESTION, offerMoveToApplications, replaceQuestion, type MacStartBox, type MoveApp } from '../../src/main/startup/mac-start'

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
      // Replace: the handler answers true and the move goes on.
      let answered: boolean | undefined
      const replacing = fakeApp(false, (o) => (answered = o?.conflictHandler?.(conflict)) === true)
      const yes = asker(0, 0)
      expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: replacing, ask: yes.ask })).toBe('moved')
      expect(answered).toBe(true)
      expect(yes.shown[1]).toEqual(replaceQuestion(conflict))
      expect(yes.shown[1].buttons).toEqual(['Replace', 'Keep the one there'])
      // Keep the one there: the handler answers false, and Electron moves nothing.
      const keeping = fakeApp(false, (o) => (answered = o?.conflictHandler?.(conflict)) === true)
      const no = asker(0, 1)
      expect(offerMoveToApplications({ platform: 'darwin', installed: true, app: keeping, ask: no.ask })).toBe('not-moved')
      expect(answered).toBe(false)
    }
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
