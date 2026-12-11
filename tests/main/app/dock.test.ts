/**
 * P9.63c: on a Mac, a click on the Dock icon brings the main window back;
 * off a Mac nothing is listened for. A fake app (an EventEmitter) stands in
 * for Electron's.
 */
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { reopenFromDock, type DockWindow } from '@main/app/dock'

function fakeWindow(o: { destroyed?: boolean; minimised?: boolean; loading?: boolean } = {}): DockWindow & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    isDestroyed: () => o.destroyed ?? false,
    isMinimized: () => o.minimised ?? false,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    focus: () => void calls.push('focus'),
    webContents: { isLoading: () => o.loading ?? false }
  }
}

describe('the Dock icon (P9.63c)', () => {
  it('on a Mac does nothing with no window, a destroyed one, or one still loading', () => {
    const app = new EventEmitter()
    let current: (DockWindow & { calls: string[] }) | null = null
    reopenFromDock(app, () => current, 'darwin')
    expect(app.listenerCount('activate')).toBe(1)
    app.emit('activate')
    const destroyed = fakeWindow({ destroyed: true, minimised: true })
    current = destroyed
    app.emit('activate')
    expect(destroyed.calls).toEqual([])
    const loading = fakeWindow({ loading: true, minimised: true })
    current = loading
    app.emit('activate')
    expect(loading.calls).toEqual([])
  })

  it('on a Mac restores a minimised window, then shows and focuses it', () => {
    const app = new EventEmitter()
    const minimised = fakeWindow({ minimised: true })
    reopenFromDock(app, () => minimised, 'darwin')
    app.emit('activate')
    expect(minimised.calls).toEqual(['restore', 'show', 'focus'])
    const shown = fakeWindow()
    const again = new EventEmitter()
    reopenFromDock(again, () => shown, 'darwin')
    again.emit('activate')
    expect(shown.calls).toEqual(['show', 'focus'])
  })

  it('adds no listener on Windows or Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const app = new EventEmitter()
      const win = fakeWindow({ minimised: true })
      reopenFromDock(app, () => win, platform)
      expect(app.listenerCount('activate')).toBe(0)
      app.emit('activate')
      expect(win.calls).toEqual([])
    }
  })
})
